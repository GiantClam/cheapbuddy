package membership

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func TestManagedPartnerCanStopBeforeAnyKeyIsIssued(t *testing.T) {
	x := partnerSetup(t)
	x.s.cfg.Partners[0].ManagedKeys = true
	id := opaque("pa_")
	if _, err := x.s.cfg.Pool.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.partner_bindings
		(id,environment,partner,external_id,user_id,state) VALUES($1,$2,'onesagent',$3,$4,$5)`,
		id, x.s.cfg.Environment, pilotOne, x.f.user, accountState{Managed: true, ProvisionSent: true, Expected: x.f.user}); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodPut, "/v1/users/"+id+"/subscription",
		strings.NewReader(x.ev(1, "", "deactivation", 0)))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+x.token)
	r.Header.Set("Idempotency-Key", "evt1")
	x.s.ServeHTTP(w, r)
	var result reply
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Status != "disabled" ||
		result.KeyIDs != nil || strings.Contains(w.Body.String(), strconv.FormatInt(x.f.user, 10)) {
		t.Fatalf("deactivation before provisioning returned HTTP %d", w.Code)
	}
	if x.f.assigns != 0 {
		t.Fatal("retiring an unused binding must not create a native subscription")
	}
}

func TestManagedPartnerKeysLifecycle(t *testing.T) {
	t.Run("exact", func(t *testing.T) { testManagedPartnerKeysLifecycle(t, pilotOne, false) })
	t.Run("full nonpilot", func(t *testing.T) { testManagedPartnerKeysLifecycle(t, ordinaryAccount, true) })
}

func testManagedPartnerKeysLifecycle(t *testing.T, externalID string, allowAll bool) {
	t.Helper()
	x := partnerSetup(t)
	x.s.cfg.Partners[0].ManagedKeys = true
	x.s.cfg.Partners[0].AllowAllAccounts = allowAll
	privateToken := strings.Repeat("t", 48)
	x.s.cfg.ManagedKeysToken = privateToken

	var mu sync.Mutex
	var opened string
	writes := map[string]int{}
	retired := map[string]bool{}
	sub := "cbk_" + strings.Repeat("A", 43)
	walletKey := "cbk_" + strings.Repeat("B", 43)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch r.URL.Path {
		case fmt.Sprintf("/api/v1/admin/users/%d", x.f.user):
			var id string
			if err := x.s.cfg.Pool.QueryRow(r.Context(), `SELECT id FROM cheapbuddy_integration.partner_bindings
				WHERE environment=$1 AND partner=$2 AND external_id=$3`,
				x.s.cfg.Environment, "onesagent", externalID).Scan(&id); err != nil {
				w.WriteHeader(503)
				return
			}
			data := map[string]any{"id": x.f.user, "notes": "cb-" + id, "status": "active", "role": "user"}
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": data})
		case "/v1/managed-partner-key":
			var op managedKeyOperation
			if r.Header.Get("Authorization") != "Bearer "+privateToken || json.NewDecoder(r.Body).Decode(&op) != nil ||
				op.BindingID != opened || op.UserID != x.f.user {
				w.WriteHeader(403)
				return
			}
			id := x.key1
			if op.Purpose == "wallet" {
				id = x.key2
			}
			if r.Method == http.MethodDelete && op.KeyID == id {
				retired[op.Purpose] = true
				w.WriteHeader(204)
				return
			}
			if r.Method != http.MethodPut || op.Purpose == "subscription" && (op.Candidate != sub || op.GroupID != 101) ||
				op.Purpose == "wallet" && (op.Candidate != walletKey || op.GroupID != 4) {
				w.WriteHeader(400)
				return
			}
			writes[op.Purpose]++
			if op.Purpose == "wallet" && writes[op.Purpose] == 1 {
				w.WriteHeader(503)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]int64{"key_id": id})
		default:
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	x.s.cfg.Sub2APIURL, x.s.cfg.ManagedKeysURL = upstream.URL, upstream.URL
	x.s.client = upstream.Client()

	send := func(method, path, idem, body string, mode bool, keys managedKeyCandidates, status int) reply {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+x.token)
		r.Header.Set("Idempotency-Key", idem)
		if mode {
			r.Header.Set("X-CheapBuddy-Managed-Keys", "v1")
		}
		if keys.valid() {
			r.Header.Set("X-CheapBuddy-Managed-Subscription-Key", keys.subscription)
			r.Header.Set("X-CheapBuddy-Managed-Wallet-Key", keys.wallet)
		}
		w := httptest.NewRecorder()
		x.s.ServeHTTP(w, r)
		var got reply
		if w.Code != status || json.Unmarshal(w.Body.Bytes(), &got) != nil ||
			strings.Contains(w.Body.String(), sub) || strings.Contains(w.Body.String(), walletKey) {
			t.Fatalf("unexpected status %d for %s %s", w.Code, method, path)
		}
		return got
	}
	start := fmt.Sprintf(`{"external_user_id":%q,"verified":true,"email":"managed@example.invalid"}`, externalID)
	var pendingID string
	if !allowAll {
		// A pending registration can opt into managed credentials without changing
		// the recorded registration body or re-creating the user.
		pendingID = send(http.MethodPost, "/v1/users", "open-managed", start, false, managedKeyCandidates{}, 202).ID
	}
	managed := send(http.MethodPost, "/v1/users", "open-managed", start, true, managedKeyCandidates{}, 201)
	replayed := send(http.MethodPost, "/v1/users", "open-managed", start, true, managedKeyCandidates{}, 201)
	if !managed.Managed || managed.ID == "" || replayed.ID != managed.ID || pendingID != "" && managed.ID != pendingID ||
		managed.ManagedUserID != x.f.user || x.f.provisions != 1 {
		t.Fatal("managed ownership was not established exactly once")
	}
	mu.Lock()
	opened = managed.ID
	mu.Unlock()
	noEmail := send(http.MethodPost, "/v1/users", "other-managed", userTwo, true, managedKeyCandidates{}, 202)
	if noEmail.Managed || noEmail.ManagedUserID != 0 {
		t.Fatal("a verified email alone or an unprovisioned account must not expose native ownership")
	}
	path := "/v1/users/" + opened
	send(http.MethodPut, path+"/groups", "groups", wallet, false, managedKeyCandidates{}, 200)
	activation := x.ev(1, "free", "activation", 0)
	send(http.MethodPut, path+"/subscription", "evt1", activation, false, managedKeyCandidates{}, 403)
	keys := managedKeyCandidates{sub, walletKey}
	send(http.MethodPut, path+"/subscription", "evt1", activation, false, keys, 503)
	got := send(http.MethodPut, path+"/subscription", "evt1", activation, false, keys, 200)
	if got.KeyIDs == nil || got.KeyIDs.Subscription != x.key1 || got.KeyIDs.Wallet != x.key2 || x.f.assigns != 1 {
		t.Fatal("expected an applied Free subscription with the same two native keys")
	}
	send(http.MethodPut, path+"/subscription", "evt1", activation, false, keys, 200)
	send(http.MethodPut, path+"/subscription", "evt1", activation, false, managedKeyCandidates{sub, "cbk_" + strings.Repeat("C", 43)}, 409)
	var stored string
	if err := x.s.cfg.Pool.QueryRow(t.Context(), `SELECT state::text FROM cheapbuddy_integration.partner_bindings WHERE id=$1`, opened).Scan(&stored); err != nil ||
		strings.Contains(stored, sub) || strings.Contains(stored, walletKey) {
		t.Fatal("model secrets must not be stored in member state")
	}
	send(http.MethodPut, path+"/subscription", "evt2", x.ev(2, "", "deactivation", 0), false, managedKeyCandidates{}, 200)
	mu.Lock()
	defer mu.Unlock()
	if writes["subscription"] != 2 || writes["wallet"] != 2 || !retired["subscription"] || !retired["wallet"] {
		t.Fatal("replay must keep the same candidates, and deactivation must retire both scoped keys")
	}
}
