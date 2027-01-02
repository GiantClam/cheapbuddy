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
	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

func TestSubscriptionMediaDecisionRoutesNativeAndFailsClosed(t *testing.T) {
	for _, tc := range []struct {
		name, model, decision             string
		enabled                           bool
		guardStatus, decisionStatus, want int
	}{
		{"opt-out uses legacy authorization", subscriptionImageModel, "", false, http.StatusAccepted, 0, http.StatusCreated},
		{"native uses Sub2API", subscriptionImageModel, "native", true, http.StatusAccepted, http.StatusOK, http.StatusCreated},
		{"native is restricted to the native model", nanoBanana3Model, "native", true, http.StatusAccepted, http.StatusOK, http.StatusBadGateway},
		{"plan key cannot select wallet", nanoBanana3Model, "wallet", true, http.StatusAccepted, http.StatusOK, http.StatusForbidden},
		{"denied", nanoBanana3Model, "", true, http.StatusAccepted, http.StatusForbidden, http.StatusForbidden},
		{"legacy guard denies before decision", nanoBanana3Model, "", true, http.StatusForbidden, 0, http.StatusForbidden},
		{"unknown decision", nanoBanana3Model, "unexpected", true, http.StatusAccepted, http.StatusOK, http.StatusBadGateway},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var guardChecked, decisionChecked atomic.Bool
			s := membershipSubmissionServer(t, func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/internal/cheapbuddy/identity":
					_, _ = io.WriteString(w, `{"user_id":40,"api_key_id":46}`)
				case "/api/internal/cheapbuddy/media-model-permissions":
					_ = json.NewEncoder(w).Encode(map[string][]string{"models": {tc.model}})
				case "/v1/images/generations":
					if r.Header.Get("Authorization") != "Bearer client-key" {
						t.Errorf("native dispatch did not use the client key")
					}
					w.WriteHeader(http.StatusCreated)
				default:
					t.Errorf("unexpected Sub2API request %s", r.URL.Path)
				}
			}, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/internal/membership/media-authorization" {
					assertMembershipAdapterRequest(t, r)
					guardChecked.Store(true)
					w.WriteHeader(tc.guardStatus)
					return
				}
				if !guardChecked.Load() {
					t.Error("model decision ran before the legacy group guard")
				}
				decisionChecked.Store(true)
				var input struct {
					upstream.Identity
					Model string `json:"model"`
					Path  string `json:"path"`
				}
				err := json.NewDecoder(r.Body).Decode(&input)
				if r.URL.Path != "/internal/membership/media-decision" || r.Header.Get("Authorization") != "Bearer membership-media-token" ||
					input.UserID != 40 || input.APIKeyID != 46 || input.Model != tc.model || input.Path != "/v1/images/generations" || err != nil {
					t.Errorf("unexpected decision request: path=%s input=%+v err=%v", r.URL.Path, input, err)
				}
				w.WriteHeader(tc.decisionStatus)
				_ = json.NewEncoder(w).Encode(map[string]string{"billing_mode": tc.decision})
			})
			s.Config.SubscriptionMediaBillingEnabled = tc.enabled
			s.Config.VerifiedMediaModels[subscriptionImageModel] = struct{}{}
			r := httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"`+tc.model+`","prompt":"test","api_key_id":999}`))
			r.Header.Set("Authorization", "Bearer client-key")
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("X-Request-ID", "membership-test")
			w := httptest.NewRecorder()
			s.Router().ServeHTTP(w, r)
			if w.Code != tc.want || !guardChecked.Load() || decisionChecked.Load() != (tc.decisionStatus != 0) {
				t.Fatalf("status=%d want=%d body=%s", w.Code, tc.want, w.Body.String())
			}
		})
	}
}

func TestSubscriptionMediaPersistsModeAndReplaysIntegration(t *testing.T) {
	dsn := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("isolated PostgreSQL not configured")
	}
	ctx := t.Context()
	durable, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer durable.Close()
	if err := durable.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	userID := time.Now().UnixMicro()
	keyID := userID + 1
	requestID, taskID, newAPIID := newRequestID(), newRequestID(), newRequestID()
	defer func() {
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE request_id=$1`, requestID)
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.user_mappings WHERE cheapbuddy_user_id=$1`, userID)
	}()
	s := membershipSubmissionServer(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("public Sub2API received %s", r.URL.Path)
		w.WriteHeader(http.StatusBadGateway)
	}, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/membership/media-authorization" {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		if r.URL.Path != "/internal/membership/media-decision" {
			t.Errorf("unexpected decision request: %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"billing_mode":"subscription_newapi"}`)
	})
	s.Store = durable
	s.Config.SubscriptionMediaBillingEnabled = true
	s.Config.NewAPILogPath = "/api/log/"
	s.Config.MediaMultiplierByModel = map[string]float64{nanoBanana3Model: 1}
	s.Config.TokenEncryptionKey = "shadow-encryption-fixture"
	ciphertext, err := cryptobox.Encrypt("shadow-token", s.Config.TokenEncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	mapping := store.Mapping{CheapBuddyUserID: userID, Sub2APIAPIKeyID: keyID, NewAPIUserID: userID, NewAPITokenCiphertext: ciphertext}
	if _, err := durable.SaveMapping(ctx, mapping); err != nil {
		t.Fatal(err)
	}
	var dispatches, reserves, captures atomic.Int32
	newAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			if r.URL.Query().Get("request_id") != newAPIID {
				t.Errorf("wrong billing correlation: %s", r.URL)
			}
			_, _ = fmt.Fprintf(w, `{"data":[{"id":1,"request_id":%q,"quota":20}]}`, newAPIID)
			return
		}
		dispatches.Add(1)
		w.Header().Set("X-Oneapi-Request-Id", newAPIID)
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"id":%q,"status":"queued"}`, taskID)
	}))
	defer newAPI.Close()
	private := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/identity":
			_, _ = fmt.Fprintf(w, `{"user_id":%d,"api_key_id":%d,"subscription_cycle_enabled":true}`, userID, keyID)
			return
		case "/api/internal/cheapbuddy/media-model-permissions":
			_, _ = io.WriteString(w, `{"models":["gemini-nano-banana-3"]}`)
			return
		}
		var input struct {
			upstream.Identity
			RequestID string `json:"request_id"`
			Model     string `json:"model"`
			Actual    int64  `json:"actual_amount"`
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.RequestID != requestID || input.APIKeyID != keyID || input.UserID != userID {
			t.Errorf("incorrect billing request: %+v, %v", input, err)
		}
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/subscription-billing/reserve":
			reserves.Add(1)
			if input.Model != nanoBanana3Model {
				t.Errorf("reservation model = %q", input.Model)
			}
		case "/api/internal/cheapbuddy/subscription-billing/capture":
			captures.Add(1)
			if input.Actual != 20 {
				t.Errorf("capture amount = %d", input.Actual)
			}
		default:
			t.Errorf("unexpected private billing path %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"billing_request_id":"subscription-receipt"}`)
	}))
	defer private.Close()
	s.Config.NewAPIURL = newAPI.URL
	s.Config.Sub2APIBillingInternalURL = private.URL
	submit := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(membershipSubmissionBody))
		r.Header.Set("Authorization", "Bearer customer-key")
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Request-ID", requestID)
		r.Header.Set("Idempotency-Key", requestID)
		w := httptest.NewRecorder()
		s.Router().ServeHTTP(w, r)
		return w
	}
	for range 2 {
		if response := submit(); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), taskID) {
			t.Fatalf("submission status=%d body=%s", response.Code, response.Body.String())
		}
	}
	if dispatches.Load() != 1 || reserves.Load() != 1 {
		t.Fatalf("duplicate submission: dispatches=%d reserves=%d", dispatches.Load(), reserves.Load())
	}
	reopened, err := store.Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	mapping.Sub2APIAPIKeyID++
	if _, err := reopened.SaveMapping(ctx, mapping); err != nil {
		t.Fatal(err)
	}
	pending, err := reopened.PendingRequests(ctx, 100)
	if err != nil {
		t.Fatal(err)
	}
	cfg := s.Config
	cfg.SubscriptionMediaBillingEnabled = false
	restarted := New(cfg, reopened, s.Cache, nil)
	for _, row := range pending {
		if row.RequestID == requestID {
			if row.BillingMode != store.MediaBillingSubscriptionNewAPI {
				t.Fatalf("pending row lost billing mode: %+v", row)
			}
			if err := restarted.reconcileSubscriptionMedia(ctx, reopened, row); err != nil {
				t.Fatal(err)
			}
		}
	}
	row, found, err := reopened.FindMediaRequest(ctx, requestID)
	if err != nil || !found || row.BillingStatus != "settled" || row.FinalQuota != 20 || row.LedgerTransaction != "subscription-receipt" || captures.Load() != 1 {
		t.Fatalf("settled row=%+v found=%v captures=%d err=%v", row, found, captures.Load(), err)
	}
}

func TestWalletBillingPrivateTransportAndLegacyFallback(t *testing.T) {
	var legacyCalls, privateCalls atomic.Int32
	legacy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		legacyCalls.Add(1)
		if r.URL.Path != "/api/internal/cheapbuddy/billing/release" {
			t.Errorf("legacy path = %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, "{}")
	}))
	defer legacy.Close()
	private := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		privateCalls.Add(1)
		if r.URL.Path != "/api/internal/cheapbuddy/billing/release" || r.Header.Get("Authorization") != "Bearer service" {
			t.Errorf("invalid private wallet call to %s", r.URL.Path)
		}
		http.Redirect(w, r, legacy.URL+r.URL.Path, http.StatusTemporaryRedirect)
	}))
	defer private.Close()
	s := &Server{Config: config.Config{Sub2APIURL: legacy.URL, RelayServiceToken: "service", Sub2APITimeout: time.Second}, Upstream: upstream.New(time.Second)}
	request := store.MediaRequest{RequestID: "existing-wallet-request", ReservationAmount: 100}
	if _, err := s.mediaLedger(t.Context(), "release", request); err != nil {
		t.Fatal(err)
	}
	request.BillingMode = store.MediaBillingSubscriptionNewAPI
	if _, err := s.mediaLedger(t.Context(), "release", request); err == nil || legacyCalls.Load() != 1 {
		t.Fatalf("subscription release without its private URL reached a fallback: %v", err)
	}
	request.BillingMode = store.MediaBillingWallet
	s.Config.Sub2APIBillingInternalURL = private.URL
	if _, err := s.mediaLedger(t.Context(), "release", request); err == nil || legacyCalls.Load() != 1 || privateCalls.Load() != 1 {
		t.Fatalf("private failure must stay private: err=%v legacy=%d private=%d", err, legacyCalls.Load(), privateCalls.Load())
	}
}

func TestSubscriptionMediaOverReservationKeepsHoldForReview(t *testing.T) {
	for _, model := range []string{"MiniMax-H3", "gpt-image-2"} {
		t.Run(model, func(t *testing.T) {
			request := store.MediaRequest{RequestID: "over-budget", Model: model, ReservationAmount: 100, BillingMode: store.MediaBillingSubscriptionNewAPI, BillingStatus: "submitted"}
			durable := &refundStore{request: request}
			s := &Server{Config: config.Config{MediaMultiplierByModel: map[string]float64{model: 1}}}
			if err := s.decideMediaBill(t.Context(), durable, request, upstream.Bill{ID: "upstream-bill", FinalQuota: 101}); err != nil {
				t.Fatal(err)
			}
			if err := s.releaseMediaRequest(t.Context(), durable, request.RequestID, "late release"); err != nil {
				t.Fatal(err)
			}
			if durable.request.BillingStatus != "settlement_exception" {
				t.Fatalf("over-budget request status = %q", durable.request.BillingStatus)
			}
		})
	}
}

func TestPrivateMediaLedgerKeepsModeAndKeyAcrossRestart(t *testing.T) {
	for _, tc := range []struct {
		model, decision, operation string
	}{
		{"MiniMax-H3", "capture_pending", "capture"},
		{"MiniMax-H3", "release_pending", "release"},
		{nanoBanana3Model, "capture_pending", "capture"},
		{nanoBanana3Model, "release_pending", "release"},
	} {
		t.Run(tc.model+"/"+tc.operation, func(t *testing.T) {
			durable := &refundStore{}
			var calls []string
			private := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				op := strings.TrimPrefix(r.URL.Path, "/api/internal/cheapbuddy/subscription-billing/")
				calls = append(calls, op)
				var body map[string]any
				err := json.NewDecoder(r.Body).Decode(&body)
				if err != nil || r.Header.Get("Authorization") != "Bearer service" || r.Header.Get("X-Request-ID") != "media-1" ||
					body["request_id"] != "media-1" || body["user_id"] != float64(40) || body["api_key_id"] != float64(46) {
					t.Errorf("invalid private ledger request: %s %+v %v", r.URL.Path, body, err)
				}
				switch op {
				case "reserve":
					if !durable.created || durable.request.BillingMode != store.MediaBillingSubscriptionNewAPI ||
						body["model"] != tc.model || body["amount"] != float64(100) {
						t.Errorf("reserve missing durable mode or model: %+v", body)
					}
				case "capture":
					if body["held_amount"] != float64(100) || body["actual_amount"] != float64(60) {
						t.Errorf("capture amounts: %+v", body)
					}
				case "release":
					if body["amount"] != float64(100) {
						t.Errorf("release amount: %+v", body)
					}
				}
				if len(calls) == 2 {
					w.WriteHeader(http.StatusGatewayTimeout)
					return
				}
				_, _ = io.WriteString(w, `{"billing_request_id":"subscription-receipt"}`)
			}))
			defer private.Close()
			legacy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				t.Errorf("subscription request fell back to legacy URL: %s", r.URL.Path)
				w.WriteHeader(http.StatusBadGateway)
			}))
			defer legacy.Close()
			cfg := config.Config{Sub2APIURL: legacy.URL, Sub2APIBillingInternalURL: private.URL, RelayServiceToken: "service", Sub2APITimeout: time.Second, SubscriptionMediaBillingEnabled: true}
			s := &Server{Config: cfg, Upstream: upstream.New(time.Second)}
			request := store.MediaRequest{RequestID: "media-1", Model: tc.model, CheapBuddyUserID: 40, APIKeyID: 46, ReservationAmount: 100, BillingMode: store.MediaBillingSubscriptionNewAPI}
			if err := s.prepareMediaReservation(t.Context(), durable, request); err != nil {
				t.Fatal(err)
			}
			durable.request.BillingStatus = tc.decision
			durable.request.FinalQuota = 60
			cfg.SubscriptionMediaBillingEnabled = false
			restarted := &Server{Config: cfg, Upstream: upstream.New(time.Second)}
			staleSnapshot := store.MediaRequest{RequestID: request.RequestID, APIKeyID: 99, BillingMode: store.MediaBillingWallet}
			reconcile := restarted.reconcileSubscriptionMedia
			if tc.model == "MiniMax-H3" {
				reconcile = restarted.reconcileH3Request
			}
			if err := reconcile(t.Context(), durable, staleSnapshot); err == nil || durable.request.BillingStatus != tc.decision {
				t.Fatalf("ambiguous response changed decision: %+v, %v", durable.request, err)
			}
			if err := reconcile(t.Context(), durable, staleSnapshot); err != nil {
				t.Fatal(err)
			}
			if strings.Join(calls, ",") != "reserve,"+tc.operation+","+tc.operation || !h3Terminal(durable.request.BillingStatus) {
				t.Fatalf("calls=%v status=%s", calls, durable.request.BillingStatus)
			}
		})
	}
}
