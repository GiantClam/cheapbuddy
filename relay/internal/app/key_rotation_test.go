package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/upstream"
	"github.com/redis/go-redis/v9"
)

// Simulate a user whose old identity entry still has time left in Redis.
type previousKeyCache struct{}

func (previousKeyCache) DialHook(next redis.DialHook) redis.DialHook { return next }
func (previousKeyCache) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}
func (previousKeyCache) ProcessHook(redis.ProcessHook) redis.ProcessHook {
	return func(_ context.Context, cmd redis.Cmder) error {
		if get, ok := cmd.(*redis.StringCmd); ok {
			get.SetVal(`{"user_id":1,"api_key_id":6}`)
		}
		return nil
	}
}

func TestMediaUploadRejectsRotatedKeyDespiteCachedIdentity(t *testing.T) {
	account := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Key string `json:"api_key"`
		}
		if r.URL.Path != "/api/internal/cheapbuddy/identity" || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("unexpected identity request")
		}
		if body.Key != "new-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int{"user_id": 1, "api_key_id": 6})
	}))
	defer account.Close()
	client := redis.NewClient(&redis.Options{})
	client.AddHook(previousKeyCache{})
	t.Cleanup(func() { _ = client.Close() })
	cfg := testConfig()
	cfg.Sub2APIURL, cfg.Sub2APITimeout = account.URL, time.Second
	s := &Server{Config: cfg, Cache: &cache.Cache{Client: client}, Upstream: upstream.New(time.Second)}
	for _, tc := range []struct {
		key    string
		status int
	}{
		{"old-key", http.StatusUnauthorized},
		{"new-key", http.StatusUnsupportedMediaType}, // Only authenticated uploads reach MIME validation.
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodPost, "/v1/media", strings.NewReader("upload"))
		s.handleMediaUpload(w, r, tc.key, "rotation-check")
		if w.Code != tc.status {
			t.Fatalf("upload status = %d, want %d", w.Code, tc.status)
		}
	}
}
