package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

func TestImageDefinitiveRejectionReleasesSubmissionPendingHold(t *testing.T) {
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
	id := fmt.Sprintf("image-rejection-%d", time.Now().UnixNano())
	request := store.MediaRequest{RequestID: id, Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, ReservationID: id, ReservationAmount: 100000, AllowOverHold: true}
	if created, err := durable.CreateMediaRequest(ctx, request); err != nil || !created {
		t.Fatalf("create=%v %v", created, err)
	}
	t.Cleanup(func() {
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE request_id=$1`, id)
	})
	if err := durable.MarkBilling(ctx, id, "submission_pending", 0, "", "", ""); err != nil {
		t.Fatal(err)
	}
	posts := 0
	wallet := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		posts++
		if r.URL.Path != "/api/internal/cheapbuddy/billing/release" {
			t.Error("rejection tried to charge")
		}
		state, _, _ := durable.FindMediaRequest(ctx, id)
		if state.BillingStatus != "release_pending" {
			t.Error("release has no durable decision")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_release:" + id})
	}))
	defer wallet.Close()
	s := &Server{Config: config.Config{Sub2APIURL: wallet.URL, Sub2APITimeout: time.Second}, Store: durable, Upstream: upstream.New(time.Second)}
	callback := &mediaCallbacks{server: s, requestID: id, reservation: 100000, model: "gpt-image-2.5", actualUsageImage: true}
	if err := callback.onResponse(ctx, &http.Response{StatusCode: 400}); err != nil {
		t.Fatal(err)
	}
	state, _, err := durable.FindMediaRequest(ctx, id)
	if err != nil || state.BillingStatus != "released" || posts != 1 {
		t.Fatalf("state=%s wallet releases=%d err=%v", state.BillingStatus, posts, err)
	}
}

func TestImageRejectionPersistsWhileBillingLockBusy(t *testing.T) {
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
	id := fmt.Sprintf("image-rejection-busy-%d", time.Now().UnixNano())
	request := store.MediaRequest{RequestID: id, Model: "gpt-image-2.5", CheapBuddyUserID: 40, APIKeyID: 46, ReservationID: id, ReservationAmount: 100000, AllowOverHold: true}
	if created, err := durable.CreateMediaRequest(ctx, request); err != nil || !created {
		t.Fatalf("create=%v %v", created, err)
	}
	t.Cleanup(func() {
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE request_id=$1`, id)
	})
	if err := durable.MarkBilling(ctx, id, "submission_pending", 0, "", "", ""); err != nil {
		t.Fatal(err)
	}
	posts := 0
	wallet := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		posts++
		if r.URL.Path != "/api/internal/cheapbuddy/billing/release" {
			t.Error("rejection tried to charge")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"billing_request_id": "batch_image_release:" + id})
	}))
	defer wallet.Close()
	s := &Server{Config: config.Config{Sub2APIURL: wallet.URL, Sub2APITimeout: time.Second}, Store: durable, Upstream: upstream.New(time.Second), Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	callback := &mediaCallbacks{server: s, requestID: id, reservation: 100000, model: "gpt-image-2.5", actualUsageImage: true}
	if err := durable.WithMediaBillingLock(ctx, id, func(ctx context.Context) error {
		if err := callback.onResponse(ctx, &http.Response{StatusCode: 400}); err != nil {
			return err
		}
		state, _, err := durable.FindMediaRequest(ctx, id)
		if err != nil {
			return err
		}
		if state.BillingStatus != "release_pending" {
			t.Errorf("busy rejection evidence lost: state=%s", state.BillingStatus)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.reconcileImageRequest(ctx, durable, request); err != nil {
		t.Fatal(err)
	}
	state, _, _ := durable.FindMediaRequest(ctx, id)
	if state.BillingStatus != "released" || posts != 1 {
		t.Fatalf("state=%s wallet releases=%d", state.BillingStatus, posts)
	}
}
