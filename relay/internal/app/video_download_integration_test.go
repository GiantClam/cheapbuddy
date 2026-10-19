package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
)

func TestVideoDownloadURLWithRealOwnerStore(t *testing.T) {
	dsn := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("isolated PostgreSQL not configured")
	}
	ctx := context.Background()
	durable, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer durable.Close()
	if err := durable.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	stamp := time.Now().UnixNano()
	userID := stamp%1_000_000_000 + 1000
	taskID := fmt.Sprintf("task_download_%d", stamp)
	secret := "0123456789abcdef0123456789abcdef"
	cipher, err := cryptobox.Encrypt("native-test-token", secret)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := durable.SaveMapping(ctx, store.Mapping{CheapBuddyUserID: userID, Sub2APIAPIKeyID: 46, NewAPIUserID: 4, NewAPITokenCiphertext: cipher}); err != nil {
		t.Fatal(err)
	}
	if _, err := durable.CreateMediaRequest(ctx, store.MediaRequest{RequestID: taskID, CheapBuddyUserID: userID, APIKeyID: 46, Model: "MiniMax-H3", ReservationID: taskID}); err != nil {
		t.Fatal(err)
	}
	if err := durable.AttachNativeTask(ctx, taskID, taskID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE request_id=$1`, taskID)
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.user_mappings WHERE cheapbuddy_user_id=$1`, userID)
	})
	content := "0000ftypverified-video-content"
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/internal/cheapbuddy/identity" {
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			owner := userID
			if body["api_key"] == "other-user" {
				owner++
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"user_id": owner, "api_key_id": 46})
			return
		}
		if r.URL.Path != "/v1/videos/"+taskID+"/content" {
			t.Errorf("unexpected upstream path %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		if r.Header.Get("Authorization") != "Bearer native-test-token" || r.URL.Query().Get("download_token") != "" {
			t.Error("capability leaked or native owner token missing")
		}
		w.Header().Set("Content-Type", "video/mp4")
		if r.Header.Get("Range") == "bytes=0-3" {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-3/%d", len(content)))
			w.WriteHeader(206)
			_, _ = io.WriteString(w, content[:4])
			return
		}
		if r.Method != "HEAD" {
			_, _ = io.WriteString(w, content)
		}
	}))
	defer native.Close()
	cached, err := cache.Open("redis://127.0.0.1:1")
	if err != nil {
		t.Fatal(err)
	}
	defer cached.Close()
	s := New(config.Config{MediaEnabled: true, Sub2APIURL: native.URL, NewAPIURL: native.URL, TokenEncryptionKey: secret, Sub2APITimeout: time.Second, NewAPITimeout: time.Second}, durable, cached, slog.New(slog.NewTextHandler(io.Discard, nil)))
	now := time.Now()
	s.clock = func() time.Time { return now }
	server := httptest.NewServer(s.Router())
	defer server.Close()
	s.Config.PublicURL = server.URL
	var signed string
	for _, tc := range []struct {
		key  string
		want int
	}{{"owner", 200}, {"other-user", 404}, {"", 401}} {
		req, _ := http.NewRequest("GET", server.URL+"/v1/videos/"+taskID+"/download-url", nil)
		if tc.key != "" {
			req.Header.Set("Authorization", "Bearer "+tc.key)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != tc.want {
			t.Errorf("key=%q status=%d want=%d", tc.key, res.StatusCode, tc.want)
		}
		if tc.want == 200 {
			var body map[string]any
			_ = json.NewDecoder(res.Body).Decode(&body)
			signed, _ = body["url"].(string)
			if !strings.Contains(res.Header.Get("Cache-Control"), "no-store") {
				t.Error("download capability cacheable")
			}
		}
		_ = res.Body.Close()
	}
	if signed == "" {
		t.Fatal("no signed URL")
	}
	for _, method := range []string{"GET", "HEAD"} {
		req, _ := http.NewRequest(method, signed, nil)
		req.Header.Set("Range", "bytes=0-3")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		_ = res.Body.Close()
		if res.StatusCode != 206 || (method == "GET" && string(body) != content[:4]) {
			t.Fatalf("capability %s failed: status=%d", method, res.StatusCode)
		}
	}
	u, _ := url.Parse(signed)
	q := u.Query()
	q.Set("download_token", q.Get("download_token")+"tampered")
	u.RawQuery = q.Encode()
	for _, badURL := range []string{u.String(), strings.Replace(signed, taskID, taskID+"-other", 1)} {
		res, err := http.Get(badURL)
		if err != nil {
			t.Fatal(err)
		}
		_ = res.Body.Close()
		if res.StatusCode != 404 {
			t.Error("invalid or other-task capability accepted")
		}
	}
	now = now.Add(31 * time.Minute)
	res, err := http.Get(signed)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != 404 {
		t.Error("expired capability accepted")
	}
}
