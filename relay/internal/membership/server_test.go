package membership

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const tierRoute = "/internal/membership/accounts/account-1/tiers/standard"

func fixture(t *testing.T, upstream http.HandlerFunc) http.Handler {
	t.Helper()
	bindings := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/cheapbuddy-membership/bindings/account-1" || r.Header.Get("Authorization") != "Bearer binding-token" {
			t.Errorf("unexpected binding lookup: %s", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `{"account_id":"account-1","user_id":42,"binding_version":"version-1","verified_email":"member@example.com"}`)
	}))
	t.Cleanup(bindings.Close)
	provider := httptest.NewServer(upstream)
	t.Cleanup(provider.Close)
	h, err := New(Config{
		Sub2APIURL: provider.URL, BindingURL: bindings.URL, BindingToken: "binding-token",
		PartnerToken: "partner-token", MediaToken: "media-token", OperationsToken: "operations-token",
		AdminKey: "subscription-key", MediaAdminKey: "key-list-key", ProvisionAdminKey: "account-key",
		StandardGroupID: 11, ProGroupID: 12,
	})
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func membershipRequest(h http.Handler, method, path, token, version, key, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("X-Membership-Binding-Version", version)
	req.Header.Set("Idempotency-Key", key)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func success(w http.ResponseWriter, data string) {
	fmt.Fprint(w, `{"code":0,"data":`+data+`}`)
}

const standardGroup = `{"id":11,"platform":"composite","subscription_type":"subscription","status":"active","monthly_limit_usd":5,"rate_multiplier":1,"model_allowlist":{"enabled":true,"models":["gpt-text","claude-text"]}}`
const standardSub = `{"id":7,"user_id":42,"group_id":11,"status":"active","starts_at":"2025-01-01T00:00:00Z","expires_at":"2099-01-01T00:00:00Z","user":{"email":"secret@example.com"},"notes":"private"}`

func TestWriteRejectsUntrustedIdentityOrParameters(t *testing.T) {
	h := fixture(t, func(w http.ResponseWriter, _ *http.Request) {
		t.Error("untrusted request reached Sub2API")
		w.WriteHeader(500)
	})
	for _, row := range []struct {
		path, token, version, key, body string
		status                          int
	}{
		{tierRoute + "/assign", "model-key", "version-1", "", `{"days":30}`, 401},
		{tierRoute + "/assign", "partner-token", "old-version", "", `{"days":30}`, 409},
		{tierRoute + "/assign", "partner-token", "version-1", "", `{"days":30,"user_id":99}`, 400},
		{tierRoute + "/assign", "partner-token", "version-1", "", `{"days":0}`, 400},
		{tierRoute + "/extend", "partner-token", "version-1", "", `{"days":30,"subscription_id":7}`, 400},
		{tierRoute + "/revoke", "partner-token", "version-1", "", `{"subscription_id":7}`, 401},
		{strings.Replace(tierRoute, "standard", "wallet", 1) + "/assign", "partner-token", "version-1", "", `{"days":30}`, 404},
	} {
		w := membershipRequest(h, "POST", row.path, row.token, row.version, row.key, row.body)
		if w.Code != row.status {
			t.Errorf("%s: status %d, want %d: %s", row.path, w.Code, row.status, w.Body)
		}
	}
}

func TestExtendChecksOwnershipAndReadsBackNativeState(t *testing.T) {
	writes := 0
	other := false
	h := fixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != "subscription-key" {
			t.Error("subscription access used the wrong credential")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v1/admin/groups/11":
			success(w, standardGroup)
		case "GET /api/v1/admin/subscriptions/7":
			if other {
				success(w, strings.Replace(standardSub, `"user_id":42`, `"user_id":99`, 1))
				return
			}
			success(w, standardSub)
		case "POST /api/v1/admin/subscriptions/7/extend":
			writes++
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body) != 1 || body["days"] != float64(2) || r.Header.Get("Idempotency-Key") != "fixed-renewal-key" {
				t.Errorf("unexpected native request: %v (%v)", body, err)
			}
			success(w, `{"id":7}`)
		case "GET /api/v1/admin/subscriptions/7/progress":
			success(w, `{"id":7,"monthly":{"limit_usd":5,"used_usd":1}}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
			w.WriteHeader(500)
		}
	})
	w := membershipRequest(h, "POST", tierRoute+"/extend", "partner-token", "version-1", "fixed-renewal-key", `{"days":2,"subscription_id":7}`)
	if w.Code != 200 || writes != 1 || !strings.Contains(w.Body.String(), `"monthly_limit_usd":5`) || !strings.Contains(w.Body.String(), `"used_usd":1`) || strings.Contains(w.Body.String(), "secret@example.com") || strings.Contains(w.Body.String(), "private") {
		t.Fatalf("bad extend result: %d %s (writes %d)", w.Code, w.Body, writes)
	}
	other = true
	w = membershipRequest(h, "POST", tierRoute+"/extend", "partner-token", "version-1", "fixed-renewal-key", `{"days":2,"subscription_id":7}`)
	if w.Code != 403 || writes != 1 {
		t.Fatalf("cross-user extend: %d %s (writes %d)", w.Code, w.Body, writes)
	}
}

func TestMediaVerdictUsesExactNativeKeyAndSeparateCredential(t *testing.T) {
	group := "11"
	h := fixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/admin/users/42/api-keys" || r.Header.Get("x-api-key") != "key-list-key" {
			t.Errorf("unexpected media lookup: %s", r.URL.Path)
			w.WriteHeader(500)
			return
		}
		if r.URL.Query().Get("page") == "1" {
			success(w, `{"page":1,"pages":2,"items":[{"id":101,"user_id":42,"group_id":4}]}`)
			return
		}
		success(w, `{"page":2,"pages":2,"items":[{"id":100,"user_id":42,"group_id":`+group+`,"key":"sk-private"}]}`)
	})
	for _, row := range []struct {
		group  string
		status int
	}{{"11", 403}, {"12", 403}, {"4", 204}, {"null", 502}} {
		group = row.group
		w := membershipRequest(h, "POST", "/internal/membership/media-authorization", "media-token", "", "", `{"user_id":42,"api_key_id":100}`)
		if w.Code != row.status || strings.Contains(w.Body.String(), "sk-private") {
			t.Errorf("group %s: %d %s, want %d", group, w.Code, w.Body, row.status)
		}
	}
}

func TestAssignRejectsMisconfiguredGroupBeforeWrite(t *testing.T) {
	validGroup := false
	activeSubscription := false
	writes := 0
	h := fixture(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "GET /api/v1/admin/groups/11":
			if !validGroup {
				success(w, strings.Replace(standardGroup, `"enabled":true`, `"enabled":false`, 1))
				return
			}
			success(w, standardGroup)
		case "GET /api/v1/admin/users/42/subscriptions":
			if activeSubscription {
				success(w, `[`+standardSub+`]`)
				return
			}
			success(w, `[]`)
		case "GET /api/v1/admin/subscriptions":
			success(w, `{"page":1,"pages":0,"total":0,"items":[]}`)
		case "POST /api/v1/admin/subscriptions/assign":
			writes++
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body) != 3 || body["user_id"] != float64(42) || body["group_id"] != float64(11) || body["validity_days"] != float64(30) {
				t.Errorf("incorrect assignment: %#v (%v)", body, err)
			}
			success(w, `{"id":7}`)
		case "GET /api/v1/admin/subscriptions/7":
			success(w, standardSub)
		case "GET /api/v1/admin/subscriptions/7/progress":
			success(w, `{"id":7}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
			w.WriteHeader(500)
		}
	})
	w := membershipRequest(h, "POST", tierRoute+"/assign", "partner-token", "version-1", "", `{"days":30}`)
	if w.Code != http.StatusServiceUnavailable || writes != 0 {
		t.Fatalf("misconfigured group wrote to Sub2API: %d %s", w.Code, w.Body)
	}
	validGroup = true
	activeSubscription = true
	w = membershipRequest(h, "POST", tierRoute+"/assign", "partner-token", "version-1", "", `{"days":30}`)
	if w.Code != http.StatusConflict || writes != 0 {
		t.Fatalf("assign would extend an existing active card: %d %s", w.Code, w.Body)
	}
	activeSubscription = false
	w = membershipRequest(h, "POST", tierRoute+"/assign", "partner-token", "version-1", "", `{"days":30}`)
	if w.Code != http.StatusOK || writes != 1 || !strings.Contains(w.Body.String(), `"monthly":null`) {
		t.Fatalf("assign did not return native pending window: %d %s (writes %d)", w.Code, w.Body, writes)
	}
}
