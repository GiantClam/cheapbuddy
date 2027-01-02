package app

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/membership"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPartnerOnlyMediaCheck(t *testing.T) {
	url := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("isolated PostgreSQL required")
	}
	ctx := t.Context()
	db, err := store.Open(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = db.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	var seen atomic.Int64
	h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Add(1)
		w.WriteHeader(http.StatusForbidden)
	}))
	defer h.Close()
	s := Server{Config: config.Config{MembershipPartnerOnly: true, MembershipInternalURL: h.URL, Sub2APITimeout: time.Second}}
	id := time.Now().UnixNano()
	identity := upstream.Identity{UserID: id, APIKeyID: id}
	if got := s.membershipMediaStatus(ctx, identity, "test"); got != 502 {
		t.Fatalf("missing store: %d", got)
	}
	s.Store = db
	if got := s.membershipMediaStatus(ctx, identity, "test"); got != 204 || seen.Load() != 0 {
		t.Fatalf("unrelated user: %d", got)
	}
	binding := fmt.Sprintf("media-%d", id)
	if _, err = db.Pool.Exec(ctx, "INSERT INTO cheapbuddy_integration.partner_bindings (id, environment, partner, external_id, user_id) VALUES ($1, 'test', 'onesagent', $1, $2)", binding, id); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, e := db.Pool.Exec(ctx, "DELETE FROM cheapbuddy_integration.partner_bindings WHERE id=$1", binding); e != nil {
			t.Error(e)
		}
	}()
	if got := s.membershipMediaStatus(ctx, identity, "test"); got != 403 || seen.Load() != 1 {
		t.Fatalf("partner: %d", got)
	}
}

func TestSubscriptionImageUsesNativeBillingAndCatalog(t *testing.T) {
	var images atomic.Int64
	var exhausted atomic.Bool
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/identity":
			_, _ = io.WriteString(w, `{"user_id":1,"api_key_id":51}`)
		case "/api/internal/cheapbuddy/media-model-permissions":
			if exhausted.Load() {
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			_, _ = io.WriteString(w, `{"models":["gpt-image-2.6"]}`)
		case "/v1/models", "/v1/models/gpt-image-2.6":
			_, _ = io.WriteString(w, `{"data":[{"id":"gpt-image-2.6"},{"id":"gpt-6-sol"}]}`)
		case "/v1/images/generations":
			if r.Header.Get("Authorization") != "Bearer plan-key" {
				t.Error("native billing requires the original subscription key")
			}
			images.Add(1)
			_, _ = io.WriteString(w, `{"data":[{"b64_json":"dGVzdA=="}]}`)
		default:
			t.Errorf("unexpected native request %s", r.URL.Path)
			w.WriteHeader(http.StatusBadGateway)
		}
	}))
	defer native.Close()
	wallet := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("subscription request attempted wallet routing %s", r.URL.Path)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer wallet.Close()
	adapter := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusAccepted)
	}))
	defer adapter.Close()
	cfg := mediaPermissionsConfig(native.URL, wallet.URL)
	cfg.MembershipInternalURL, cfg.MembershipMediaToken = adapter.URL, "media-check"
	cfg.MediaPaths["/v1/images/edits"] = struct{}{}
	router := mediaPermissionsCachedServer(t, cfg).Router()
	for _, tc := range []struct {
		method, path, body, contains string
		status                       int
	}{
		{"GET", "/v1/models", "", "gpt-image-2.6", http.StatusOK},
		{"GET", "/v1/models/gpt-image-2.6", "", `"type":"image"`, http.StatusOK},
		{"POST", "/v1/images/generations", `{"model":"gpt-image-2.6","prompt":"test"}`, "b64_json", http.StatusOK},
		{"POST", "/v1/images/edits", `{"model":"gpt-image-2.6","prompt":"test"}`, "permission_error", http.StatusForbidden},
		{"GET", "/v1/pricing?model=gpt-image-2.6", "", "model_not_found", http.StatusNotFound},
	} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		r.Header.Set("Authorization", "Bearer plan-key")
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.contains) {
			t.Errorf("%s: want %d %q, got %d %s", tc.path, tc.status, tc.contains, w.Code, w.Body)
		}
	}
	exhausted.Store(true)
	r := httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"gpt-image-2.6","prompt":"test"}`))
	r.Header.Set("Authorization", "Bearer plan-key")
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	if w.Code != http.StatusTooManyRequests {
		t.Errorf("exhausted subscription: got %d, want 429", w.Code)
	}
	if images.Load() != 1 {
		t.Errorf("expected one native generation, got %d", images.Load())
	}
}

// Exercise the actual membership verdict, with only native HTTP and Redis
// stubbed. All keys belong to the same customer and share one shadow mapping.
func TestPartnerMediaUsesSelectedKeyGroup(t *testing.T) {
	keys := map[string]int64{"free": 51, "standard": 52, "pro": 53, "wallet": 6, "personal-quota": 7, "personal-paid": 8}
	var holds atomic.Int64
	native := partnerMediaOrigin(t, keys, &holds)
	adapter := partnerMediaAdapter(t, native.URL)
	for _, tc := range []struct{ guarded, enforce bool }{{true, true}, {true, false}, {false, false}} {
		cfg := mediaPermissionsConfig(native.URL, native.URL)
		cfg.MediaPaths["/v1/images/edits"] = struct{}{}
		cfg.EnforceMediaModelPermissions = tc.enforce
		if tc.guarded {
			cfg.MembershipInternalURL, cfg.MembershipMediaToken = adapter.URL, "media-check"
		}
		router := mediaPermissionsCachedServer(t, cfg).Router()
		for _, name := range []string{"wallet", "free", "standard", "pro", "personal-quota", "personal-paid"} {
			plan := name == "free" || name == "standard" || name == "pro"
			if plan && !tc.guarded {
				continue // Partner subscriptions require the membership adapter.
			}
			checkMediaCatalog(t, router, name, plan)
			for _, path := range []string{"/v1/images/generations", "/v1/images/edits", "/v1/videos", "/v1/chat/completions", "/v1/responses"} {
				r := httptest.NewRequest("POST", path, strings.NewReader(membershipSubmissionBody))
				r.Header.Set("Authorization", "Bearer "+name)
				r.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				holds.Store(0)
				router.ServeHTTP(w, r)
				wantStatus, wantKey := http.StatusPaymentRequired, keys[name]
				if plan {
					wantStatus, wantKey = http.StatusForbidden, 0
				}
				if w.Code != wantStatus || holds.Load() != wantKey {
					t.Errorf("%+v %s %s: status=%d hold key=%d", tc, name, path, w.Code, holds.Load())
				}
			}
		}
	}
}

func partnerMediaOrigin(t *testing.T, keys map[string]int64, holds *atomic.Int64) *httptest.Server {
	t.Helper()
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/identity":
			var in struct {
				Key string `json:"api_key"`
			}
			if json.NewDecoder(r.Body).Decode(&in) != nil || keys[in.Key] == 0 {
				t.Error("expected selected key at native identity lookup")
			}
			writeJSON(w, http.StatusOK, map[string]int64{"user_id": 1, "api_key_id": keys[in.Key]})
		case "/api/v1/admin/users/1/api-keys":
			if r.Header.Get("X-Api-Key") != "media-reader" {
				t.Error("expected private membership authorization")
			}
			_, _ = io.WriteString(w, `{"code":0,"data":{"page":1,"pages":1,"items":[
				{"id":6,"user_id":1,"group_id":4},{"id":7,"user_id":1,"group_id":4,"quota":5},
				{"id":8,"user_id":1,"group_id":22},{"id":51,"user_id":1,"group_id":31},
				{"id":52,"user_id":1,"group_id":32},{"id":53,"user_id":1,"group_id":33}]}}`)
		case "/api/internal/cheapbuddy/media-model-permissions":
			_, _ = io.WriteString(w, `{"models":["gemini-nano-banana-3"]}`)
		case "/api/internal/cheapbuddy/billing/reserve":
			var hold struct {
				KeyID int64 `json:"api_key_id"`
			}
			if json.NewDecoder(r.Body).Decode(&hold) != nil || hold.KeyID <= 0 {
				t.Error("missing wallet identity")
			}
			if !holds.CompareAndSwap(0, hold.KeyID) {
				t.Error("duplicate wallet hold")
			}
			w.WriteHeader(http.StatusPaymentRequired)
		case "/v1/models":
			if r.Header.Get("Authorization") == "Bearer shadow-token" {
				_, _ = io.WriteString(w, `{"data":[{"id":"gemini-nano-banana-3","type":"image"}]}`)
				return
			}
			_, _ = io.WriteString(w, `{"data":[{"id":"native-text"},{"id":"gemini-nano-banana-3","type":"image"}]}`)
		default:
			t.Errorf("unexpected native request to %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(native.Close)
	return native
}

func partnerMediaAdapter(t *testing.T, origin string) *httptest.Server {
	t.Helper()
	h, err := membership.New(membership.Config{
		Sub2APIURL: origin, MediaToken: "media-check", MediaAdminKey: "media-reader",
		StandardGroupID: 8, ProGroupID: 9, Environment: "test", AdminKey: "partner-admin",
		Pool: &pgxpool.Pool{}, // The private key verdict needs no binding database.
		Partners: []membership.Partner{{
			Name: "fixture", Token: strings.Repeat("t", 32), Allowed: []string{"fixture-user"},
			Groups: map[string]int64{"free": 31, "standard": 32, "pro": 33},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	adapter := httptest.NewServer(h)
	t.Cleanup(adapter.Close)
	return adapter
}

func checkMediaCatalog(t *testing.T, router http.Handler, key string, plan bool) {
	t.Helper()
	r := httptest.NewRequest("GET", "/v1/models", nil)
	r.Header.Set("Authorization", "Bearer "+key)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	body := w.Body.String()
	if w.Code != http.StatusOK || !strings.Contains(body, "native-text") || strings.Contains(body, nanoBanana3Model) == plan {
		t.Errorf("%s catalog status=%d body=%s", key, w.Code, body)
	}
	if plan {
		detail := httptest.NewRequest("GET", "/v1/models/"+nanoBanana3Model, nil)
		detail.Header.Set("Authorization", "Bearer "+key)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, detail)
		if w.Code != http.StatusForbidden {
			t.Errorf("%s media detail status=%d", key, w.Code)
		}
	}
}

func TestUnavailableMembershipKeepsNativeTextCatalog(t *testing.T) {
	native := partnerMediaOrigin(t, map[string]int64{"wallet": 6}, &atomic.Int64{})
	adapter := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer adapter.Close()
	router := mediaPermissionsCachedServer(t, membershipMediaTestConfig(native.URL, adapter.URL)).Router()
	for _, tc := range []struct {
		path string
		want int
	}{
		{"/v1/models", http.StatusOK},
		{"/v1/models/" + nanoBanana3Model, http.StatusBadGateway},
	} {
		r := httptest.NewRequest("GET", tc.path, nil)
		r.Header.Set("Authorization", "Bearer wallet")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != tc.want || strings.Contains(w.Body.String(), nanoBanana3Model) || (tc.want == http.StatusOK && !strings.Contains(w.Body.String(), "native-text")) {
			t.Errorf("catalog status=%d body=%s", w.Code, w.Body.String())
		}
	}
}
