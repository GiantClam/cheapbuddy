package membership

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

type piTestJSON = map[string]any
type piTestStep func(*testing.T, http.ResponseWriter, *http.Request)

// Ordered requests make an extra create, an accidental write to a personal key,
// or a missing readback fail the test even when the operation returned an error.
func piTestServer(t *testing.T, steps ...piTestStep) *server {
	t.Helper()
	var calls atomic.Int32
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(calls.Add(1)) - 1
		if i >= len(steps) {
			t.Errorf("unexpected call %d: %s %s", i+1, r.Method, r.URL.Path)
			w.WriteHeader(500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		steps[i](t, w, r)
	}))
	t.Cleanup(func() {
		up.Close()
		if n := int(calls.Load()); n != len(steps) {
			t.Errorf("got %d native requests, want %d", n, len(steps))
		}
	})
	return &server{cfg: Config{Sub2APIURL: up.URL, AdminKey: "test-admin"}, client: up.Client()}
}

func piTestAdmin(method, path string, data any, check func(*testing.T, *http.Request)) piTestStep {
	return func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		if r.Method != method || r.URL.Path != "/api/v1/admin"+path ||
			r.Header.Get("x-api-key") != "test-admin" || r.Header.Get("Authorization") != "" {
			t.Errorf("unexpected admin request: %s %s", r.Method, r.URL.Path)
		}
		if check != nil {
			check(t, r)
		}
		if status, ok := data.(int); ok {
			w.WriteHeader(status)
			_, _ = fmt.Fprint(w, `{"code":1,"reason":"EMAIL_EXISTS"}`)
			return
		}
		if err := json.NewEncoder(w).Encode(piTestJSON{"code": 0, "data": data}); err != nil {
			t.Error(err)
		}
	}
}

func piTestMCP(tool string, args piTestJSON, status int, data any) piTestStep {
	return func(t *testing.T, w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.RequestURI() != "/api/v1/mcp" || r.Header.Get("x-api-key") != "" ||
			r.Header.Get("Authorization") != "Bearer test-user" || r.Header.Get("MCP-Protocol-Version") != "2025-06-18" ||
			r.Header.Get("Content-Type") != "application/json" || !strings.Contains(r.Header.Get("Accept"), "text/event-stream") {
			t.Errorf("unexpected MCP request: %s %s", r.Method, r.URL.Path)
		}
		var req piTestJSON
		want := piTestJSON{"name": tool, "arguments": args}
		if json.NewDecoder(r.Body).Decode(&req) != nil || req["jsonrpc"] != "2.0" ||
			req["method"] != "tools/call" || !reflect.DeepEqual(req["params"], want) {
			t.Errorf("unexpected MCP payload for %s", tool)
		}
		text, _ := json.Marshal(piTestJSON{"http_status": status, "result": piTestJSON{"code": 0, "data": data}})
		result := piTestJSON{"isError": status != 200, "content": []piTestJSON{{"type": "text", "text": string(text)}}}
		if err := json.NewEncoder(w).Encode(piTestJSON{"jsonrpc": "2.0", "id": req["id"], "result": result}); err != nil {
			t.Error(err)
		}
	}
}

func piTestProfile(id int64) piTestStep {
	return piTestMCP("user_get_profile", piTestJSON{}, 200, piTestJSON{"id": id, "role": "user", "status": "active"})
}

func TestPartnerIdentityProfile(t *testing.T) {
	for _, token := range []string{"", "Bearer test-user", "test-user\r\nother", "test-admin"} {
		if id, err := piTestServer(t).partnerProfile(t.Context(), token); id != 0 || !errors.Is(err, errPartnerConsent) {
			t.Errorf("invalid token: %d, %v", id, err)
		}
	}
	s := piTestServer(t, piTestProfile(17), piTestMCP("user_get_profile", piTestJSON{}, 200,
		piTestJSON{"user_id": 17, "role": "user", "status": "active"}))
	for range 2 {
		if id, err := s.partnerProfile(t.Context(), "test-user"); id != 17 || err != nil {
			t.Fatalf("profile: %d, %v", id, err)
		}
	}
	for _, profile := range []piTestJSON{
		{"id": 0}, {"id": 17, "user_id": 18, "role": "user", "status": "active"},
		{"id": 17, "role": "admin", "status": "active"}, {"id": 17, "role": "user", "status": "disabled"},
		{"id": 17, "role": "user", "status": "active", "deleted_at": "2026-01-01"},
		{"id": 9007199254740993, "role": "user", "status": "active"},
	} {
		s := piTestServer(t, piTestMCP("user_get_profile", piTestJSON{}, 200, profile))
		if id, err := s.partnerProfile(t.Context(), "test-user"); id != 0 || err == nil {
			t.Errorf("accepted invalid profile: %d", id)
		}
	}
}

func TestPartnerIdentityProfileFailures(t *testing.T) {
	for _, tc := range []struct {
		httpStatus int
		body       string
		want       error
	}{
		{401, "private", errPartnerConsent},
		{403, "", errPartnerConsent},
		{503, "private", nil},
		{200, `{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"private"}}`, errPartnerConsent},
		{200, `{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"private"}}`, nil},
		{200, `{"jsonrpc":"2.0","id":2,"result":{}}`, errPartnerIdentity},
		{200, `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{}"}]}}`, errPartnerIdentity},
	} {
		s := piTestServer(t, func(_ *testing.T, w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(tc.httpStatus)
			_, _ = fmt.Fprint(w, tc.body)
		})
		id, err := s.partnerProfile(t.Context(), "test-user")
		if id != 0 || err == nil || strings.Contains(err.Error(), "private") ||
			(tc.want != nil && !errors.Is(err, tc.want)) ||
			(tc.want == nil && (errors.Is(err, errPartnerConsent) || errors.Is(err, errPartnerIdentity))) {
			t.Errorf("HTTP %d: %d, %v", tc.httpStatus, id, err)
		}
	}
}

const piTestEmail = "verified+partner@example.org"
const piTestMarker = "opaque-intent"

func piTestUser() piTestJSON {
	return piTestJSON{"id": 17, "email": piTestEmail, "notes": piTestMarker, "role": "user", "status": "active"}
}

func piTestSearch(users ...piTestJSON) piTestStep {
	return piTestAdmin("GET", "/users", piTestJSON{
		"page": 1, "pages": 1, "total": len(users), "items": append([]piTestJSON{}, users...),
	}, func(t *testing.T, r *http.Request) {
		if r.URL.Query().Get("search") != piTestEmail || strings.Contains(r.URL.RawQuery, piTestMarker) ||
			r.URL.Query().Get("include_subscriptions") != "false" {
			t.Error("expected a search by escaped email only")
		}
	})
}

func TestPartnerIdentityProvisionAfterLostResponse(t *testing.T) {
	s := piTestServer(t, piTestSearch(), piTestAdmin("POST", "/users", 503, nil),
		piTestSearch(piTestUser()), piTestAdmin("GET", "/users/17", piTestUser(), nil))
	id, err := s.provisionPartner(t.Context(), piTestEmail, piTestMarker, false)
	if id != 0 || err == nil || errors.Is(err, errPartnerConsent) || errors.Is(err, errPartnerIdentity) {
		t.Fatalf("expected transient create failure, got %d, %v", id, err)
	}
	id, err = s.provisionPartner(t.Context(), piTestEmail, piTestMarker, true)
	if id != 17 || err != nil {
		t.Fatalf("expected read-only recovery, got %d, %v", id, err)
	}
}

func TestPartnerIdentityProvision(t *testing.T) {
	var previous string
	create := piTestAdmin("POST", "/users", piTestUser(), func(t *testing.T, r *http.Request) {
		var body piTestJSON
		if json.NewDecoder(r.Body).Decode(&body) != nil || body["email"] != piTestEmail ||
			body["role"] != "user" || body["notes"] != piTestMarker || body["balance"] != float64(0) ||
			body["allowed_groups"] != nil || body["restrict_public_groups"] != nil || r.Header.Get("Idempotency-Key") != "" {
			t.Error("unexpected user creation fields")
		}
		password, _ := body["password"].(string)
		if len(password) < 32 || password == previous {
			t.Error("missing or reused initial password")
		}
		previous = password
	})
	read := piTestAdmin("GET", "/users/17", piTestUser(), nil)
	s := piTestServer(t, piTestSearch(), create, read, piTestSearch(), create, read,
		piTestSearch(piTestUser()), read, piTestSearch(piTestUser()), read)
	for _, dispatched := range []bool{false, false, false, true} {
		id, err := s.provisionPartner(t.Context(), piTestEmail, piTestMarker, dispatched)
		if id != 17 || err != nil {
			t.Fatalf("provision: %d, %v", id, err)
		}
	}
}

func TestPartnerIdentityProvisionFailClosed(t *testing.T) {
	existing, other, admin, unmarked := piTestUser(), piTestUser(), piTestUser(), piTestUser()
	existing["notes"] = piTestMarker + "-other"
	other["email"] = "other@example.org"
	admin["role"] = "admin"
	unmarked["email"] = strings.ToUpper(piTestEmail)
	delete(unmarked, "notes")
	for _, tc := range []struct {
		name       string
		dispatched bool
		steps      []piTestStep
		want       error
	}{
		{"existing", false, []piTestStep{piTestSearch(existing)}, errPartnerConsent},
		{"unmarked existing", false, []piTestStep{piTestSearch(unmarked)}, errPartnerConsent},
		{"conflict", false, []piTestStep{piTestSearch(), piTestAdmin("POST", "/users", 409, nil)}, errPartnerConsent},
		{"wrong create", false, []piTestStep{piTestSearch(), piTestAdmin("POST", "/users", other, nil)}, errPartnerIdentity},
		{"no retry", true, []piTestStep{piTestSearch()}, errPartnerIdentity},
		{"lost marker", true, []piTestStep{piTestSearch(existing)}, errPartnerConsent},
		{"fuzzy", true, []piTestStep{piTestSearch(other)}, errPartnerIdentity},
		{"ambiguous", true, []piTestStep{piTestSearch(piTestUser(), piTestUser())}, errPartnerIdentity},
		{"privileged", true, []piTestStep{piTestSearch(admin)}, errPartnerIdentity},
		{"changed", true, []piTestStep{piTestSearch(piTestUser()), piTestAdmin("GET", "/users/17", other, nil)}, errPartnerIdentity},
		{"truncated", true, []piTestStep{piTestAdmin("GET", "/users", piTestJSON{
			"page": 1, "pages": 1, "total": 1, "items": []piTestJSON{piTestUser()}, "total_is_lower_bound": true,
		}, nil)}, errPartnerIdentity},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := piTestServer(t, tc.steps...)
			id, err := s.provisionPartner(t.Context(), piTestEmail, piTestMarker, tc.dispatched)
			if id != 0 || !errors.Is(err, tc.want) {
				t.Fatalf("provision: %d, %v", id, err)
			}
		})
	}
	s := piTestServer(t)
	for _, args := range [][2]string{{"not-email", piTestMarker}, {piTestEmail, ""}, {"A <a@example.org>", piTestMarker}} {
		if _, err := s.provisionPartner(t.Context(), args[0], args[1], false); err == nil {
			t.Fatal("accepted invalid input")
		}
	}
}

func TestPartnerIdentityWalletGroup(t *testing.T) {
	if err := piTestServer(t).checkWalletGroup(t.Context(), 5); !errors.Is(err, errPartnerIdentity) {
		t.Fatalf("unexpected group: %v", err)
	}
	for _, tc := range []struct {
		id              int64
		status, billing string
		valid           bool
	}{
		{4, "active", "standard", true}, {5, "active", "standard", false},
		{4, "inactive", "standard", false}, {4, "active", "subscription", false},
	} {
		data := piTestJSON{"id": tc.id, "status": tc.status, "subscription_type": tc.billing}
		s := piTestServer(t, piTestAdmin("GET", "/groups/4", data, nil))
		if err := s.checkWalletGroup(t.Context(), 4); (err == nil) != tc.valid {
			t.Errorf("group %+v: %v", tc, err)
		}
	}
}
