// This isolated overlay exercises the original Relay's private H3 reconciler.
// No generated source or test binary is placed in the Relay tree.
package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

func TestBridgeH3InFlightPriceChange(t *testing.T) {
	now := time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC)
	request := store.MediaRequest{RequestID: "bridge-receipt", Model: "MiniMax-H3", CheapBuddyUserID: 40, APIKeyID: 46,
		NativeTaskID: "task1", NewAPIRequestID: "native1", ReservationAmount: 500,
		BillingStatus: "submitted", CreatedAt: now}
	f := &refundStore{request: request}
	var captured []float64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/task":
			_, _ = w.Write([]byte(`{"data":{"items":[{"task_id":"task1","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`))
		case "/api/log/":
			_, _ = w.Write([]byte(`{"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":1000}]}}`))
		case "/api/internal/cheapbuddy/billing/capture":
			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
				return
			}
			if body["api_key_id"] != float64(request.APIKeyID) || body["user_id"] != float64(request.CheapBuddyUserID) {
				t.Error("wrong billing principal")
			}
			captured = append(captured, body["actual_amount"].(float64))
			if len(captured) == 1 {
				w.WriteHeader(http.StatusGatewayTimeout)
				return
			}
			_, _ = w.Write([]byte(`{"billing_request_id":"batch_image_capture:bridge-receipt"}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer srv.Close()
	rates := map[string]float64{"MiniMax-H3": 0.51}
	s := &Server{Config: config.Config{NewAPIURL: srv.URL, Sub2APIURL: srv.URL, NewAPITimeout: time.Second, Sub2APITimeout: time.Second,
		NewAPILogPath: "/api/log/", MediaMultiplierByModel: rates}, Upstream: upstream.New(time.Second), clock: func() time.Time { return now }}
	reconcile := func() error { return s.reconcileH3Request(context.Background(), f, f.request) }
	if reconcile() == nil || len(captured) != 0 || f.request.BillingStatus != "submitted" {
		t.Fatal("over-hold request captured")
	}
	rates[request.Model] = 0.41
	if reconcile() == nil || f.request.BillingStatus != "capture_pending" || f.request.FinalQuota != 410 {
		t.Fatal("decision was not durable")
	}
	rates[request.Model] = 0.21
	now = now.Add(time.Hour)
	if err := reconcile(); err != nil {
		t.Fatal(err)
	}
	if err := reconcile(); err != nil {
		t.Fatal(err)
	}
	if len(captured) != 2 || captured[0] != 410 || captured[1] != 410 || f.request.FinalQuota != 410 || f.request.BillingStatus != "settled" {
		t.Fatal("re-rated a pending or settled decision")
	}
}

// The same wallet and key already have an old debit and another pending hold.
// Losing a response after the wallet applies a release must not move any other
// user's or task's funds. The fake ledger deduplicates by operation+request id.
func TestBridgeH3ExistingOrdersAtDeadline(t *testing.T) {
	ctx := context.Background()
	started := time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC)
	now := started
	const timeout = 11 * time.Minute
	old := &refundStore{request: store.MediaRequest{RequestID: "old", Model: "MiniMax-H3", CheapBuddyUserID: 40, APIKeyID: 46,
		BillingStatus: "settled", ReservationAmount: 700, FinalQuota: 333, CreatedAt: started.Add(-time.Hour)}}
	pending := &refundStore{request: store.MediaRequest{RequestID: "pending", Model: "MiniMax-H3", CheapBuddyUserID: 40, APIKeyID: 46,
		BillingStatus: "capture_pending", ReservationAmount: 600, FinalQuota: 280, CreatedAt: started.Add(-time.Hour)}}
	current := &refundStore{}
	action := store.MediaRequest{RequestID: "studio", Model: "MiniMax-H3", CheapBuddyUserID: 40, APIKeyID: 46,
		ReservationAmount: 500, CreatedAt: started}
	available := 10000 - 333 - 600
	frozen := map[string]int{"pending": 600}
	debits := map[string]int{"old": 333}
	entries := map[string]int{}
	wallet := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		var input struct {
			RequestID string `json:"request_id"`
			UserID    int    `json:"user_id"`
			KeyID     int    `json:"api_key_id"`
			Amount    int    `json:"amount"`
			Held      int    `json:"held_amount"`
			Actual    int    `json:"actual_amount"`
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			t.Error(err)
			return
		}
		if input.UserID != 40 || input.KeyID != 46 {
			t.Error("wrong wallet")
		}
		id := input.RequestID
		var ack string
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/billing/reserve":
			ack = "hold:" + id
			if id != "studio" || input.Amount != 500 || !current.created {
				t.Error("wrong reserve")
			}
			if entries[ack] == 0 {
				available -= input.Amount
				frozen[id] = input.Amount
			}
		case "/api/internal/cheapbuddy/billing/release":
			ack = "release:" + id
			if id != "studio" || input.Amount != 500 {
				t.Error("wrong refund target")
			}
			if entries[ack] == 0 {
				available += frozen[id]
				delete(frozen, id)
			}
		case "/api/internal/cheapbuddy/billing/capture":
			ack = "capture:" + id
			if id != "pending" || input.Held != 600 || input.Actual != 280 {
				t.Error("re-rated or misdirected capture")
			}
			if entries[ack] == 0 {
				available += frozen[id] - input.Actual
				debits[id] = input.Actual
				delete(frozen, id)
			}
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			return
		}
		entries[ack]++
		if (ack == "hold:studio" || ack == "release:studio") && entries[ack] == 1 {
			w.WriteHeader(http.StatusGatewayTimeout)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"billing_request_id": "batch_image_" + ack})
	}))
	defer wallet.Close()
	s := &Server{Config: config.Config{NewAPIURL: wallet.URL, Sub2APIURL: wallet.URL, H3TaskTimeout: timeout,
		NewAPITimeout: time.Second, Sub2APITimeout: time.Second, MediaMultiplierByModel: map[string]float64{"MiniMax-H3": 0.99}},
		Upstream: upstream.New(time.Second), clock: func() time.Time { return now }}
	if s.prepareH3Reservation(ctx, current, action) == nil || current.request.BillingStatus != "pending_reconciliation" ||
		available != 8567 || frozen["studio"] != 500 || frozen["pending"] != 600 {
		t.Fatal("lost hold response not preserved")
	}
	now = started.Add(timeout - time.Nanosecond)
	if err := s.reconcileH3Request(ctx, current, action); err != nil || current.request.BillingStatus != "pending_reconciliation" || available != 8567 {
		t.Fatal("released before configured deadline")
	}
	now = started.Add(timeout)
	if s.reconcileH3Request(ctx, current, action) == nil || current.request.BillingStatus != "release_pending" ||
		available != 9067 || frozen["pending"] != 600 {
		t.Fatal("release decision did not survive response loss")
	}
	current.request.NativeTaskID = "late-success"
	current.request.NewAPIRequestID = "late-bill"
	now = started.Add(2 * timeout)
	for _, f := range []*refundStore{pending, old, current, current, pending, old} {
		if err := s.reconcileH3Request(ctx, f, f.request); err != nil {
			t.Fatal(err)
		}
	}
	if current.request.BillingStatus != "released" || pending.request.BillingStatus != "settled" || old.request.FinalQuota != 333 ||
		len(entries) != 3 || entries["hold:studio"] != 1 || entries["release:studio"] != 2 || entries["capture:pending"] != 1 ||
		len(frozen) != 0 || available != 9387 || debits["old"] != 333 || debits["pending"] != 280 || len(debits) != 2 {
		t.Fatalf("wallet crossed requests: available=%d frozen=%v entries=%v", available, frozen, entries)
	}
	t.Logf("old=333 pending=280 new=0 available=9387 frozen=0 duplicate release acknowledged once")
}
