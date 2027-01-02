package membership

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/cheapbuddy/relay/internal/store"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

const pilotOne = "onesagent:free:cb_pilot_01"
const pilotTwo = "onesagent:free:cb_pilot_02"
const testToken = "not-real-gateway-token-000000000001"

func testPartner() Partner {
	return Partner{Name: "onesagent", Token: testToken, Allowed: []string{pilotOne, pilotTwo}, Groups: map[string]int64{"free": 101, "standard": 102, "pro": 103}}
}
func TestPartnerStrictBoundary(t *testing.T) {
	p := testPartner()
	if _, err := New(Config{Environment: "production", Partners: []Partner{p}, Sub2APIURL: "http://sub2api.railway.internal:8080"}); err == nil {
		t.Fatal("missing media guard")
	}
	for _, bad := range []func(*Partner){
		func(p *Partner) { p.Name = "other" }, func(p *Partner) { p.Allowed = []string{"not-pilot"} },
		func(p *Partner) { p.Groups["free"] = 8 }, func(p *Partner) { p.Groups["standard"] = 101 },
		func(p *Partner) { delete(p.Groups, "pro") }, func(p *Partner) { p.Token = "" },
	} {
		q := testPartner()
		bad(&q)
		if validPartners("production", []Partner{q}) == nil {
			t.Fatal("unsafe production config accepted")
		}
	}
	if err := validPartners("production", []Partner{p}); err != nil {
		t.Fatal(err)
	}
	q := testPartner()
	q.Name = "another"
	q.Token += "2"
	if validPartners("test", []Partner{p, q}) == nil {
		t.Fatal("group shared across partners")
	}
	s, err := New(Config{})
	if err != nil {
		t.Fatal(err)
	}
	for _, old := range []string{"/internal/membership/onesagent/free-accounts/ensure", "/internal/membership/accounts/x/provision", "/internal/membership/accounts/x/tiers/standard/assign", "/v1/users"} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("POST", old, nil))
		if w.Code != 404 {
			t.Errorf("unexpected route %s %d", old, w.Code)
		}
	}
}

type partnerStub struct {
	now                                     time.Time
	user, provisions, assigns, moves, stops int64
	groups                                  map[int64]*subscription
	lost                                    bool
}

func (f *partnerStub) partnerProfile(_ context.Context, token string) (int64, error) {
	if token != "user-consent" {
		return 0, errPartnerConsent
	}
	return f.user, nil
}
func (f *partnerStub) provisionPartner(_ context.Context, _, _ string, sent bool) (int64, error) {
	if !sent {
		f.provisions++
		if f.lost {
			return 0, errPartnerIdentity
		}
	}
	return f.user, nil
}
func (f *partnerStub) checkWalletGroup(context.Context, int64) error { return nil }
func (f *partnerStub) verifyActivePlan(_ context.Context, p Partner, sub *subscription) error {
	for _, g := range p.Groups {
		r := f.groups[g]
		active := r != nil && r.Status == "active"
		if active != (sub.GroupID == g) || active && r.ID != sub.ID {
			return errNativeReview
		}
	}
	return nil
}
func (f *partnerStub) verifyPartnerKeys(_ context.Context, k partnerKeyPair) error {
	if k.UserID != f.user || k.WalletID == k.SubscriptionID || k.WalletGroup != 4 || k.SubscriptionGroup < 101 {
		return errPartnerIdentity
	}
	return nil
}
func (f *partnerStub) movePartnerKey(ctx context.Context, k partnerKeyPair, _ int64, _ string) error {
	f.moves++
	return f.verifyPartnerKeys(ctx, k)
}
func (f *partnerStub) disablePartnerKeys(ctx context.Context, k partnerKeyPair, tok string) error {
	if tok != "user-consent" {
		return errPartnerConsent
	}
	f.stops++
	return f.verifyPartnerKeys(ctx, k)
}
func (f *partnerStub) checkPlanGroup(context.Context, int64, float64) error { return nil }
func (f *partnerStub) syncNativePlan(_ context.Context, op nativePlanOp) (nativePlanResult, error) {
	g := op.GroupID
	row := f.groups[g]
	if op.Revoke {
		if row == nil || op.Prior == nil || row.ID != op.Prior.ID {
			return nativePlanResult{}, errNativeReview
		}
		row.Status = "revoked"
	} else {
		for id, sub := range f.groups {
			if id != g && sub.Status == "active" && id/100 == g/100 {
				return nativePlanResult{}, errNativeReview
			}
		}
		if row == nil {
			f.assigns++
			row = &subscription{ID: g + 2000, GroupID: g, UserID: f.user, StartsAt: f.now, MonthlyUsageUSD: new(float64), MonthlyWindowStart: &f.now}
			f.groups[g] = row
		}
		row.Status = "active"
		row.ExpiresAt = op.ExpiresAt
		if row.ExpiresAt.IsZero() {
			row.ExpiresAt = f.now.Add(30 * 24 * time.Hour)
		}
	}
	copy := *row
	return nativePlanResult{Current: &copy}, nil
}

type partnerFixture struct {
	registration string
	s            *server
	f            *partnerStub
	t            *testing.T
	token        string
	key1, key2   int64
}

func partnerSetup(t *testing.T) *partnerFixture {
	t.Helper()
	uri := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if uri == "" {
		t.Skip("requires isolated PostgreSQL")
	}
	db, err := store.Open(t.Context(), uri)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if err = db.Migrate(t.Context()); err != nil {
		t.Fatal(err)
	}
	p := testPartner()
	p.AutoCreate = true
	q := testPartner()
	q.Name = "other"
	q.Token += "2"
	q.Groups = map[string]int64{"free": 201, "standard": 202, "pro": 203}
	// Multiple test processes can share a cluster and Windows clock tick.
	env := opaque("test_")
	uid, err := strconv.ParseInt(env[len("test_"):len("test_")+12], 16, 64)
	if err != nil {
		t.Fatal(err)
	}
	s, err := New(Config{Sub2APIURL: "http://127.0.0.1:1", AdminKey: "native-token", Environment: env, Partners: []Partner{p, q}, Pool: db.Pool})
	if err != nil {
		t.Fatal(err)
	}
	f := &partnerStub{now: time.Now().UTC().Truncate(time.Second), user: 1_000_000_000_000_000 + uid, groups: map[int64]*subscription{}}
	s.now = func() time.Time { return f.now }
	s.native = f
	return &partnerFixture{s: s, f: f, t: t, token: p.Token, key1: f.user + 1, key2: f.user + 2}
}
func (x *partnerFixture) send(path, key, body string, auth bool, want int) map[string]any {
	x.t.Helper()
	method := "PUT"
	if path == "/v1/users" {
		method = "POST"
	}
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+x.token)
	r.Header.Set("Idempotency-Key", key)
	if auth {
		if path == "/v1/users" {
			r.Header.Set("X-CheapBuddy-Registration-Id", x.registration)
		}
		r.Header.Set("X-CheapBuddy-User-Authorization", "Bearer user-consent")
		if strings.HasSuffix(path, "/subscription") {
			r.Header.Set("X-CheapBuddy-Subscription-Key-Id", fmt.Sprint(x.key1))
			r.Header.Set("X-CheapBuddy-Wallet-Key-Id", fmt.Sprint(x.key2))
		}
	}
	w := httptest.NewRecorder()
	x.s.ServeHTTP(w, r)
	var result map[string]any
	if w.Code != want || json.Unmarshal(w.Body.Bytes(), &result) != nil || result["request_id"] == nil || strings.Contains(w.Body.String(), "user-consent") || strings.Contains(w.Body.String(), fmt.Sprint(x.f.user)) {
		x.t.Fatalf("path=%s want %d got %d %.180s", path, want, w.Code, w.Body.String())
	}
	if path == "/v1/users" && want == 202 {
		x.registration = result["request_id"].(string)
	}
	return result
}

const userOne = `{"external_user_id":"` + pilotOne + `","verified":true}`
const userTwo = `{"external_user_id":"` + pilotTwo + `","verified":true}`
const wallet = `{"wallet_profile":"default"}`

func (x *partnerFixture) bind() string {
	x.t.Helper()
	x.send("/v1/users", "open", userOne, false, 202)
	r := x.send("/v1/users", "open", userOne, true, 201)
	id := r["id"].(string)
	x.send("/v1/users/"+id+"/groups", "groups", wallet, false, 200)
	return "/v1/users/" + id + "/subscription"
}
func (x *partnerFixture) ev(v int, plan, why string, days int) string {
	data := map[string]any{"version": v, "event_id": fmt.Sprintf("evt%d", v), "subscription_id": "contract", "state": "active", "plan": plan, "reason": why, "effective_at": x.f.now}
	if days > 0 {
		data["expires_at"] = x.f.now.Add(time.Duration(days) * 24 * time.Hour)
	}
	if why == "full_refund" {
		data["refunded_event_id"] = "evt2"
	}
	if why == "deactivation" {
		delete(data, "plan")
		data["state"] = "disabled"
	}
	b, _ := json.Marshal(data)
	return string(b)
}
func TestPartnerFlow(t *testing.T) {
	x := partnerSetup(t)
	for _, body := range []string{`{}`, `{"verified":true,"verified":false}`, userOne[:len(userOne)-1] + `,"user_id":1}`, strings.ReplaceAll(userOne, "verified", "Verified"), userOne + userOne} {
		x.send("/v1/users", "bad", body, false, 400)
	}
	x.send("/v1/users", "out", strings.ReplaceAll(userOne, "01", "03"), true, 403)
	path := x.bind()
	x.send("/v1/users", "other", userTwo, false, 202)
	x.send("/v1/users", "other", userTwo, true, 409)
	x.send("/v1/users", "open", strings.ReplaceAll(userOne, `true`, `true,"email":"x@example.org"`), true, 409)
	activate := x.ev(1, "free", "activation", 0)
	x.send(path, "evt1", activate, false, 202)
	x.send(path, "evt1", activate, true, 200)
	x.send(path, "evt1", activate, false, 200)
	*x.f.groups[101].MonthlyUsageUSD = 1.25
	x.send(path, "evt2", x.ev(2, "pro", "upgrade", 30), false, 200)
	x.send(path, "evt2", x.ev(2, "standard", "upgrade", 30), false, 409)
	refund := x.ev(3, "free", "full_refund", 0)
	x.send(path, "evt3", refund, false, 200)
	x.send(path, "evt3", refund, false, 200)
	if x.f.assigns != 2 || x.f.moves != 2 || *x.f.groups[101].MonthlyUsageUSD != 1.25 || x.f.groups[103].Status != "revoked" {
		t.Fatal("duplicate assignment or wrong refund")
	}
	x.send(path, "evt4", x.ev(4, "", "deactivation", 0), true, 200)
	if x.f.stops != 1 {
		t.Fatal("deactivation not confirmed")
	}
	x.token += "2"
	x.key1 += 4
	x.key2 += 4
	x.send(path, "evt1", activate, true, 404)
	path2 := x.bind()
	if path2 == path {
		t.Fatal("partner collision")
	}
	x.send(path2, "evt1", activate, true, 200)
}

func (f *partnerStub) preflightPlan(_ context.Context, op nativePlanOp) error {
	if !op.ExpiresAt.IsZero() {
		_, err := nativeDays(op.EffectiveAt, op.ExpiresAt)
		return err
	}
	return nil
}
