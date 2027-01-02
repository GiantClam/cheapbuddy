package membership

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const ordinaryAccount = "onesagent:free:account_7254ea9c5cc14247958f966442f629db"
const ordinaryRegistration = `{"external_user_id":"` + ordinaryAccount + `","verified":true}`

func TestOnesagentAdmissionProductionConfig(t *testing.T) {
	for _, tc := range []struct {
		name   string
		adjust func(*Partner)
		wantOK bool
	}{
		{"legacy pilots", func(p *Partner) { p.AllowAllAccounts = false }, true},
		{"exact canary", func(p *Partner) {
			p.AllowAllAccounts = false
			p.Allowed = append(p.Allowed, ordinaryAccount)
		}, true},
		{"full with rollback list", func(*Partner) {}, true},
		{"full without list", func(p *Partner) { p.Allowed = nil }, true},
		{"no implicit full scope", func(p *Partner) { p.Allowed, p.AllowAllAccounts = nil, false }, false},
		{"no wildcard", func(p *Partner) { p.Allowed = []string{"*"} }, false},
		{"no namespace wildcard", func(p *Partner) { p.Allowed = []string{"onesagent:free:*"} }, false},
		{"no other namespace", func(p *Partner) { p.Allowed = []string{"other:free:account"} }, false},
		{"no other tier prefix", func(p *Partner) { p.Allowed = []string{"onesagent:pro:account"} }, false},
		{"no synthetic alias in exact mode", func(p *Partner) {
			p.AllowAllAccounts = false
			p.Allowed = []string{"onesagent:free:account_demo"}
		}, false},
		{"no third legacy pilot", func(p *Partner) { p.Allowed = []string{"onesagent:free:cb_pilot_03"} }, false},
		{"no uppercase hex", func(p *Partner) {
			p.Allowed = []string{strings.Replace(ordinaryAccount, "ea9c", "EA9C", 1)}
		}, false},
		{"no other partner", func(p *Partner) { p.Name = "other" }, false},
		{"requires access", func(p *Partner) { p.Access = PartnerAccess{} }, false},
		{"requires auto-create", func(p *Partner) { p.AutoCreate = false }, false},
		{"requires managed keys", func(p *Partner) { p.ManagedKeys = false }, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := testPartner()
			p.AllowAllAccounts, p.AutoCreate, p.ManagedKeys = true, true, true
			p.Access = PartnerAccess{Issuer: "https://cb-test.cloudflareaccess.com", Audience: "partner", ClientID: "gateway.access"}
			tc.adjust(&p)
			s, err := New(Config{
				Environment: "production", Partners: []Partner{p}, Pool: &pgxpool.Pool{}, Railway: true,
				Sub2APIURL: "http://sub2api.railway.internal:8080", AdminKey: "test-provision",
				MediaToken: "test-private", MediaAdminKey: "test-media-admin", StandardGroupID: 50, ProGroupID: 51,
				ManagedKeysURL: "http://sub2api.railway.internal:8088", ManagedKeysToken: strings.Repeat("k", 48),
			})
			if (err == nil) != tc.wantOK {
				t.Fatalf("unexpected boot result: %v", err)
			}
			if err == nil && p.AllowAllAccounts {
				r := httptest.NewRequest(http.MethodPost, "/v1/users", strings.NewReader(ordinaryRegistration))
				r.Header.Set("Authorization", "Bearer "+p.Token)
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Idempotency-Key", "missing-access")
				w := httptest.NewRecorder()
				s.ServeHTTP(w, r)
				if w.Code != http.StatusForbidden {
					t.Fatalf("partner token alone returned HTTP %d", w.Code)
				}
			}
		})
	}
}

func TestOnesagentAdmissionNonProductionExactScope(t *testing.T) {
	p := testPartner()
	p.Allowed = []string{"fixture:free:sample_1"}
	p.AllowAllAccounts = true
	if err := validPartners("test", []Partner{p}); err != nil {
		t.Fatal(err)
	}
	if !p.admitsAccount(p.Allowed[0]) || p.admitsAccount("fixture:free:sample_2") {
		t.Fatal("non-production fixture IDs must be explicitly listed")
	}
}

func TestOnesagentFullAdmissionScope(t *testing.T) {
	x := partnerSetup(t)
	p := &x.s.cfg.Partners[0]
	x.send("/v1/users", "ordinary-registration", ordinaryRegistration, false, 403)
	p.AllowAllAccounts = true
	x.send("/v1/users", "legacy-pilot", userOne, false, 202)
	p.Allowed = p.Allowed[:1]
	x.send("/v1/users", "legacy-pilot", userTwo, false, 403)
	for _, tc := range []struct {
		id   string
		want int
	}{
		{"onesagent:free:account_" + strings.Repeat("f", 32), 202},
		{"onesagent:free:account_" + strings.Repeat("f", 31), 403},
		{"onesagent:free:account_" + strings.Repeat("f", 33), 403},
		{"onesagent:free:account_" + strings.Repeat("f", 31) + "A", 403},
		{"onesagent:free:account_" + strings.Repeat("f", 31) + "g", 403},
		{"onesagent:free:account_" + strings.Repeat("f", 31) + "-", 403},
		{"onesagent:free:" + strings.Repeat("f", 32), 403},
		{"onesagent:free:", 403},
		{ordinaryAccount + ".extra", 403},
		{ordinaryAccount + ":extra", 403},
		{strings.Replace(ordinaryAccount, "onesagent", "other", 1), 403},
		{strings.Replace(ordinaryAccount, ":free:", ":standard:", 1), 403},
		{strings.Replace(ordinaryAccount, "onesagent", "Onesagent", 1), 403},
		{"onesagent:free:租户", 400},
		{"onesagent:free:bad ", 400},
		{"onesagent:free:*", 400},
	} {
		x.send("/v1/users", "scope-check", strings.Replace(ordinaryRegistration, ordinaryAccount, tc.id, 1), false, tc.want)
	}
	x.send("/v1/users", "ordinary-registration", ordinaryRegistration, false, 202)
	id := x.send("/v1/users", "ordinary-registration", ordinaryRegistration, true, 201)["id"].(string)
	base := "/v1/users/" + id
	x.send(base+"/groups", "wallet", wallet, false, 200)
	x.send(base+"/subscription", "evt1", x.ev(1, "free", "activation", 0), true, 200)

	for _, scope := range []struct{ env, partner, external string }{
		{x.s.cfg.Environment, p.Name, "onesagent:pro:invalid"},
		{x.s.cfg.Environment, "other", ordinaryAccount},
		{"different_" + x.s.cfg.Environment, p.Name, ordinaryAccount},
	} {
		otherID := opaque("pa_")
		_, err := x.s.cfg.Pool.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.partner_bindings
			(id,environment,partner,external_id) VALUES ($1,$2,$3,$4)`, otherID, scope.env, scope.partner, scope.external)
		if err != nil {
			t.Fatal(err)
		}
		want := 404
		if scope.env == x.s.cfg.Environment && scope.partner == p.Name {
			want = 403
		}
		x.send("/v1/users/"+otherID+"/groups", "other-scope", wallet, false, want)
		x.send("/v1/users/"+otherID+"/subscription", "evt1", x.ev(1, "free", "activation", 0), true, want)
	}
	p.AllowAllAccounts = false
	x.send(base+"/groups", "wallet", wallet, false, 403)
	x.send(base+"/subscription", "evt1", x.ev(1, "free", "activation", 0), true, 403)
	p.Allowed = append(p.Allowed, ordinaryAccount)
	x.send(base+"/groups", "wallet", wallet, false, 200)
	x.send(base+"/subscription", "evt1", x.ev(1, "free", "activation", 0), true, 200)
}

func TestOnesagentFullAdmissionLaterDueJob(t *testing.T) {
	x := partnerSetup(t)
	p := &x.s.cfg.Partners[0]
	p.AllowAllAccounts = true
	x.send("/v1/users", "ordinary-registration", ordinaryRegistration, false, 202)
	id := x.send("/v1/users", "ordinary-registration", ordinaryRegistration, true, 201)["id"].(string)
	path := "/v1/users/" + id
	x.send(path+"/groups", "wallet", wallet, false, 200)
	x.send(path+"/subscription", "evt1", x.ev(1, "free", "activation", 0), true, 200)
	free := x.f.groups[p.Groups["free"]]
	expiry := free.ExpiresAt
	_, err := x.s.cfg.Pool.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.partner_bindings
		(id,environment,partner,external_id,due_at)
		SELECT $1||'-invalid-'||n, $1, 'onesagent',
			CASE n%7
			WHEN 0 THEN 'onesagent:pro:account_'||lpad(to_hex(n),32,'0')
			WHEN 1 THEN 'onesagent:free:account_'||lpad(to_hex(n),31,'0')
			WHEN 2 THEN 'onesagent:free:account_'||lpad(to_hex(n),33,'0')
			WHEN 3 THEN 'onesagent:free:account_'||lpad(to_hex(n),31,'0')||'A'
			WHEN 4 THEN 'onesagent:free:account_'||lpad(to_hex(n),31,'0')||'g'
			WHEN 5 THEN 'onesagent:free:account_'||lpad(to_hex(n),32,'0')||chr(10)
			ELSE 'onesagent:free:cb_pilot_'||(n+3) END,
			$2
		FROM generate_series(1, 105) AS n`, x.s.cfg.Environment, x.f.now.Add(-time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	x.f.now = expiry.Add(-24*time.Hour - 17*time.Second)
	if wake := x.s.nextWake(t.Context()); wake != 17*time.Second {
		t.Fatalf("invalid namespaces affected next wake: %v", wake)
	}
	_, err = x.s.cfg.Pool.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.partner_bindings
		(id,environment,partner,external_id,due_at) VALUES ($1||'-legacy', $1, 'onesagent', $2, $3)`,
		x.s.cfg.Environment, pilotTwo, x.f.now.Add(-time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if wake := x.s.nextWake(t.Context()); wake != time.Second {
		t.Fatalf("explicitly listed legacy pilot did not affect next wake: %v", wake)
	}
	p.Allowed = p.Allowed[:1]
	if wake := x.s.nextWake(t.Context()); wake != 17*time.Second {
		t.Fatalf("unlisted legacy pilot affected next wake: %v", wake)
	}
	_, err = x.s.cfg.Pool.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.partner_bindings
		(id,environment,partner,external_id,due_at)
		SELECT $1||'-pending-'||n, $1, 'onesagent', 'onesagent:free:account_'||lpad(to_hex(n),32,'0'), $2
		FROM generate_series(1, 105) AS n`, x.s.cfg.Environment, x.f.now.Add(-time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	x.f.now = expiry.Add(-24 * time.Hour)
	p.AllowAllAccounts = false
	x.due()
	if !free.ExpiresAt.Equal(expiry) {
		t.Fatal("ordinary account renewed after switching back to exact scope")
	}
	p.AllowAllAccounts = true
	x.due()
	x.due()
	if !free.ExpiresAt.After(expiry) || x.f.assigns != 1 {
		t.Fatal("later ordinary account did not renew exactly once")
	}
	now := x.f.now
	x.f.now = now.Add(time.Hour)
	upgrade := x.ev(2, "standard", "upgrade", 30)
	x.f.now = now
	if status := x.send(path+"/subscription", "evt2", upgrade, false, 202)["status"]; status != "scheduled" {
		t.Fatalf("expected scheduled upgrade, got %v", status)
	}
	restarted, err := New(x.s.cfg)
	if err != nil {
		t.Fatal(err)
	}
	restarted.native, restarted.now = x.s.native, x.s.now
	x.s = restarted
	x.f.now = now.Add(time.Hour)
	x.due()
	x.send(path+"/subscription", "evt2", upgrade, false, 200)
	if standard := x.f.groups[p.Groups["standard"]]; standard == nil || standard.Status != "active" ||
		free.Status != "revoked" || x.f.moves != 1 {
		t.Fatal("scheduled upgrade did not recover after restart")
	}
}
