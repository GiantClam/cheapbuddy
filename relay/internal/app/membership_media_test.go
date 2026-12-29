package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/config"
	"github.com/redis/go-redis/v9"
)

const membershipSubmissionBody = `{"model":"gemini-nano-banana-3","prompt":"test","user_id":900,"api_key_id":901}`

func TestMembershipMediaDeniesEverySubmissionBeforeMappingAndBilling(t *testing.T) {
	mediaPaths := []string{
		"/v1/images/generations", "/v1/images/edits", "/v1/images/variations", "/v1/images/tasks",
		"/v1/videos", "/v1/video/generations", "/v1/audio/speech", "/v1/audio/transcriptions",
		"/v1/audio/translations", "/suno/submit/music", "/suno/submit/lyrics", "/suno/fetch",
	}
	for _, mode := range []string{"paid", "free"} {
		t.Run(mode, func(t *testing.T) {
			var identities, decisions atomic.Int32
			s := membershipSubmissionServer(t, func(w http.ResponseWriter, r *http.Request) {
				assertMembershipIdentityRequest(t, r)
				identities.Add(1)
				_, _ = io.WriteString(w, `{"user_id":40,"api_key_id":46}`)
			}, func(w http.ResponseWriter, r *http.Request) {
				assertMembershipAdapterRequest(t, r)
				decisions.Add(1)
				w.WriteHeader(http.StatusForbidden)
			})
			s.Config.MediaBillingModeByModel = map[string]string{nanoBanana3Model: mode}
			for _, endpoint := range mediaPaths {
				s.Config.MediaPaths[endpoint] = struct{}{}
			}
			for i, endpoint := range append(mediaPaths, "/v1/chat/completions", "/v1/responses") {
				// The default Anthropic markers must not turn Chat Completions opaque.
				result := serveMembershipSubmission(s, endpoint)
				if result.Code != http.StatusForbidden || identities.Load() != int32(i+1) || decisions.Load() != int32(i+1) {
					t.Fatalf("%s: status=%d, identities=%d, decisions=%d, body=%s", endpoint, result.Code, identities.Load(), decisions.Load(), result.Body.String())
				}
			}
		})
	}
}

func TestMembershipMediaAdapterFailuresAreClosed(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
	}{
		{"unexpected success", http.StatusOK}, {"redirect", http.StatusTemporaryRedirect},
		{"unauthorized adapter credential", http.StatusUnauthorized}, {"missing endpoint", http.StatusNotFound},
		{"adapter unavailable", http.StatusServiceUnavailable}, {"timeout", 0}, {"connection refused", -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var decisions atomic.Int32
			s := membershipSubmissionServer(t, func(w http.ResponseWriter, r *http.Request) {
				assertMembershipIdentityRequest(t, r)
				_, _ = io.WriteString(w, `{"user_id":40,"api_key_id":46}`)
			}, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/allow" {
					t.Error("authorization followed a redirect")
					w.WriteHeader(http.StatusNoContent)
					return
				}
				decisions.Add(1)
				assertMembershipAdapterRequest(t, r)
				if tc.status == 0 {
					<-r.Context().Done()
					return
				}
				w.Header().Set("Location", "/allow")
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, "adapter-private-detail")
			})
			wantDecisions := int32(1)
			switch tc.status {
			case 0:
				s.Config.Sub2APITimeout = 200 * time.Millisecond
			case -1:
				closed := httptest.NewServer(http.NotFoundHandler())
				closed.Close()
				s.Config.MembershipInternalURL = closed.URL
				wantDecisions = 0
			}
			result := serveMembershipSubmission(s, "/v1/chat/completions")
			if result.Code != http.StatusBadGateway || decisions.Load() != wantDecisions || strings.Contains(result.Body.String(), "adapter-private-detail") {
				t.Fatalf("status=%d adapter decisions=%d body=%s", result.Code, decisions.Load(), result.Body.String())
			}
		})
	}
}

func TestMembershipMediaRequiresFreshCompleteIdentity(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
		body string
		want int
	}{
		{"revoked key despite legacy allow and cache", http.StatusUnauthorized, "", http.StatusUnauthorized},
		{"identity unavailable", http.StatusServiceUnavailable, "", http.StatusBadGateway},
		{"incomplete identity", http.StatusOK, `{"user_id":40}`, http.StatusBadGateway},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var identities, legacyChecks atomic.Int32
			s := membershipSubmissionServer(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/internal/cheapbuddy/media-model-permissions" {
					legacyChecks.Add(1)
					_, _ = io.WriteString(w, `{"models":["gemini-nano-banana-3"]}`)
					return
				}
				assertMembershipIdentityRequest(t, r)
				identities.Add(1)
				w.WriteHeader(tc.code)
				_, _ = io.WriteString(w, tc.body)
			}, func(w http.ResponseWriter, r *http.Request) {
				t.Error("unverified identity was forwarded to membership adapter")
				w.WriteHeader(http.StatusNoContent)
			})
			s.Config.EnforceMediaModelPermissions = true
			result := serveMembershipSubmission(s, "/v1/images/generations")
			if result.Code != tc.want || legacyChecks.Load() != 1 || identities.Load() != 1 {
				t.Fatalf("status=%d want=%d legacy=%d identities=%d body=%s", result.Code, tc.want, legacyChecks.Load(), identities.Load(), result.Body.String())
			}
		})
	}
}

func membershipSubmissionServer(t *testing.T, identity, adapter http.HandlerFunc) *Server {
	t.Helper()
	sub2api := httptest.NewServer(identity)
	t.Cleanup(sub2api.Close)
	membership := httptest.NewServer(adapter)
	t.Cleanup(membership.Close)
	client := redis.NewClient(&redis.Options{})
	client.AddHook(previousKeyCache{})
	t.Cleanup(func() { _ = client.Close() })
	cfg := membershipMediaTestConfig(sub2api.URL, membership.URL)
	// No durable store: getting as far as shadow mapping or task creation fails.
	return New(cfg, nil, &cache.Cache{Client: client}, nil)
}

func membershipMediaTestConfig(sub2apiURL, membershipURL string) config.Config {
	cfg := mediaPermissionsConfig(sub2apiURL, "http://127.0.0.1:1")
	cfg.EnforceMediaModelPermissions = false
	cfg.RelayServiceToken = "identity-service-token"
	cfg.MembershipInternalURL = membershipURL
	cfg.MembershipMediaToken = "membership-media-token"
	return cfg
}

func serveMembershipSubmission(s *Server, endpoint string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, endpoint, strings.NewReader(membershipSubmissionBody))
	request.Header.Set("Authorization", "Bearer customer-key")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Anthropic-Version", "2023-06-01")
	request.Header.Set("X-Request-ID", "membership-test")
	response := httptest.NewRecorder()
	s.Router().ServeHTTP(response, request)
	return response
}

func assertMembershipIdentityRequest(t *testing.T, r *http.Request) {
	t.Helper()
	if r.Method != http.MethodPost || r.URL.Path != "/api/internal/cheapbuddy/identity" || r.Header.Get("Authorization") != "Bearer identity-service-token" {
		t.Errorf("unexpected identity endpoint or credential: %s %s", r.Method, r.URL.Path)
	}
	var payload map[string]string
	if json.NewDecoder(r.Body).Decode(&payload) != nil || len(payload) != 1 || payload["api_key"] != "customer-key" {
		t.Error("private identity lookup omitted the customer key")
	}
}

func assertMembershipAdapterRequest(t *testing.T, r *http.Request) {
	t.Helper()
	if r.Method != http.MethodPost || r.URL.Path != "/internal/membership/media-authorization" || r.Header.Get("Authorization") != "Bearer membership-media-token" || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Request-ID") != "membership-test" {
		t.Errorf("unexpected membership endpoint, credential, or request metadata: %s %s", r.Method, r.URL.Path)
	}
	var payload map[string]int64
	if json.NewDecoder(r.Body).Decode(&payload) != nil || len(payload) != 2 || payload["user_id"] != 40 || payload["api_key_id"] != 46 {
		t.Errorf("adapter did not receive only the verified identity: %v", payload)
	}
}
