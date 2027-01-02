package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestRetiredCredentialsCannotReachNativeRoutes(t *testing.T) {
	const retired = "sk-oa-free-v1-retired"
	native := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("retired credential reached the native service")
	}))
	defer native.Close()
	cfg := claudeTextTestConfig(native.URL)
	cfg.MediaEnabled = true
	cfg.MediaPaths = testConfig().MediaPaths
	router := New(cfg, nil, nil, nil).Router()
	for _, tc := range []struct{ method, path, header, value string }{
		{"POST", "/v1/responses", "Authorization", "Bearer " + retired},
		{"POST", "/messages", "X-Api-Key", retired},
		{"GET", "/v1/models?client_version=1", "Authorization", "Bearer " + retired},
		{"GET", "/v1/usage/dashboard/media", "Authorization", "Bearer " + retired},
		{"POST", "/v1/images/generations", "Authorization", "Bearer " + retired},
		{"POST", "/v1/videos", "Authorization", "Bearer " + retired},
		{"POST", "/v1/chat/completions", "Authorization", "Bearer ordinary, Bearer " + retired},
		{"GET", "/v1/models", "X-Goog-Api-Key", retired},
		{"GET", "/models", "Api-Key", retired},
		{"GET", "/v1/models?key=ordinary&%6bey=%73" + retired[1:], "", ""},
	} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{"model":"gpt-6-astra"}`))
		r.Header.Set("X-Request-ID", retired)
		if (tc.header != "Authorization" && tc.header != "X-Api-Key") || tc.path == "/v1/chat/completions" {
			r.Header.Set("Authorization", "Bearer ordinary")
		}
		if tc.header != "" {
			r.Header.Add(tc.header, tc.value)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != http.StatusForbidden || strings.Contains(w.Body.String()+w.Header().Get("X-Request-ID"), retired) {
			t.Errorf("%s %s: expected safe refusal, got %d", tc.method, r.URL.Path, w.Code)
		}
	}
}

func TestSelectedNativeKeyControlsCatalogAndText(t *testing.T) {
	const plan, wallet = "native-plan", "ordinary-sk-oa-free-v1-tail"
	var calls atomic.Int32
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		model, ok := map[string]string{"Bearer " + plan: "plan-text", "Bearer " + wallet: "wallet-text"}[r.Header.Get("Authorization")]
		if !ok || r.Header.Get("X-Api-Key") != "" {
			t.Error("expected the selected key as the sole native credential")
		}
		switch r.URL.Path {
		case "/v1/models":
			writeJSON(w, http.StatusOK, map[string]any{"data": []map[string]string{{"id": model}}})
		case "/v1/messages", "/v1/chat/completions", "/v1/responses":
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "data: "+model+"\n\n")
		default:
			t.Errorf("unexpected request to %s", r.URL.Path)
		}
	}))
	defer native.Close()
	router := New(claudeTextTestConfig(native.URL), nil, nil, nil).Router()
	for _, tc := range []struct{ key, model string }{{plan, "plan-text"}, {wallet, "wallet-text"}, {plan, "plan-text"}} {
		for _, path := range []string{"/v1/models", "/v1/responses", "/v1/chat/completions", "/v1/messages"} {
			r := httptest.NewRequest("POST", path, strings.NewReader(`{"model":"`+tc.model+`","stream":true}`))
			if path == "/v1/models" {
				r = httptest.NewRequest("GET", path, nil)
			}
			if path == "/v1/messages" {
				r.Header.Set("X-Api-Key", tc.key)
			} else {
				r.Header.Set("Authorization", "Bearer "+tc.key)
			}
			w := httptest.NewRecorder()
			before := calls.Load()
			router.ServeHTTP(w, r)
			if w.Code != http.StatusOK || calls.Load() != before+1 {
				t.Fatalf("%s: status=%d, calls=%d", path, w.Code, calls.Load()-before)
			}
			if path == "/v1/models" {
				var catalog struct{ Data []struct{ ID string } }
				if json.Unmarshal(w.Body.Bytes(), &catalog) != nil || len(catalog.Data) != 1 || catalog.Data[0].ID != tc.model {
					t.Fatalf("mixed catalogs: %s", w.Body.String())
				}
			} else if w.Body.String() != "data: "+tc.model+"\n\n" {
				t.Fatalf("%s: wrong stream %q", path, w.Body.String())
			}
		}
	}
}

func TestRejectedNativeKeyNeverFallsBack(t *testing.T) {
	for _, tc := range []struct {
		key, code string
		status    int
	}{
		{"plan", "SUBSCRIPTION_EXPIRED", http.StatusForbidden},
		{"plan", "MONTHLY_LIMIT_EXCEEDED", http.StatusTooManyRequests},
		{"wallet", "INSUFFICIENT_BALANCE", http.StatusPaymentRequired},
	} {
		t.Run(tc.code, func(t *testing.T) {
			var calls atomic.Int32
			native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if r.Header.Get("Authorization") != "Bearer "+tc.key || r.URL.Path != "/v1/responses" {
					t.Error("wrong native route or key")
				}
				writeJSON(w, tc.status, map[string]any{"error": map[string]string{"code": tc.code}})
			}))
			defer native.Close()
			r := httptest.NewRequest("POST", "/v1/responses", strings.NewReader(`{"model":"gpt-6-astra"}`))
			r.Header.Set("Authorization", "Bearer "+tc.key)
			w := httptest.NewRecorder()
			New(claudeTextTestConfig(native.URL), nil, nil, nil).Router().ServeHTTP(w, r)
			if w.Code != tc.status || calls.Load() != 1 || !strings.Contains(w.Body.String(), tc.code) {
				t.Fatalf("status=%d calls=%d body=%s", w.Code, calls.Load(), w.Body.String())
			}
		})
	}
}
