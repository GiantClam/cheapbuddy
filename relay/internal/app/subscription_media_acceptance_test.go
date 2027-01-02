package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
	"github.com/redis/go-redis/v9"
)

func TestSubscriptionApprovedMediaAcceptance(t *testing.T) {
	dsn := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("isolated PostgreSQL not configured")
	}
	durable, err := store.Open(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer durable.Close()
	if err := durable.Migrate(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Run("empty subscription cannot fall back to wallet", func(t *testing.T) {
		f := newSubscriptionMediaAcceptance(t, durable, subscriptionVideoModel, "/v1/videos", store.MediaBillingSubscriptionNewAPI)
		f.exhausted.Store(true)
		response := f.submit(f.server, f.requestID)
		if response.Code != http.StatusPaymentRequired || !strings.Contains(response.Body.String(), "Insufficient subscription allowance") {
			t.Fatalf("empty subscription HTTP %d: %s", response.Code, response.Body)
		}
		f.expectBilling("reserve", 30800, 0)
		if f.dispatches.Load() != 0 || len(f.ledger) != 0 {
			t.Fatal("a rejected subscription reservation reached another billing or dispatch operation")
		}
	})
	for _, tc := range []struct {
		name, model, path string
		mode              store.MediaBillingMode
		hold, actual      int64
	}{
		{"subscription image", subscriptionImageModel, "/v1/images/generations", store.MediaBillingSubscriptionNewAPI, 15384, 9400},
		{"subscription H3 success", subscriptionVideoModel, "/v1/videos", store.MediaBillingSubscriptionNewAPI, 30800, 10267},
		{"subscription H3 failure", subscriptionVideoModel, "/v1/videos", store.MediaBillingSubscriptionNewAPI, 30800, 0},
		{"wallet image", subscriptionImageModel, "/v1/images/generations", store.MediaBillingWallet, 15384, 9400},
		{"wallet H3", subscriptionVideoModel, "/v1/videos", store.MediaBillingWallet, 30800, 10267},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newSubscriptionMediaAcceptance(t, durable, tc.model, tc.path, tc.mode)
			f.checkPricing(tc.hold)
			response := f.submit(f.server, f.requestID)
			output, replayOutput, replayStatus := f.taskID, f.taskID, http.StatusOK
			if tc.model == subscriptionImageModel {
				output, replayOutput, replayStatus = "b64_json", "accepted_unknown", http.StatusConflict
			}
			if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), output) {
				t.Fatalf("submit HTTP %d: %s", response.Code, response.Body.String())
			}
			f.expectBilling("reserve", tc.hold, 0)
			row := f.row(durable)
			if row.BillingMode != tc.mode || row.BillingStatus != "submitted" || row.ReservationAmount != tc.hold || row.NativeTaskID != f.taskID || row.NewAPIRequestID != f.newAPIID {
				t.Fatalf("accepted request was not persisted: %+v", row)
			}
			response = f.submit(f.server, f.requestID)
			if response.Code != replayStatus || !strings.Contains(response.Body.String(), replayOutput) || f.dispatches.Load() != 1 {
				t.Fatalf("idempotent replay HTTP %d, dispatches=%d: %s", response.Code, f.dispatches.Load(), response.Body.String())
			}
			// The real dispatcher must not capture H3's submit-time bill while still queued.
			if tc.model == subscriptionVideoModel {
				f.server.reconcile(t.Context())
				if row := f.row(durable); row.BillingStatus != "submitted" || f.taskQueries.Load() != 1 || f.billQueries.Load() != 0 {
					t.Fatalf("queued H3 reconciled prematurely: row=%+v, task queries=%d, bill queries=%d", row, f.taskQueries.Load(), f.billQueries.Load())
				}
			}

			reopened, err := store.Open(t.Context(), dsn)
			if err != nil {
				t.Fatal(err)
			}
			defer reopened.Close()
			mapping, found, err := reopened.FindMapping(t.Context(), f.userID)
			if err != nil || !found {
				t.Fatalf("read mapping before restart: found=%t err=%v", found, err)
			}
			mapping.Sub2APIAPIKeyID++
			if _, err := reopened.SaveMapping(t.Context(), mapping); err != nil {
				t.Fatal(err)
			}
			cfg := f.server.Config
			cfg.SubscriptionMediaBillingEnabled = false
			restarted := New(cfg, reopened, f.server.Cache, nil)
			if tc.mode == store.MediaBillingSubscriptionNewAPI {
				want := http.StatusForbidden
				if tc.model == subscriptionImageModel {
					want = http.StatusCreated // Legacy native route remains available.
				}
				if r := f.submit(restarted, newRequestID()); r.Code != want {
					t.Fatalf("new submission with switch off HTTP %d, want %d: %s", r.Code, want, r.Body.String())
				}
				if r := f.submit(restarted, f.requestID); r.Code != replayStatus || !strings.Contains(r.Body.String(), replayOutput) {
					t.Fatalf("accepted request replay with switch off HTTP %d: %s", r.Code, r.Body.String())
				}
			}
			if tc.model == subscriptionVideoModel {
				r := f.call(restarted, http.MethodGet, "/v1/videos/"+f.taskID, "", "")
				if r.Code != http.StatusOK || !strings.Contains(r.Body.String(), f.taskID) {
					t.Fatalf("poll after restart HTTP %d: %s", r.Code, r.Body.String())
				}
			}
			f.finished.Store(true)
			f.failed.Store(tc.actual == 0)
			for range 2 {
				restarted.reconcile(t.Context())
			}
			if tc.actual == 0 {
				f.expectBilling("release", tc.hold, 0)
				if row := f.row(reopened); row.BillingStatus != "released" || row.FinalQuota != 0 || f.billQueries.Load() != 0 {
					t.Fatalf("failed H3 row=%+v, bill queries=%d", row, f.billQueries.Load())
				}
				if r := f.submit(restarted, f.requestID); r.Code != http.StatusGone {
					t.Fatalf("failed H3 replay HTTP %d: %s", r.Code, r.Body.String())
				}
			} else {
				f.expectBilling("capture", tc.hold, tc.actual)
				if row := f.row(reopened); row.BillingStatus != "settled" || row.FinalQuota != tc.actual || row.NativeBillID != "17" || row.LedgerTransaction != f.receipt("capture") || f.billQueries.Load() != 1 {
					t.Fatalf("settlement row=%+v, bill queries=%d", row, f.billQueries.Load())
				}
				if tc.mode == store.MediaBillingSubscriptionNewAPI && tc.model == subscriptionImageModel {
					r := f.submit(restarted, f.requestID)
					if r.Code != http.StatusConflict || !strings.Contains(r.Body.String(), `"type":"media_result_unavailable"`) || !strings.Contains(r.Body.String(), `"status":"settled"`) {
						t.Fatalf("settled image replay HTTP %d: %s", r.Code, r.Body.String())
					}
				}
			}
			if len(f.ledger) != 0 || f.dispatches.Load() != 1 {
				t.Fatalf("reconciliation/replay repeated billing or dispatch: extra RPCs=%d dispatches=%d", len(f.ledger), f.dispatches.Load())
			}
		})
	}
}

type subscriptionMediaAcceptance struct {
	t                                    *testing.T
	server                               *Server
	userID, keyID                        int64
	model, path, body                    string
	requestID, taskID, newAPIID          string
	mode                                 store.MediaBillingMode
	ledger                               chan subscriptionAcceptanceRPC
	dispatches, taskQueries, billQueries atomic.Int32
	finished, failed                     atomic.Bool
	exhausted                            atomic.Bool
}

type subscriptionAcceptanceRPC struct {
	upstream.Identity
	RequestID string `json:"request_id"`
	Model     string `json:"model"`
	Amount    int64  `json:"amount"`
	Held      int64  `json:"held_amount"`
	Actual    int64  `json:"actual_amount"`
	operation string
}

func newSubscriptionMediaAcceptance(t *testing.T, durable *store.Store, model, path string, mode store.MediaBillingMode) *subscriptionMediaAcceptance {
	t.Helper()
	userID := time.Now().UnixMicro()
	f := &subscriptionMediaAcceptance{t: t, userID: userID, keyID: userID + 1,
		model: model, path: path, mode: mode, requestID: newRequestID(), newAPIID: newRequestID(),
		ledger: make(chan subscriptionAcceptanceRPC, 16), body: fmt.Sprintf(`{"model":%q,"prompt":"acceptance","n":2}`, model)}
	if model == subscriptionVideoModel {
		f.taskID = newRequestID()
		f.body = fmt.Sprintf(`{"model":%q,"prompt":"acceptance","seconds":4}`, model)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE cheapbuddy_user_id=$1`, userID); err != nil {
			t.Error(err)
		}
		if _, err := durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.user_mappings WHERE cheapbuddy_user_id=$1`, userID); err != nil {
			t.Error(err)
		}
	})
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/images/generations" || r.Header.Get("Authorization") != "Bearer acceptance-key" {
			t.Errorf("unexpected native dispatch: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusCreated)
	}))
	private := httptest.NewServer(http.HandlerFunc(f.servePrivate))
	membership := httptest.NewServer(http.HandlerFunc(f.serveMembership))
	provider := httptest.NewServer(http.HandlerFunc(f.serveNewAPI))
	t.Cleanup(origin.Close)
	t.Cleanup(private.Close)
	t.Cleanup(membership.Close)
	t.Cleanup(provider.Close)
	cfg := membershipMediaTestConfig(origin.URL, membership.URL)
	cfg.EnforceMediaModelPermissions = true
	cfg.Sub2APIBillingInternalURL, cfg.NewAPIURL = private.URL, provider.URL
	cfg.NewAPILogPath, cfg.NewAPIAdminToken = "/api/log/", "acceptance-admin"
	cfg.SubscriptionMediaBillingEnabled = true
	cfg.ReconciliationBatchSize = 100
	cfg.TokenEncryptionKey = "acceptance-test-key"
	cfg.QuotaPerUSD = 500000
	cfg.VerifiedMediaModels[subscriptionVideoModel] = struct{}{}
	cfg.ReservationQuotaByModel[subscriptionImageModel] = 7692
	cfg.ReservationQuotaByModel[subscriptionVideoModel] = 1000000
	cfg.MediaMultiplierByModel[subscriptionVideoModel] = 0.2566666666
	cfg.MediaBillingModeByModel = map[string]string{subscriptionImageModel: "paid", subscriptionVideoModel: "paid"}
	ciphertext, err := cryptobox.Encrypt("acceptance-shadow", cfg.TokenEncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := durable.SaveMapping(t.Context(), store.Mapping{CheapBuddyUserID: userID, Sub2APIAPIKeyID: f.keyID, NewAPIUserID: userID, NewAPITokenCiphertext: ciphertext}); err != nil {
		t.Fatal(err)
	}
	client := redis.NewClient(&redis.Options{})
	client.AddHook(subscriptionAcceptanceCache{})
	t.Cleanup(func() { _ = client.Close() })
	f.server = New(cfg, durable, &cache.Cache{Client: client}, nil)
	return f
}

func (f *subscriptionMediaAcceptance) servePrivate(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Authorization") != "Bearer identity-service-token" {
		f.t.Error("private call omitted service authorization")
	}
	switch r.URL.Path {
	case "/api/internal/cheapbuddy/identity":
		writeJSON(w, http.StatusOK, map[string]any{"user_id": f.userID, "api_key_id": f.keyID, "subscription_cycle_enabled": f.mode == store.MediaBillingSubscriptionNewAPI})
	case "/api/internal/cheapbuddy/media-model-permissions":
		writeJSON(w, http.StatusOK, map[string][]string{"models": {f.model}})
	default:
		family := "billing"
		if f.mode == store.MediaBillingSubscriptionNewAPI {
			family = "subscription-billing"
		}
		prefix := "/api/internal/cheapbuddy/" + family + "/"
		var rpc subscriptionAcceptanceRPC
		if !strings.HasPrefix(r.URL.Path, prefix) || json.NewDecoder(r.Body).Decode(&rpc) != nil {
			f.t.Errorf("wrong billing RPC: %s", r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		rpc.operation = strings.TrimPrefix(r.URL.Path, prefix)
		select {
		case f.ledger <- rpc:
		default:
			f.t.Error("unexpected repeated billing RPCs")
		}
		if rpc.operation == "reserve" && f.exhausted.Load() {
			writeJSON(w, http.StatusPaymentRequired, map[string]string{"code": "INSUFFICIENT_SUBSCRIPTION_ALLOWANCE"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"billing_request_id": f.receipt(rpc.operation)})
	}
}

func (f *subscriptionMediaAcceptance) serveMembership(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/internal/membership/media-authorization" {
		if f.mode == store.MediaBillingWallet {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.WriteHeader(http.StatusAccepted)
		return
	}
	var input struct{ Model, Path string }
	if r.URL.Path != "/internal/membership/media-decision" || json.NewDecoder(r.Body).Decode(&input) != nil || input.Model != f.model || input.Path != f.path {
		f.t.Errorf("unexpected membership decision: %s %+v", r.URL.Path, input)
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, map[string]store.MediaBillingMode{"billing_mode": f.mode})
}

func (f *subscriptionMediaAcceptance) serveNewAPI(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case f.path:
		if r.Method != http.MethodPost || r.Header.Get("Authorization") != "Bearer acceptance-shadow" {
			f.t.Error("NewAPI submission did not use the shadow credential")
		}
		f.dispatches.Add(1)
		w.Header().Set("X-Oneapi-Request-Id", f.newAPIID)
		if f.model == subscriptionImageModel {
			writeJSON(w, http.StatusOK, map[string]any{"data": []map[string]string{{"b64_json": "AQ=="}, {"b64_json": "Ag=="}}})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"id": f.taskID, "status": "queued"})
	case "/v1/videos/" + f.taskID:
		writeJSON(w, http.StatusOK, map[string]string{"id": f.taskID})
	case "/api/task":
		f.taskQueries.Add(1)
		if r.URL.Query().Get("task_id") != f.taskID || r.Header.Get("Authorization") != "Bearer acceptance-admin" {
			f.t.Error("H3 task lookup is not correlated to the accepted task")
		}
		status := "QUEUED"
		if f.finished.Load() {
			status = "SUCCESS"
		}
		if f.failed.Load() {
			status = "FAILURE"
		}
		_, _ = fmt.Fprintf(w, `{"data":{"items":[{"task_id":%q,"user_id":%d,"status":%q,"admin_info":{"request_id":%q}}]}}`, f.taskID, f.userID, status, f.newAPIID)
	case "/api/log/":
		f.billQueries.Add(1)
		if r.URL.Query().Get("request_id") != f.newAPIID || r.Header.Get("Authorization") != "Bearer acceptance-admin" {
			f.t.Error("bill lookup is not correlated to the original NewAPI request")
		}
		if f.model == subscriptionVideoModel {
			_, _ = fmt.Fprintf(w, `{"data":{"items":[{"id":17,"type":2,"user_id":%d,"request_id":%q,"quota":40000}]}}`, f.userID, f.newAPIID)
		} else {
			_, _ = fmt.Fprintf(w, `{"data":[{"id":17,"request_id":%q,"quota":9400}]}`, f.newAPIID)
		}
	case "/api/pricing":
		_, _ = fmt.Fprintf(w, `{"data":[{"model_name":%q}]}`, f.model)
	default:
		f.t.Errorf("unexpected NewAPI request %s", r.URL.Path)
		w.WriteHeader(http.StatusNotFound)
	}
}

func (f *subscriptionMediaAcceptance) checkPricing(hold int64) {
	f.t.Helper()
	params := "&n=2"
	if f.model == subscriptionVideoModel {
		params = "&seconds=4"
	}
	r := f.call(f.server, http.MethodGet, "/v1/pricing?model="+f.model+params, "", "")
	var price struct {
		CheapBuddy struct {
			FundingSource string `json:"funding_source"`
			Reservation   struct {
				Quota int64 `json:"estimated_quota"`
			}
		}
	}
	if err := json.Unmarshal(r.Body.Bytes(), &price); r.Code != http.StatusOK || err != nil || price.CheapBuddy.Reservation.Quota != hold {
		f.t.Fatalf("%s pricing HTTP %d, expected hold %d: %s", f.mode, r.Code, hold, r.Body.String())
	}
	if quotedFromPlan := price.CheapBuddy.FundingSource == "subscription"; quotedFromPlan != (f.mode == store.MediaBillingSubscriptionNewAPI) {
		f.t.Fatalf("%s quote used the wrong funding source: %s", f.mode, r.Body.String())
	}
}

func (f *subscriptionMediaAcceptance) row(durable *store.Store) store.MediaRequest {
	f.t.Helper()
	row, found, err := durable.FindMediaRequest(f.t.Context(), f.requestID)
	if err != nil || !found {
		f.t.Fatalf("read media request: found=%t err=%v", found, err)
	}
	return row
}

func (f *subscriptionMediaAcceptance) expectBilling(op string, amount, actual int64) {
	f.t.Helper()
	select {
	case rpc := <-f.ledger:
		rpcAmount := rpc.Amount
		if op == "capture" {
			rpcAmount = rpc.Held
		}
		if rpc.operation != op || rpc.RequestID != f.requestID || rpc.UserID != f.userID || rpc.APIKeyID != f.keyID || rpcAmount != amount || rpc.Actual != actual ||
			(op == "reserve" && f.mode == store.MediaBillingSubscriptionNewAPI && rpc.Model != f.model) {
			f.t.Fatalf("unexpected %s RPC: %+v, expected hold=%d actual=%d", op, rpc, amount, actual)
		}
	default:
		f.t.Fatalf("missing %s RPC", op)
	}
}

func (f *subscriptionMediaAcceptance) receipt(operation string) string {
	if f.mode == store.MediaBillingSubscriptionNewAPI {
		return "subscription-receipt:" + f.requestID
	}
	if operation == "reserve" {
		operation = "hold"
	}
	return "batch_image_" + operation + ":" + f.requestID
}

func (f *subscriptionMediaAcceptance) submit(s *Server, id string) *httptest.ResponseRecorder {
	return f.call(s, http.MethodPost, f.path, id, f.body)
}

func (f *subscriptionMediaAcceptance) call(s *Server, method, path, id, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer acceptance-key")
	r.Header.Set("Content-Type", "application/json")
	if id != "" {
		r.Header.Set("X-Request-ID", id)
		r.Header.Set("Idempotency-Key", id)
	}
	w := httptest.NewRecorder()
	s.Router().ServeHTTP(w, r)
	return w
}

type subscriptionAcceptanceCache struct{ previousKeyCache }

func (subscriptionAcceptanceCache) ProcessHook(redis.ProcessHook) redis.ProcessHook {
	return func(_ context.Context, cmd redis.Cmder) error {
		switch result := cmd.(type) {
		case *redis.BoolCmd:
			result.SetVal(true)
		case *redis.StringCmd:
			return redis.Nil
		}
		return nil
	}
}
