package membership

import (
	"encoding/json"
	"errors"
	"net/http"
	"testing"
)

func piTestPair() partnerKeyPair {
	return partnerKeyPair{AccountID: "pa_1", UserID: 17, WalletID: 21, SubscriptionID: 22, WalletGroup: 4, SubscriptionGroup: 101}
}

func piTestKeys(group int64, wallet, sub string) []piTestJSON {
	return []piTestJSON{
		{"id": 21, "user_id": 17, "group_id": 4, "name": "cb-pa_1-wallet", "status": wallet},
		{"id": 22, "user_id": 17, "group_id": group, "name": "cb-pa_1-subscription", "status": sub},
		{"id": 23, "user_id": 17, "group_id": 4, "name": "personal", "status": "active"},
		{"id": 24, "user_id": 17, "group_id": 4, "name": "cb-pa_2-wallet", "status": "active"},
	}
}

func piTestInventory(items []piTestJSON) piTestStep {
	return piTestAdmin("GET", "/users/17/api-keys", piTestJSON{
		"page": 1, "pages": 1, "total": len(items), "items": items,
	}, nil)
}

func TestPartnerIdentityVerifyKeys(t *testing.T) {
	pair := piTestPair()
	keys := piTestKeys(101, "active", "active")
	page := func(n int, items []piTestJSON) piTestStep {
		return piTestAdmin("GET", "/users/17/api-keys", piTestJSON{
			"page": n, "pages": 2, "total": len(keys), "items": items,
		}, nil)
	}
	s := piTestServer(t, page(1, keys[:1]), page(2, keys[1:]))
	if err := s.verifyPartnerKeys(t.Context(), pair); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func([]piTestJSON){
		func(k []piTestJSON) { k[0]["id"] = 25 },
		func(k []piTestJSON) { k[1]["user_id"] = 18 },
		func(k []piTestJSON) { k[0]["group_id"] = nil },
		func(k []piTestJSON) { k[1]["group_id"] = 103 },
		func(k []piTestJSON) { k[0]["name"] = "cb-pa_2-wallet" },
		func(k []piTestJSON) { k[1]["name"] = "personal" },
		func(k []piTestJSON) { k[0]["status"] = "inactive" },
		func(k []piTestJSON) { k[1]["status"] = "expired" },
		func(k []piTestJSON) { k[0]["expires_at"] = "2000-01-01T00:00:00Z" },
		func(k []piTestJSON) { k[1]["quota"] = 1; k[1]["quota_used"] = 1 },
		func(k []piTestJSON) { k[2] = k[0] },
		func(k []piTestJSON) { k[2]["name"] = k[1]["name"] },
		func(k []piTestJSON) { k[2] = k[3] },
	} {
		keys := piTestKeys(101, "active", "active")
		change(keys)
		s := piTestServer(t, piTestInventory(keys))
		if err := s.verifyPartnerKeys(t.Context(), pair); !errors.Is(err, errPartnerIdentity) {
			t.Errorf("accepted invalid key metadata: %v", err)
		}
	}
	s = piTestServer(t, piTestAdmin("GET", "/users/17/api-keys", piTestJSON{
		"page": 1, "pages": 1, "items": keys, "total": 5,
	}, nil))
	if err := s.verifyPartnerKeys(t.Context(), pair); !errors.Is(err, errPartnerIdentity) {
		t.Errorf("incomplete inventory: %v", err)
	}
	s = piTestServer(t, page(1, keys[:2]), piTestAdmin("GET", "/users/17/api-keys", piTestJSON{
		"page": 2, "pages": 2, "total": 3, "items": keys[2:3],
	}, nil))
	if err := s.verifyPartnerKeys(t.Context(), pair); !errors.Is(err, errPartnerIdentity) {
		t.Errorf("inventory changed across pages: %v", err)
	}
}

func TestPartnerIdentityMoveKey(t *testing.T) {
	pair := piTestPair()
	before := piTestInventory(piTestKeys(101, "active", "active"))
	after := piTestInventory(piTestKeys(102, "active", "active"))
	move := func(reply any) piTestStep {
		return piTestAdmin("PUT", "/api-keys/22", reply, func(t *testing.T, r *http.Request) {
			var body piTestJSON
			if r.Header.Get("Idempotency-Key") != "receipt" || json.NewDecoder(r.Body).Decode(&body) != nil ||
				len(body) != 1 || body["group_id"] != float64(102) {
				t.Error("expected only a receipted subscription group change")
			}
		})
	}
	changed := piTestKeys(102, "active", "active")
	changed[0]["group_id"] = 7
	for _, tc := range []struct {
		name  string
		steps []piTestStep
		ok    bool
	}{
		{"move", []piTestStep{before, move(piTestJSON{}), after}, true},
		{"lost response", []piTestStep{before, move(503), after}, true},
		{"already moved", []piTestStep{after}, true},
		{"wrong group", []piTestStep{piTestInventory(piTestKeys(103, "active", "active"))}, false},
		{"unchanged", []piTestStep{before, move(piTestJSON{}), before}, false},
		{"write failed", []piTestStep{before, move(503), before}, false},
		{"verification unavailable", []piTestStep{before, move(piTestJSON{}), piTestAdmin("GET", "/users/17/api-keys", 503, nil)}, false},
		{"wallet changed", []piTestStep{before, move(piTestJSON{}), piTestInventory(changed)}, false},
		{"disabled", []piTestStep{piTestInventory(piTestKeys(101, "inactive", "active"))}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := piTestServer(t, tc.steps...)
			if err := s.movePartnerKey(t.Context(), pair, 102, "receipt"); (err == nil) != tc.ok {
				t.Fatalf("move: %v", err)
			}
		})
	}
	s := piTestServer(t)
	if err := s.movePartnerKey(t.Context(), pair, 102, "receipt\r\nextra"); !errors.Is(err, errPartnerIdentity) {
		t.Errorf("invalid receipt: %v", err)
	}
	if err := s.movePartnerKey(t.Context(), pair, 4, "receipt"); !errors.Is(err, errPartnerIdentity) {
		t.Errorf("wallet as subscription: %v", err)
	}
	pair.SubscriptionID = pair.WalletID
	if err := s.verifyPartnerKeys(t.Context(), pair); !errors.Is(err, errPartnerIdentity) {
		t.Errorf("shared key: %v", err)
	}
}

func TestPartnerIdentityDisableKeys(t *testing.T) {
	pair := piTestPair()
	profile := piTestProfile(17)
	before := piTestInventory(piTestKeys(101, "active", "active"))
	partial := piTestInventory(piTestKeys(101, "inactive", "active"))
	after := piTestInventory(piTestKeys(101, "inactive", "inactive"))
	disable := func(id int, status int) piTestStep {
		args := piTestJSON{"id": float64(id), "body": piTestJSON{"status": "inactive"}}
		return piTestMCP("user_update_api_key", args, status, piTestJSON{"id": id, "status": "inactive"})
	}
	s := piTestServer(t,
		profile, before, disable(21, 200), partial, disable(22, 503), partial,
		profile, partial, disable(22, 503), after,
		profile, after)
	if err := s.disablePartnerKeys(t.Context(), pair, "test-user"); err == nil ||
		errors.Is(err, errPartnerIdentity) || errors.Is(err, errPartnerConsent) {
		t.Fatalf("expected transient failure after first key: %v", err)
	}
	for range 2 {
		if err := s.disablePartnerKeys(t.Context(), pair, "test-user"); err != nil {
			t.Fatalf("recover or replay: %v", err)
		}
	}
	reverse := piTestInventory(piTestKeys(101, "active", "inactive"))
	s = piTestServer(t, profile, reverse, disable(21, 200), after)
	if err := s.disablePartnerKeys(t.Context(), pair, "test-user"); err != nil {
		t.Fatalf("expected only wallet still needing deactivation: %v", err)
	}
	for _, tc := range []struct {
		name  string
		steps []piTestStep
		want  error
	}{
		{"wrong profile", []piTestStep{piTestProfile(18)}, errPartnerConsent},
		{"wrong pair", []piTestStep{profile, piTestInventory(piTestKeys(102, "active", "active"))}, errPartnerIdentity},
		{"denied", []piTestStep{profile, before, disable(21, 403), before}, errPartnerConsent},
		{"no readback proof", []piTestStep{profile, before, disable(21, 200), before}, errPartnerIdentity},
		{"wallet reactivated", []piTestStep{profile, partial, disable(22, 200), reverse}, errPartnerIdentity},
		{"changed ownership", []piTestStep{profile, before, disable(21, 200),
			piTestInventory(piTestKeys(102, "inactive", "active"))}, errPartnerIdentity},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := piTestServer(t, tc.steps...)
			if err := s.disablePartnerKeys(t.Context(), pair, "test-user"); !errors.Is(err, tc.want) {
				t.Fatalf("disable: %v", err)
			}
		})
	}
}
