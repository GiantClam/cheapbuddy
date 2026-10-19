package store

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func pendingSchedulingStore(t *testing.T) *Store {
	t.Helper()
	databaseURL := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("RELAY_STORE_TEST_DATABASE_URL is not configured; requires CREATE DATABASE for queue isolation")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Close(context.Background()) })
	databaseName := fmt.Sprintf("relay_queue_test_%d", time.Now().UnixNano())
	name := pgx.Identifier{databaseName}.Sanitize()
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatalf("create isolated queue database: %v", err)
	}
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := admin.Exec(cleanupCtx, "DROP DATABASE "+name); err != nil {
			t.Errorf("drop isolated queue database: %v", err)
		}
	})
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.Database = databaseName
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	s := &Store{Pool: pool}
	t.Cleanup(s.Close)
	if err := s.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	return s
}

func seedPendingSchedulingRequests(t *testing.T, s *Store) []MediaRequest {
	t.Helper()
	ctx := context.Background()
	var requests []MediaRequest
	for index, id := range []string{"a-legacy-overhold", "b-capture-candidate"} {
		request := MediaRequest{RequestID: id, IdempotencyKey: id, RequestHash: "hash-" + id, Model: "gpt-image-1", CheapBuddyUserID: 5, APIKeyID: 6, ReservationID: "hold-" + id, ReservationAmount: 100, AllowOverHold: index == 1}
		if inserted, err := s.CreateMediaRequest(ctx, request); err != nil || !inserted {
			t.Fatalf("create %s: inserted=%v err=%v", id, inserted, err)
		}
		if err := s.AttachNativeTask(ctx, id, "native-"+id); err != nil {
			t.Fatal(err)
		}
		if err := s.AttachProviderTask(ctx, id, "provider-"+id); err != nil {
			t.Fatal(err)
		}
		if err := s.AttachNewAPIRequestID(ctx, id, "newapi-"+id); err != nil {
			t.Fatal(err)
		}
		if err := s.MarkBilling(ctx, id, "pending_reconciliation", 205350, "bill-"+id, "ledger-"+id, "unresolved"); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Pool.Exec(ctx, `UPDATE cheapbuddy_integration.media_requests SET updated_at=now()-interval '2 hours'+$2*interval '1 hour', created_at=now()-interval '3 days' WHERE request_id=$1`, id, index); err != nil {
			t.Fatal(err)
		}
		saved, found, err := s.FindMediaRequest(ctx, id)
		if err != nil || !found {
			t.Fatalf("find %s: found=%v err=%v", id, found, err)
		}
		requests = append(requests, saved)
	}
	return requests
}

func TestPendingRequestsRotateUnresolvedBatchOneIntegration(t *testing.T) {
	s := pendingSchedulingStore(t)
	want := seedPendingSchedulingRequests(t, s)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Neither fetch is followed by a billing transition or policy change.
	for _, expected := range want {
		pending, err := s.PendingRequests(ctx, 1)
		if err != nil || len(pending) != 1 {
			t.Fatalf("fetch: rows=%+v err=%v", pending, err)
		}
		if pending[0] != expected {
			t.Fatalf("next request = %+v, want %+v", pending[0], expected)
		}
		stored, found, err := s.FindMediaRequest(ctx, expected.RequestID)
		if err != nil || !found || stored != expected {
			t.Fatalf("fetch changed billing/policy/created_at: %+v, found=%v err=%v", stored, found, err)
		}
		var updated time.Time
		if err := s.Pool.QueryRow(ctx, `SELECT updated_at FROM cheapbuddy_integration.media_requests WHERE request_id=$1`, expected.RequestID).Scan(&updated); err != nil {
			t.Fatal(err)
		}
		if updated.Before(time.Now().Add(-time.Minute)) {
			t.Errorf("fetch did not rotate scheduling timestamp: %v", updated)
		}
	}
}

func TestPendingRequestsSkipLockedIntegration(t *testing.T) {
	s := pendingSchedulingStore(t)
	want := seedPendingSchedulingRequests(t, s)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if _, err := tx.Exec(ctx, `SELECT request_id FROM cheapbuddy_integration.media_requests WHERE request_id=$1 FOR UPDATE`, want[0].RequestID); err != nil {
		t.Fatal(err)
	}
	pending, err := s.PendingRequests(ctx, 1)
	if err != nil || len(pending) != 1 || pending[0] != want[1] {
		t.Fatalf("locked oldest must be skipped: rows=%+v err=%v", pending, err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	pending, err = s.PendingRequests(ctx, 1)
	if err != nil || len(pending) != 1 || pending[0] != want[0] {
		t.Fatalf("unlocked oldest must remain eligible: rows=%+v err=%v", pending, err)
	}
}

func TestPendingRequestsRecoveryStatusesIntegration(t *testing.T) {
	s := pendingSchedulingStore(t)
	ctx := context.Background()
	for _, status := range []string{"reserve_pending", "submission_pending"} {
		for _, decision := range []string{"capture_pending", "release_pending"} {
			t.Run(status+"/"+decision, func(t *testing.T) {
				request := testMediaRequest(t, s)
				if err := s.MarkBilling(ctx, request.RequestID, status, 0, "", "", "ACK recovery"); err != nil {
					t.Fatal(err)
				}
				pending, err := s.PendingRequests(ctx, 1)
				if err != nil || len(pending) != 1 || pending[0].RequestID != request.RequestID || pending[0].BillingStatus != status {
					t.Errorf("recoverable request missing or changed: rows=%+v err=%v", pending, err)
				}
				applied, err := s.DecideMediaBilling(ctx, request.RequestID, decision, 100, "bill", "recovery")
				if err != nil || applied != (status == "reserve_pending" || decision == "release_pending") {
					t.Fatalf("%s decision from %s: applied=%v err=%v", decision, status, applied, err)
				}
				if status == "submission_pending" && decision == "release_pending" {
					row, found, err := s.FindMediaRequest(ctx, request.RequestID)
					if err != nil || !found || row.BillingStatus != "release_pending" || row.FinalQuota != 0 {
						t.Fatalf("authoritative rejection must allow release: %+v, found=%v err=%v", row, found, err)
					}
				}
				if status == "submission_pending" && decision == "capture_pending" {
					row, found, err := s.FindMediaRequest(ctx, request.RequestID)
					if err != nil || !found || row.BillingStatus != status || row.FinalQuota != 0 {
						t.Fatalf("submission pending triggered monetary decision: %+v, found=%v err=%v", row, found, err)
					}
					if err := s.AttachNewAPIRequestID(ctx, request.RequestID, "ack-"+request.RequestID); err != nil {
						t.Fatal(err)
					}
					row, found, err = s.FindMediaRequest(ctx, request.RequestID)
					if err != nil || !found || row.BillingStatus != "submitted" {
						t.Fatalf("native ACK must mark submitted: %+v, found=%v err=%v", row, found, err)
					}
					if applied, err := s.DecideMediaBilling(ctx, request.RequestID, decision, 100, "bill", "ACK recovered"); err != nil || !applied {
						t.Fatalf("decision after native ACK: applied=%v err=%v", applied, err)
					}
				}
			})
		}
	}
}
