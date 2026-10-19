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

func TestAllowOverHoldMigrationIntegration(t *testing.T) {
	databaseURL := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("RELAY_STORE_TEST_DATABASE_URL is not configured; requires CREATE DATABASE for migration isolation")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(context.Background())
	databaseName := fmt.Sprintf("relay_over_hold_test_%d", time.Now().UnixNano())
	quotedName := pgx.Identifier{databaseName}.Sanitize()
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+quotedName); err != nil {
		t.Fatalf("create isolated migration database (requires CREATE DATABASE): %v", err)
	}
	defer func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := admin.Exec(cleanupCtx, "DROP DATABASE "+quotedName); err != nil {
			t.Errorf("drop isolated migration database: %v", err)
		}
	}()
	poolConfig, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	poolConfig.ConnConfig.Database = databaseName
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		t.Fatal(err)
	}
	s := &Store{Pool: pool}
	defer s.Close()
	// Versions 1-5 are the deployed schema before the additive opt-in flag.
	for index, sql := range migrations[:5] {
		if _, err := s.Pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Pool.Exec(ctx, `INSERT INTO cheapbuddy_integration.schema_migrations(version) VALUES($1)`, index+1); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.Pool.Exec(ctx, `INSERT INTO cheapbuddy_integration.media_requests
		(request_id, idempotency_key, model, cheapbuddy_user_id, api_key_id, reservation_id, reservation_amount, native_task_id, newapi_request_id)
		VALUES ('historic-image', 'historic-image', 'gpt-image-1', 1, 2, 'historic-hold', 205350, 'native-image', 'newapi-image')`); err != nil {
		t.Fatal(err)
	}
	if err := s.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	var dataType, nullable, defaultValue string
	if err := s.Pool.QueryRow(ctx, `SELECT data_type, is_nullable, column_default FROM information_schema.columns
		WHERE table_schema='cheapbuddy_integration' AND table_name='media_requests' AND column_name='allow_over_hold'`).Scan(&dataType, &nullable, &defaultValue); err != nil {
		t.Fatalf("read additive allow_over_hold column: %v", err)
	}
	if dataType != "boolean" || nullable != "NO" || defaultValue != "false" {
		t.Fatalf("column definition = %s, nullable=%s, default=%s", dataType, nullable, defaultValue)
	}
	if _, err := s.Pool.Exec(ctx, `INSERT INTO cheapbuddy_integration.media_requests
		(request_id, idempotency_key, cheapbuddy_user_id, api_key_id, reservation_id)
		VALUES ('sql-default', 'sql-default', 3, 4, 'sql-hold')`); err != nil {
		t.Fatal(err)
	}
	want := []MediaRequest{
		{RequestID: "historic-image", IdempotencyKey: "historic-image", Model: "gpt-image-1", CheapBuddyUserID: 1, APIKeyID: 2, ReservationID: "historic-hold", ReservationAmount: 205350, NativeTaskID: "native-image", NewAPIRequestID: "newapi-image", BillingStatus: "reserved"},
		{RequestID: "sql-default", IdempotencyKey: "sql-default", CheapBuddyUserID: 3, APIKeyID: 4, ReservationID: "sql-hold", BillingStatus: "reserved"},
	}
	for _, allow := range []bool{false, true} {
		id := fmt.Sprintf("created-%t", allow)
		request := MediaRequest{RequestID: id, IdempotencyKey: id, RequestHash: "hash-" + id, Model: "gpt-image-1", CheapBuddyUserID: 5, APIKeyID: 6, ReservationID: "hold-" + id, ReservationAmount: 1234, AllowOverHold: allow}
		if inserted, err := s.CreateMediaRequest(ctx, request); err != nil || !inserted {
			t.Fatalf("create allow=%t: inserted=%v err=%v", allow, inserted, err)
		}
		// An idempotent retry must not change the original opt-in decision.
		retry := request
		retry.AllowOverHold = !allow
		if inserted, err := s.CreateMediaRequest(ctx, retry); err != nil || inserted {
			t.Fatalf("retry allow=%t: inserted=%v err=%v", allow, inserted, err)
		}
		request.BillingStatus = "reserved"
		want = append(want, request)
	}
	for iteration := 0; iteration < 2; iteration++ {
		if err := s.Migrate(ctx); err != nil {
			t.Fatalf("repeat migration %d: %v", iteration, err)
		}
		pending, err := s.PendingRequests(ctx, 100)
		if err != nil {
			t.Fatal(err)
		}
		if len(pending) != len(want) {
			t.Fatalf("pending count = %d, want %d", len(pending), len(want))
		}
		for index, expected := range want {
			byID, found, err := s.FindMediaRequest(ctx, expected.RequestID)
			if err != nil || !found || byID.CreatedAt.IsZero() {
				t.Fatalf("find %s: found=%v err=%v created=%v", expected.RequestID, found, err, byID.CreatedAt)
			}
			if expected.CreatedAt.IsZero() {
				expected.CreatedAt = byID.CreatedAt
				want[index] = expected
			}
			if byID != expected {
				t.Fatalf("find = %+v, want %+v", byID, expected)
			}
			byKey, found, err := s.FindMediaByIdempotency(ctx, expected.APIKeyID, expected.IdempotencyKey)
			if err != nil || !found || byKey != expected {
				t.Fatalf("idempotency = %+v, found=%v err=%v, want %+v", byKey, found, err, expected)
			}
			listed := false
			for _, row := range pending {
				if row.RequestID == expected.RequestID {
					listed = true
					if row != expected {
						t.Fatalf("pending = %+v, want %+v", row, expected)
					}
				}
			}
			if !listed {
				t.Fatalf("missing pending request %s", expected.RequestID)
			}
		}
	}
}

func TestReleaseClearsStaleFinalQuotaIntegration(t *testing.T) {
	s := integrationStore(t)
	ctx := context.Background()
	for _, tc := range []struct {
		name     string
		status   string
		decision bool
		want     int64
	}{
		{"decide release", "release_pending", true, 0},
		{"decide capture", "capture_pending", true, 205350},
		{"mark release pending", "release_pending", false, 0},
		{"mark released", "released", false, 0},
		{"mark capture pending", "capture_pending", false, 205350},
		{"mark settled", "settled", false, 205350},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := testMediaRequest(t, s)
			if err := s.MarkBilling(ctx, request.RequestID, "pending_reconciliation", 205350, "old-bill", "", "failed delivery"); err != nil {
				t.Fatal(err)
			}
			if tc.decision {
				if applied, err := s.DecideMediaBilling(ctx, request.RequestID, tc.status, 0, "", "refund"); err != nil || !applied {
					t.Fatalf("decision: applied=%v err=%v", applied, err)
				}
			} else if err := s.MarkBilling(ctx, request.RequestID, tc.status, 0, "", "", "refund"); err != nil {
				t.Fatal(err)
			}
			row, found, err := s.FindMediaRequest(ctx, request.RequestID)
			if err != nil || !found || row.BillingStatus != tc.status || row.FinalQuota != tc.want {
				t.Fatalf("billing = %+v, found=%v err=%v, want status=%s quota=%d", row, found, err, tc.status, tc.want)
			}
			if tc.status == "release_pending" {
				if err := s.MarkBilling(ctx, request.RequestID, "released", 205350, "", "refund-ledger", ""); err != nil {
					t.Fatal(err)
				}
				row, found, err = s.FindMediaRequest(ctx, request.RequestID)
				if err != nil || !found || row.BillingStatus != "released" || row.FinalQuota != 0 || row.LedgerTransaction != "refund-ledger" {
					t.Fatalf("refund completion = %+v, found=%v err=%v", row, found, err)
				}
			}
		})
	}
}
