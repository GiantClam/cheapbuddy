package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
)

type h3ResponsesFixture struct {
	server        *Server
	id            string
	userID        int64
	posts         atomic.Int32
	polls         atomic.Int32
	reserves      atomic.Int32
	rejectReserve bool
}

func newH3ResponsesFixture(t *testing.T, native http.HandlerFunc) *h3ResponsesFixture {
	t.Helper()
	dsn := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("isolated PostgreSQL not configured")
	}
	ctx := context.Background()
	durable, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(durable.Close)
	if err := durable.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	stamp := time.Now().UnixNano()
	f := &h3ResponsesFixture{id: fmt.Sprintf("h3-sync-%d", stamp), userID: stamp%1_000_000_000 + 1000}
	const secret = "0123456789abcdef0123456789abcdef"
	cipher, err := cryptobox.Encrypt("h3-owner-shadow-token", secret)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := durable.SaveMapping(ctx, store.Mapping{CheapBuddyUserID: f.userID, Sub2APIAPIKeyID: f.userID, NewAPIUserID: f.userID, NewAPITokenCiphertext: cipher}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE cheapbuddy_user_id=$1`, f.userID)
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.user_mappings WHERE cheapbuddy_user_id=$1`, f.userID)
	})
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/identity":
			var input map[string]string
			_ = json.NewDecoder(r.Body).Decode(&input)
			owner := f.userID
			if input["api_key"] == "other-owner" {
				owner++
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"user_id": owner, "api_key_id": owner})
			return
		case "/api/internal/cheapbuddy/billing/reserve":
			f.reserves.Add(1)
			if f.rejectReserve {
				w.WriteHeader(http.StatusPaymentRequired)
				_, _ = io.WriteString(w, `{"error":"insufficient balance"}`)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_hold:" + r.Header.Get("X-Request-ID")})
			return
		}
		if r.Header.Get("Authorization") != "Bearer h3-owner-shadow-token" {
			t.Error("native request must use the owner's shadow token")
		}
		if r.Method == http.MethodPost {
			f.posts.Add(1)
		} else if r.Method == http.MethodGet {
			f.polls.Add(1)
			if r.URL.Path != "/v1/responses/resp_owned" {
				t.Errorf("unexpected retrieval path %s", r.URL.Path)
			}
			state, found, err := durable.FindMediaRequest(ctx, f.id)
			if err != nil || !found || state.NativeTaskID != "resp_owned" || state.NewAPIRequestID != "native-submit" || state.ProviderTaskID != "provider-owned" {
				t.Errorf("submit correlation not durable before retrieval: %+v found=%v err=%v", state, found, err)
			}
		}
		native(w, r)
	}))
	t.Cleanup(up.Close)
	cached, err := cache.Open("redis://127.0.0.1:1")
	if err != nil {
		t.Fatal(err)
	}
	// A closed cache exercises the existing database fallback without Redis.
	_ = cached.Close()
	cfg := testConfig()
	cfg.NewAPIURL, cfg.Sub2APIURL = up.URL, up.URL
	cfg.NewAPITimeout, cfg.Sub2APITimeout = time.Second, time.Second
	cfg.MaxBodyBytes, cfg.TokenEncryptionKey = 2<<20, secret
	cfg.ReservationQuotaByModel = map[string]int64{"MiniMax-H3": 1}
	cfg.QuotaPerUSD = 500000
	cfg.MediaMultiplierByModel = map[string]float64{"MiniMax-H3": 0.2566666666}
	f.server = New(cfg, durable, cached, slog.New(slog.NewTextHandler(io.Discard, nil)))
	return f
}

func (f *h3ResponsesFixture) request(t *testing.T, method, path, body, key, owner string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer "+owner)
	r.Header.Set("X-Request-ID", f.id)
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	w := httptest.NewRecorder()
	f.server.Router().ServeHTTP(w, r)
	return w
}

func TestH3ResponsesSyncImmediateCompletion(t *testing.T) {
	const completed = `{"id":"resp_owned","object":"response","status":"completed","output":[{"type":"video","url":"https://example.test/video.mp4"}],"metadata":{"provider_task_id":"provider-owned"}}`
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			var payload map[string]any
			_ = json.NewDecoder(r.Body).Decode(&payload)
			if payload["background"] != true {
				// Model native sync taking longer than the public edge permits.
				w.WriteHeader(http.StatusGatewayTimeout)
				_, _ = io.WriteString(w, `{"error":"native synchronous observation exceeded edge timeout"}`)
				return
			}
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
		}
		_, _ = io.WriteString(w, completed)
	})
	w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3","input":"a video"}`, f.id, "owner")
	if w.Code != http.StatusOK || w.Body.String() != completed {
		t.Fatalf("sync response HTTP %d: %s", w.Code, w.Body.String())
	}
	if f.posts.Load() != 1 || f.polls.Load() != 0 {
		t.Fatalf("submits=%d polls=%d", f.posts.Load(), f.polls.Load())
	}
	state, found, err := f.server.Store.FindMediaRequest(context.Background(), f.id)
	if err != nil || !found || state.NativeTaskID != "resp_owned" || state.NewAPIRequestID != "native-submit" || state.ProviderTaskID != "provider-owned" {
		t.Fatalf("completed correlation=%+v found=%v err=%v", state, found, err)
	}
}

const h3QueuedResponse = `{"id":"resp_owned","object":"response","status":"queued","metadata":{"provider_task_id":"provider-owned"}}`
const h3ProgressResponse = `{"id":"resp_owned","object":"response","status":"in_progress","metadata":{"provider_task_id":"provider-owned"},"progress":25}`

func TestH3ResponsesSyncRetrievalCompletion(t *testing.T) {
	const completed = `{"id":"resp_owned","object":"response","status":"completed","output":[{"url":"https://example.test/video.mp4"}]}`
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
			w.WriteHeader(http.StatusAccepted)
			_, _ = io.WriteString(w, h3QueuedResponse)
			return
		}
		w.Header().Set("X-Oneapi-Request-Id", "native-retrieval-not-billable")
		_, _ = io.WriteString(w, completed)
	})
	w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3","background":false}`, f.id, "owner")
	if w.Code != http.StatusOK || w.Body.String() != completed {
		t.Fatalf("completion HTTP %d: %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Content-Length") != fmt.Sprint(len(completed)) {
		t.Fatal("completion retained the pending response's body length")
	}
	if f.posts.Load() != 1 || f.polls.Load() != 1 || w.Header().Get("X-Oneapi-Request-Id") != "native-submit" {
		t.Fatalf("submits=%d polls=%d native ID=%s", f.posts.Load(), f.polls.Load(), w.Header().Get("X-Oneapi-Request-Id"))
	}
	state, _, err := f.server.Store.FindMediaRequest(context.Background(), f.id)
	if err != nil || state.NewAPIRequestID != "native-submit" || state.NativeTaskID != "resp_owned" {
		t.Fatalf("retrieval replaced submit correlation: %+v %v", state, err)
	}
}

func TestH3ResponsesSyncPendingBoundedAndOwnerPollable(t *testing.T) {
	blocked := make(chan struct{}, 1)
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
			_, _ = io.WriteString(w, h3QueuedResponse)
			return
		}
		if r.Header.Get("X-Public-Poll") == "true" {
			_, _ = io.WriteString(w, h3ProgressResponse)
			return
		}
		<-r.Context().Done()
		blocked <- struct{}{}
	})
	f.server.h3ResponsesSyncWait = 80 * time.Millisecond
	start := time.Now()
	w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3"}`, f.id, "owner")
	if elapsed := time.Since(start); elapsed > time.Second || elapsed < 50*time.Millisecond {
		t.Fatalf("bounded sync elapsed=%v", elapsed)
	}
	if w.Code != http.StatusOK || w.Body.String() != h3QueuedResponse || f.posts.Load() != 1 || f.polls.Load() != 1 {
		t.Fatalf("pending HTTP %d: %s submits=%d polls=%d", w.Code, w.Body.String(), f.posts.Load(), f.polls.Load())
	}
	select {
	case <-blocked:
	case <-time.After(time.Second):
		t.Fatal("retrieval remained active after observation deadline")
	}
	if !f.server.taskAuthorized(context.Background(), f.userID, "resp_owned") || f.server.taskAuthorized(context.Background(), f.userID+1, "resp_owned") {
		t.Fatal("pending response ownership was not durable")
	}
	request := httptest.NewRequest(http.MethodGet, "/v1/responses/resp_owned", nil)
	request.Header.Set("Authorization", "Bearer owner")
	request.Header.Set("X-Public-Poll", "true")
	polled := httptest.NewRecorder()
	f.server.Router().ServeHTTP(polled, request)
	if polled.Code != http.StatusOK || polled.Body.String() != h3ProgressResponse {
		t.Fatalf("owner cannot poll pending response: HTTP %d %s", polled.Code, polled.Body.String())
	}
	other := f.request(t, http.MethodGet, "/v1/responses/resp_owned", "", "", "other-owner")
	if other.Code != http.StatusNotFound || f.polls.Load() != 2 || f.posts.Load() != 1 {
		t.Fatalf("cross-owner poll HTTP %d submits=%d polls=%d", other.Code, f.posts.Load(), f.polls.Load())
	}
	state, _, _ := f.server.Store.FindMediaRequest(context.Background(), f.id)
	if state.BillingStatus != "submitted" || state.NewAPIRequestID != "native-submit" {
		t.Fatalf("observation timeout changed billing: %+v", state)
	}
}

func TestH3ResponsesSyncRetrievalErrorReturnsLastPending(t *testing.T) {
	for _, failure := range []string{"server_error", "invalid_json", "wrong_id", "redirect", "body_timeout"} {
		t.Run(failure, func(t *testing.T) {
			var gets atomic.Int32
			f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodPost {
					w.Header().Set("X-Oneapi-Request-Id", "native-submit")
					_, _ = io.WriteString(w, h3QueuedResponse)
					return
				}
				if gets.Add(1) == 1 {
					_, _ = io.WriteString(w, h3ProgressResponse)
					return
				}
				switch failure {
				case "server_error":
					w.WriteHeader(http.StatusBadGateway)
				case "invalid_json":
					_, _ = io.WriteString(w, `{`)
				case "wrong_id":
					_, _ = io.WriteString(w, `{"id":"resp_someone_else","status":"completed"}`)
				case "redirect":
					http.Redirect(w, r, "/unexpected-redirect", http.StatusFound)
				case "body_timeout":
					w.WriteHeader(http.StatusOK)
					w.(http.Flusher).Flush()
					<-r.Context().Done()
				}
			})
			f.server.h3ResponsesSyncWait = 100 * time.Millisecond
			f.server.h3ResponsesSyncPoll = time.Millisecond
			w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3"}`, f.id, "owner")
			if w.Code != http.StatusOK || w.Body.String() != h3ProgressResponse || f.posts.Load() != 1 || f.polls.Load() != 2 {
				t.Fatalf("last pending HTTP %d: %s submits=%d polls=%d", w.Code, w.Body.String(), f.posts.Load(), f.polls.Load())
			}
		})
	}
}

func TestH3ResponsesSyncIdempotencyKeepsPublicHash(t *testing.T) {
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			var payload map[string]any
			_ = json.NewDecoder(r.Body).Decode(&payload)
			if payload["background"] != true || r.Header.Get("Idempotency-Key") == "" {
				t.Error("one background submit must retain the public idempotency key")
			}
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
			_, _ = io.WriteString(w, h3QueuedResponse)
			return
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	body := `{"model":"MiniMax-H3","stream":false,"input":"original bytes"}`
	w := f.request(t, http.MethodPost, "/v1/responses", body, f.id, "owner")
	if w.Code != http.StatusOK {
		t.Fatalf("submit HTTP %d: %s", w.Code, w.Body.String())
	}
	w = f.request(t, http.MethodPost, "/v1/responses", body, f.id, "owner")
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"id":"resp_owned"`) {
		t.Fatalf("replay HTTP %d: %s", w.Code, w.Body.String())
	}
	w = f.request(t, http.MethodPost, "/v1/responses", strings.Replace(body, "original bytes", "different bytes", 1), f.id, "owner")
	if w.Code != http.StatusConflict || f.posts.Load() != 1 || f.polls.Load() != 1 {
		t.Fatalf("idempotency conflict HTTP %d submits=%d polls=%d", w.Code, f.posts.Load(), f.polls.Load())
	}
	state, _, err := f.server.Store.FindMediaRequest(context.Background(), f.id)
	expectedHash := fmt.Sprintf("%x", sha256.Sum256([]byte(`{"input":"original bytes","model":"MiniMax-H3","stream":false}`)))
	if err != nil || state.RequestHash != expectedHash || state.IdempotencyKey != f.id || state.NewAPIRequestID != "native-submit" {
		t.Fatalf("public identity changed: %+v err=%v", state, err)
	}
}

func TestH3ResponsesSyncPreparationPreservesOtherPaths(t *testing.T) {
	for _, tc := range []struct{ path, model, contentType, body string }{
		{"/v1/responses", "MiniMax-H3", "application/json", `{"model":"MiniMax-H3","stream":true}`},
		{"/v1/responses", "MiniMax-H3", "application/json", `{"model":"MiniMax-H3","background":true}`},
		{"/v1/videos", "MiniMax-H3", "application/json", `{"model":"MiniMax-H3"}`},
		{"/v1/responses", "text-model", "application/json", `{"model":"text-model"}`},
		{"/v1/images/generations", "gpt-image-2.5", "application/json", `{"model":"gpt-image-2.5"}`},
		{"/v1/responses", "MiniMax-H3", "multipart/form-data; boundary=test", "original multipart bytes"},
	} {
		t.Run(tc.path+tc.body, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body))
			r.Header.Set("Content-Type", tc.contentType)
			length := r.ContentLength
			enabled, err := prepareH3ResponsesSync(r, tc.model)
			got, _ := io.ReadAll(r.Body)
			if err != nil || enabled || string(got) != tc.body || r.ContentLength != length {
				t.Fatalf("passthrough changed: enabled=%v body=%s length=%d err=%v", enabled, got, r.ContentLength, err)
			}
		})
	}
}

func TestH3ResponsesSyncWaitCannotExceed45Seconds(t *testing.T) {
	for _, wait := range []time.Duration{0, -1, time.Hour, 45 * time.Second} {
		if got := (&Server{h3ResponsesSyncWait: wait}).h3ResponsesWait(); got != 45*time.Second {
			t.Fatalf("wait=%v got=%v", wait, got)
		}
	}
}

func TestH3ResponsesSyncPendingAcrossObservationDeadline(t *testing.T) {
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
			_, _ = io.WriteString(w, h3QueuedResponse)
			return
		}
		_, _ = io.WriteString(w, h3ProgressResponse)
	})
	f.server.h3ResponsesSyncWait = 60 * time.Millisecond
	f.server.h3ResponsesSyncPoll = time.Hour // The interval cannot extend observation.
	start := time.Now()
	w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3"}`, f.id, "owner")
	if w.Code != http.StatusOK || w.Body.String() != h3ProgressResponse || f.posts.Load() != 1 || f.polls.Load() != 1 || time.Since(start) > time.Second {
		t.Fatalf("pending deadline HTTP %d %s submits=%d polls=%d", w.Code, w.Body.String(), f.posts.Load(), f.polls.Load())
	}
}

func TestH3ResponsesSyncRealHTTPDeadlineDeliversPending(t *testing.T) {
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
			_, _ = io.WriteString(w, h3QueuedResponse)
			return
		}
		<-r.Context().Done()
	})
	f.server.h3ResponsesSyncWait = 70 * time.Millisecond
	submitContexts := make(chan context.Context, 1)
	transport := f.server.Transport
	f.server.Transport = mediaResponseTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodPost && r.URL.Path == "/v1/responses" {
			submitContexts <- r.Context()
		}
		return transport.RoundTrip(r)
	})
	public := httptest.NewServer(f.server.Router())
	t.Cleanup(public.Close)
	request, err := http.NewRequest(http.MethodPost, public.URL+"/v1/responses", strings.NewReader(`{"model":"MiniMax-H3"}`))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer owner")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", f.id)
	client := public.Client()
	client.Timeout = 2 * time.Second
	start := time.Now()
	response, err := client.Do(request)
	if err != nil {
		t.Fatalf("pending response connection failed: %v", err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != http.StatusOK || string(body) != h3QueuedResponse {
		t.Fatalf("wire response HTTP %d body=%s read error=%v", response.StatusCode, body, err)
	}
	if ctx := <-submitContexts; ctx.Err() != context.DeadlineExceeded {
		t.Fatalf("test did not reach the total proxy deadline: %v", ctx.Err())
	}
	if elapsed := time.Since(start); elapsed > time.Second || f.posts.Load() != 1 || f.polls.Load() != 1 {
		t.Fatalf("wire response elapsed=%v submits=%d polls=%d", elapsed, f.posts.Load(), f.polls.Load())
	}
	t.Logf("real HTTP deadline: status=%d id=resp_owned read_error=%v elapsed=%v submits=%d polls=%d", response.StatusCode, err, time.Since(start), f.posts.Load(), f.polls.Load())
}

func TestH3ResponsesSyncSubmitTimeoutDoesNotRetry(t *testing.T) {
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		<-r.Context().Done()
	})
	f.server.h3ResponsesSyncWait = 60 * time.Millisecond
	w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3"}`, f.id, "owner")
	if w.Code != http.StatusGatewayTimeout || f.posts.Load() != 1 || f.polls.Load() != 0 || f.reserves.Load() != 1 {
		t.Fatalf("submit timeout HTTP %d %s submits=%d polls=%d reserves=%d", w.Code, w.Body.String(), f.posts.Load(), f.polls.Load(), f.reserves.Load())
	}
	state, found, err := f.server.Store.FindMediaRequest(context.Background(), f.id)
	if err != nil || !found || state.BillingStatus != "pending_reconciliation" {
		t.Fatalf("uncertain submission lost its hold: %+v found=%v err=%v", state, found, err)
	}
}

func TestH3ResponsesSyncClientCancellationStopsRetrieval(t *testing.T) {
	started, stopped := make(chan struct{}), make(chan struct{})
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.Header().Set("X-Oneapi-Request-Id", "native-submit")
			_, _ = io.WriteString(w, h3QueuedResponse)
			return
		}
		close(started)
		<-r.Context().Done()
		close(stopped)
	})
	f.server.h3ResponsesSyncWait = 2 * time.Second
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"MiniMax-H3"}`)).WithContext(ctx)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer owner")
	r.Header.Set("X-Request-ID", f.id)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		w := httptest.NewRecorder()
		f.server.Router().ServeHTTP(w, r)
		done <- w
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("retrieval never started")
	}
	cancel()
	select {
	case <-stopped:
	case <-time.After(300 * time.Millisecond):
		t.Error("client cancellation did not cancel retrieval")
	}
	w := <-done
	if w.Code != http.StatusOK || w.Body.String() != h3QueuedResponse || f.posts.Load() != 1 {
		t.Fatalf("cancel changed accepted task: HTTP %d %s submits=%d", w.Code, w.Body.String(), f.posts.Load())
	}
}

func TestH3ResponsesSyncInlineMediaBeforeBackgroundAndReplay(t *testing.T) {
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var payload map[string]any
		_ = json.Unmarshal(body, &payload)
		if payload["background"] != true || !strings.Contains(string(body), `"image_url":"https://relay.test/v1/media/`) || strings.Contains(string(body), "data:") {
			t.Errorf("background preparation lost normalized inline media: %v", payload)
		}
		w.Header().Set("X-Oneapi-Request-Id", "native-submit")
		_, _ = io.WriteString(w, `{"id":"resp_owned","status":"completed"}`)
	})
	f.server.Config.PublicURL = "https://relay.test"
	body := `{"model":"MiniMax-H3","input":[{"role":"user","content":[{"type":"input_image","image_url":"data:image/png;base64,cG5n"}]}]}`
	w := f.request(t, http.MethodPost, "/v1/responses", body, f.id, "owner")
	if w.Code != http.StatusOK || f.server.media.bytes != 3 {
		t.Fatalf("inline submit HTTP %d %s stored bytes=%d", w.Code, w.Body.String(), f.server.media.bytes)
	}
	// Replays must return before either adaptation, even if storage is now full.
	f.server.media.maxBytes = 3
	w = f.request(t, http.MethodPost, "/v1/responses", body, f.id, "owner")
	if w.Code != http.StatusOK || f.posts.Load() != 1 || f.reserves.Load() != 1 || f.server.media.bytes != 3 {
		t.Fatalf("replay repeated adaptation: HTTP %d %s submits=%d reserves=%d", w.Code, w.Body.String(), f.posts.Load(), f.reserves.Load())
	}
	state, _, _ := f.server.Store.FindMediaRequest(context.Background(), f.id)
	expectedHash := fmt.Sprintf("%x", sha256.Sum256([]byte(`{"input":[{"content":[{"image_url":"data:image/png;base64,cG5n","type":"input_image"}],"role":"user"}],"model":"MiniMax-H3"}`)))
	if state.RequestHash != expectedHash {
		t.Fatalf("inline normalization replaced public hash: %s", state.RequestHash)
	}
}

func TestH3ResponsesSyncInlineMediaErrorsBeforeReservation(t *testing.T) {
	for _, tc := range []struct {
		name, data string
		status     int
	}{
		{"invalid", "%%%", http.StatusBadRequest},
		{"full", "cG5n", http.StatusInsufficientStorage},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) { t.Error("invalid media reached provider") })
			f.server.Config.PublicURL = "https://relay.test"
			f.server.media.maxBytes = 1
			w := f.request(t, http.MethodPost, "/v1/responses", `{"model":"MiniMax-H3","input":[{"role":"user","content":[{"type":"input_image","image_url":"data:image/png;base64,`+tc.data+`"}]}]}`, f.id, "owner")
			if w.Code != tc.status || f.posts.Load() != 0 || f.reserves.Load() != 0 {
				t.Fatalf("inline error HTTP %d %s submits=%d reserves=%d", w.Code, w.Body.String(), f.posts.Load(), f.reserves.Load())
			}
		})
	}
}

func TestHandleMediaClosesAdaptedGrokBodyOnReservationFailure(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TMPDIR", dir)
	t.Setenv("TMP", dir)
	t.Setenv("TEMP", dir)
	f := newH3ResponsesFixture(t, func(w http.ResponseWriter, r *http.Request) { t.Error("rejected reservation reached provider") })
	f.rejectReserve = true
	f.server.Config.VerifiedMediaModels["grok-imagine-image-2.0"] = struct{}{}
	f.server.Config.MediaPaths["/v1/images/variations"] = struct{}{}
	f.server.Config.ReservationQuotaByModel["grok-imagine-image-2.0"] = 100
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	_ = writer.WriteField("model", "grok-imagine-image-2.0")
	file, err := writer.CreateFormFile("image", "source.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = file.Write([]byte("fixture image"))
	_ = writer.Close()
	r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", &body)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	r.Header.Set("Authorization", "Bearer owner")
	r.Header.Set("X-Request-ID", f.id)
	r.Header.Set("Idempotency-Key", f.id)
	w := httptest.NewRecorder()
	f.server.Router().ServeHTTP(w, r)
	if w.Code != http.StatusPaymentRequired || f.posts.Load() != 0 || f.reserves.Load() != 1 {
		t.Fatalf("reserve rejection HTTP %d %s submits=%d reserves=%d", w.Code, w.Body.String(), f.posts.Load(), f.reserves.Load())
	}
	remaining, err := filepath.Glob(filepath.Join(dir, "cheapbuddy-relay-body-*"))
	if err != nil || len(remaining) != 0 {
		t.Fatalf("adapted request temporary files leaked: %v err=%v", remaining, err)
	}
}
