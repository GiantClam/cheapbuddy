package app

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestTextTimingsPromoteSlowRequestsAtInfoLevel(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()
	cfg := testConfig()
	cfg.Sub2APIURL = upstream.URL
	var logs bytes.Buffer
	s := New(cfg, nil, nil, slog.New(slog.NewJSONHandler(&logs, nil)))
	defer s.Transport.(*http.Transport).CloseIdleConnections()
	for _, tc := range []struct {
		id            string
		prepare, rate time.Duration
		logged        bool
	}{
		{"unsampled", 0, 0, false},
		{"ordinary", 0, 0, true}, // Digest starts with 0x03, inside the sample.
		{"unsampled", 4800 * time.Millisecond, 200 * time.Millisecond, true},
	} {
		logs.Reset()
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		s.proxyText(w, r, "fixture", tc.id, tc.prepare, tc.rate)
		if w.Code != http.StatusNoContent || strings.Contains(logs.String(), "relay_text_timing") != tc.logged {
			t.Fatalf("unexpected sampling for %s with preparation %s and rate %s, status %d", tc.id, tc.prepare, tc.rate, w.Code)
		}
	}
}

func TestTextTimingsKeepCredentialsAndContentPrivate(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		if r.Header.Get("X-Request-ID") != "client-sentinel" {
			t.Error("correlation ID changed on wire")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("X-Request-ID", "upstream-sentinel")
		io.WriteString(w, "data: reply-sentinel")
	}))
	defer upstream.Close()
	cfg := testConfig()
	cfg.MaxBodyBytes = 4096
	cfg.Sub2APIURL = upstream.URL
	cfg.TextPaths["/v1/messages"] = struct{}{}
	var logs bytes.Buffer
	s := New(cfg, nil, nil, slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	defer s.Transport.(*http.Transport).CloseIdleConnections()
	handler := s.Router()
	for i, path := range []string{"/v1/responses", "/v1/chat/completions", "/v1/messages"} {
		logs.Reset()
		req := httptest.NewRequest(http.MethodPost, path+"?meta=query-sentinel", strings.NewReader(`{"model":"example","input":"prompt-sentinel"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer credential-sentinel")
		req.Header.Set("X-Request-ID", "client-sentinel")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != 200 || w.Body.String() != "data: reply-sentinel" {
			t.Fatalf("%s changed response, status %d", path, w.Code)
		}
		if strings.Contains(logs.String(), "sentinel") {
			t.Fatal("private value in timing logs")
		}
		var event map[string]any
		if err := json.Unmarshal(logs.Bytes(), &event); err != nil {
			t.Fatalf("missing timing record %v", err)
		}
		if event["msg"] != "relay_text_timing" || event["connection_reused"] != (i > 0) || event["trace_hash"] == nil {
			t.Fatalf("unexpected trace %v", event)
		}
		for _, key := range []string{"prepare_ms", "rate_ms", "connection_ready_ms", "request_sent_ms", "first_byte_ms", "proxy_ms"} {
			if v, ok := event[key].(float64); !ok || v < 0 {
				t.Fatalf("%s missing %s, trace=%v", path, key, event)
			}
		}
	}
}
