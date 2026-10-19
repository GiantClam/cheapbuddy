package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

func TestImageActualUsageCaptureAndLegacyFence(t *testing.T) {
	for _, tc := range []struct {
		name         string
		allow        bool
		quota        int64
		walletStatus int
		wantState    string
		wantCalls    int
	}{
		{"new over hold", true, 205350, 200, "settled", 1},
		{"legacy over hold", false, 205350, 200, "submitted", 0},
		{"legacy bounded", false, 38, 200, "settled", 1},
		{"insufficient excess balance", true, 205350, 402, "capture_pending", 1},
		{"ambiguous capture response", true, 205350, 504, "capture_pending", 1},
		{"zero cost releases", true, 0, 200, "released", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &refundStore{request: store.MediaRequest{RequestID: "image1", Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, NewAPIRequestID: "native1", ReservationAmount: 100000, BillingStatus: "submitted", AllowOverHold: tc.allow}}
			calls := 0
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/log/" {
					_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"items": []any{map[string]any{"id": 225, "user_id": 4, "request_id": "native1", "type": 2, "quota": tc.quota}}}})
					return
				}
				calls++
				if f.request.BillingStatus != "capture_pending" && f.request.BillingStatus != "release_pending" {
					t.Error("wallet called before durable decision")
				}
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Fatal(err)
				}
				if r.URL.Path == "/api/internal/cheapbuddy/billing/capture" {
					if body["allow_over_hold"] != tc.allow {
						t.Errorf("over-hold permission = %v", body["allow_over_hold"])
					}
					if body["held_amount"] != float64(100000) || body["actual_amount"] != float64(tc.quota) {
						t.Error("native final charge was not preserved")
					}
				}
				w.WriteHeader(tc.walletStatus)
				operation := "capture"
				if tc.quota == 0 {
					operation = "release"
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_" + operation + ":image1"})
			}))
			defer api.Close()
			s := &Server{Config: config.Config{NewAPIURL: api.URL, NewAPILogPath: "/api/log/", Sub2APIURL: api.URL, NewAPITimeout: time.Second, Sub2APITimeout: time.Second, MediaMultiplierByModel: map[string]float64{"gpt-image-2.5": 1}}, Upstream: upstream.New(time.Second)}
			_ = s.reconcileImageRequest(context.Background(), f, f.request)
			if f.request.BillingStatus != tc.wantState || calls != tc.wantCalls {
				t.Fatalf("state=%s calls=%d, want %s/%d", f.request.BillingStatus, calls, tc.wantState, tc.wantCalls)
			}
		})
	}
}

func TestImageUncertainCaptureNeverBecomesRelease(t *testing.T) {
	f := &refundStore{request: store.MediaRequest{RequestID: "image1", Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, ReservationAmount: 100000, FinalQuota: 205350, NativeBillID: "225", BillingStatus: "capture_pending", AllowOverHold: true}}
	var mu sync.Mutex
	calls := 0
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		calls++
		if r.URL.Path != "/api/internal/cheapbuddy/billing/capture" {
			t.Errorf("opposite operation %s", r.URL.Path)
		}
		if calls == 1 {
			w.WriteHeader(504)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_capture:image1"})
	}))
	defer api.Close()
	s := &Server{Config: config.Config{Sub2APIURL: api.URL, Sub2APITimeout: time.Second}, Upstream: upstream.New(time.Second)}
	if err := s.reconcileImageRequest(context.Background(), f, f.request); err == nil {
		t.Fatal("ambiguous acknowledgement not observed")
	}
	if err := s.releaseImageRequest(context.Background(), f, "image1", "failed delivery"); err == nil {
		t.Fatal("capture decision was allowed to turn into release")
	}
	if err := s.reconcileImageRequest(context.Background(), f, f.request); err != nil {
		t.Fatal(err)
	}
	if f.request.BillingStatus != "settled" || calls != 2 {
		t.Fatalf("state=%s calls=%d", f.request.BillingStatus, calls)
	}
}

func TestImageReleaseDoesNotCallNativeCapture(t *testing.T) {
	f := &refundStore{request: store.MediaRequest{RequestID: "image1", Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, ReservationAmount: 100000, FinalQuota: 205350, BillingStatus: "pending_reconciliation"}}
	calls := 0
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/api/internal/cheapbuddy/billing/release" {
			t.Errorf("unexpected operation %s", r.URL.Path)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_release:image1"})
	}))
	defer api.Close()
	s := &Server{Config: config.Config{Sub2APIURL: api.URL, Sub2APITimeout: time.Second}, Upstream: upstream.New(time.Second)}
	if err := s.releaseImageRequest(context.Background(), f, "image1", "known failed delivery"); err != nil {
		t.Fatal(err)
	}
	if err := s.reconcileImageRequest(context.Background(), f, f.request); err != nil {
		t.Fatal(err)
	}
	if calls != 1 || f.request.BillingStatus != "released" {
		t.Fatalf("state=%s calls=%d", f.request.BillingStatus, calls)
	}
}

func TestImageLostReserveAckNeverSubmitsAndRecoversHold(t *testing.T) {
	for _, recoverStatus := range []int{200, 402} {
		t.Run(http.StatusText(recoverStatus), func(t *testing.T) {
			f := &refundStore{}
			reserves, releases := 0, 0
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/internal/cheapbuddy/billing/reserve":
					reserves++
					if reserves == 1 {
						w.WriteHeader(504)
						return
					}
					if recoverStatus != 200 {
						w.WriteHeader(recoverStatus)
						return
					}
					_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_hold:reserve-image"})
				case "/api/internal/cheapbuddy/billing/release":
					releases++
					if f.request.BillingStatus != "release_pending" {
						t.Error("release occurred before durable decision")
					}
					_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_release:reserve-image"})
				default:
					t.Errorf("provider/capture called after unknown reservation: %s", r.URL.Path)
					w.WriteHeader(500)
				}
			}))
			defer api.Close()
			s := &Server{Config: config.Config{Sub2APIURL: api.URL, Sub2APITimeout: time.Second}, Upstream: upstream.New(time.Second)}
			if err := s.prepareH3Reservation(context.Background(), f, store.MediaRequest{RequestID: "reserve-image", Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, ReservationAmount: 100000, AllowOverHold: true}); err == nil {
				t.Fatal("lost reserve acknowledgement not simulated")
			}
			if f.request.BillingStatus != "reserve_pending" {
				t.Fatalf("lost reserve state=%s", f.request.BillingStatus)
			}
			if err := s.reconcileImageRequest(context.Background(), f, f.request); err != nil {
				t.Fatal(err)
			}
			if err := s.reconcileImageRequest(context.Background(), f, f.request); err != nil {
				t.Fatal(err)
			}
			wantReleases := 1
			if recoverStatus == 402 {
				wantReleases = 0
			}
			if f.request.BillingStatus != "released" || reserves != 2 || releases != wantReleases {
				t.Fatalf("state=%s reserves=%d releases=%d", f.request.BillingStatus, reserves, releases)
			}
		})
	}
}

func TestImageReserveMarksSubmissionIntentBeforeReturning(t *testing.T) {
	f := &refundStore{}
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_hold:reserve-image"})
	}))
	defer api.Close()
	s := &Server{Config: config.Config{Sub2APIURL: api.URL, Sub2APITimeout: time.Second}, Upstream: upstream.New(time.Second)}
	if err := s.prepareH3Reservation(context.Background(), f, store.MediaRequest{RequestID: "reserve-image", Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, ReservationAmount: 100000, AllowOverHold: true}); err != nil {
		t.Fatal(err)
	}
	if f.request.BillingStatus != "submission_pending" {
		t.Fatalf("submission can start before durable intent, state=%s", f.request.BillingStatus)
	}
	if err := s.reconcileImageRequest(context.Background(), f, f.request); err != nil {
		t.Fatal(err)
	}
	if f.request.BillingStatus != "submission_pending" {
		t.Fatal("ambiguous submission was automatically refunded")
	}
}

func TestImageRejectionCannotReplaceCaptureDecision(t *testing.T) {
	f := &refundStore{request: store.MediaRequest{RequestID: "image1", Model: "gpt-image-2.5", BillingStatus: "capture_pending", FinalQuota: 205350, AllowOverHold: true}}
	s := &Server{}
	if err := s.rejectImageRequest(context.Background(), f, "image1", "stale rejection"); err == nil {
		t.Fatal("capture decision was overwritten")
	}
	if f.request.BillingStatus != "capture_pending" {
		t.Fatal("capture direction changed")
	}
}
