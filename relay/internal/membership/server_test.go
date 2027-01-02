package membership

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func fixture(t *testing.T, upstream http.HandlerFunc) http.Handler {
	t.Helper()
	provider := httptest.NewServer(upstream)
	t.Cleanup(provider.Close)
	h, err := New(Config{
		Sub2APIURL: provider.URL, MediaToken: "media-token", MediaAdminKey: "key-list-key",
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
	_, _ = fmt.Fprint(w, `{"code":0,"data":`+data+`}`)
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

func TestMediaDecisionKeepsSubscriptionAndWalletSeparate(t *testing.T) {
	h := fixture(t, func(w http.ResponseWriter, _ *http.Request) {
		success(w, `{"page":1,"pages":1,"items":[{"id":100,"user_id":42,"group_id":4},{"id":101,"user_id":42,"group_id":12}]}`)
	})
	for _, tc := range []struct {
		body, contains string
		code           int
	}{
		{`{"user_id":42,"api_key_id":100,"model":"MiniMax-H3","path":"/v1/videos"}`, `"billing_mode":"wallet"`, http.StatusOK},
		{`{"user_id":42,"api_key_id":101,"model":"MiniMax-H3","path":"/v1/videos"}`, "MEMBERSHIP_TEXT_ONLY", http.StatusForbidden},
	} {
		w := membershipRequest(h, "POST", "/internal/membership/media-decision", "media-token", "", "", tc.body)
		if w.Code != tc.code || !strings.Contains(w.Body.String(), tc.contains) {
			t.Fatalf("decision code=%d body=%s", w.Code, w.Body)
		}
	}
	s := &server{}
	w := httptest.NewRecorder()
	s.writeSubscriptionMediaDecision(w, "gpt-image-2.6", "/v1/images/generations", false)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"billing_mode":"native"`) {
		t.Fatalf("native decision code=%d body=%s", w.Code, w.Body)
	}
	s.cfg.SubscriptionNewAPIMedia = true
	w = httptest.NewRecorder()
	s.writeSubscriptionMediaDecision(w, "MiniMax-H3", "/v1/videos", true)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"billing_mode":"subscription_newapi"`) {
		t.Fatalf("subscription decision code=%d body=%s", w.Code, w.Body)
	}
}

func TestMediaDecisionRequiresEligibleWindowAndBoundPlanKey(t *testing.T) {
	x := partnerSetup(t)
	x.applyFree()
	planGroup := x.s.cfg.Partners[0].Groups["free"]
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != fmt.Sprintf("/api/v1/admin/users/%d/api-keys", x.f.user) || r.Header.Get("x-api-key") != "key-list-key" {
			t.Errorf("unexpected native key lookup: %s", r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		success(w, fmt.Sprintf(`{"page":1,"pages":1,"items":[{"id":%d,"user_id":%d,"group_id":%d},{"id":%d,"user_id":%d,"group_id":4},{"id":%d,"user_id":%d,"group_id":%d}]}`,
			x.key1, x.f.user, planGroup, x.key2, x.f.user, x.key2+1, x.f.user, planGroup))
	}))
	t.Cleanup(upstream.Close)
	base := x.s.cfg
	base.Sub2APIURL = upstream.URL
	base.MediaToken = "media-token"
	base.MediaAdminKey = "key-list-key"
	base.StandardGroupID = base.Partners[0].Groups["standard"] + 300
	base.ProGroupID = base.StandardGroupID + 1
	base.SubscriptionImageGroupID = planGroup
	for _, tc := range []struct {
		name, model, path, decision string
		key                         int64
		flag, eligible              bool
		status                      int
	}{
		{"disabled-image", "gpt-image-2.6", "/v1/images/generations", "native", x.key1, false, true, 200},
		{"disabled-video", "MiniMax-H3", "/v1/videos", "MEMBERSHIP_MEDIA_NOT_ALLOWED", x.key1, false, true, 403},
		{"previous-window-image", "gpt-image-2.6", "/v1/images/generations", "native", x.key1, true, false, 200},
		{"previous-window-video", "MiniMax-H3", "/v1/videos", "MEMBERSHIP_MEDIA_NOT_ALLOWED", x.key1, true, false, 403},
		{"eligible-image", "gpt-image-2.6", "/v1/images/generations", "subscription_newapi", x.key1, true, true, 200},
		{"eligible-video", "MiniMax-H3", "/v1/videos", "subscription_newapi", x.key1, true, true, 200},
		{"wallet-video", "MiniMax-H3", "/v1/videos", "wallet", x.key2, true, true, 200},
		{"unlinked-plan-key", "MiniMax-H3", "/v1/videos", "MEMBERSHIP_TEXT_ONLY", x.key2 + 1, true, true, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := base
			cfg.SubscriptionNewAPIMedia = tc.flag
			h, err := New(cfg)
			if err != nil {
				t.Fatal(err)
			}
			body := fmt.Sprintf(`{"user_id":%d,"api_key_id":%d,"model":%q,"path":%q,"subscription_cycle_enabled":%t}`,
				x.f.user, tc.key, tc.model, tc.path, tc.eligible)
			w := membershipRequest(h, "POST", "/internal/membership/media-decision", "media-token", "", "", body)
			if w.Code != tc.status || !strings.Contains(w.Body.String(), `"`+tc.decision+`"`) {
				t.Fatalf("decision code=%d body=%s, want %d %s", w.Code, w.Body, tc.status, tc.decision)
			}
		})
	}
}
