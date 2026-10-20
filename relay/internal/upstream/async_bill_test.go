package upstream

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAsyncBillRejectsUnsettledOrUnownedTasks(t *testing.T) {
	for _, tc := range []struct {
		name        string
		task        map[string]any
		metadata    any
		zeroReserve bool
		duplicate   bool
		found       bool
		wantErr     bool
		quota       int64
	}{
		{name: "success before settlement", task: asyncBillTaskMarker("SUCCESS", 800000, false)},
		{name: "same price settled", task: asyncBillTask("SUCCESS", 800000), found: true, quota: 800000},
		{name: "changed quota before marker", task: asyncBillTaskMarker("SUCCESS", 1400062, false)},
		{name: "historical missing marker", task: asyncBillTaskMarker("SUCCESS", 1400062, nil)},
		{name: "string marker rejected", task: asyncBillTaskMarker("SUCCESS", 1400062, "true")},
		{name: "number marker rejected", task: asyncBillTaskMarker("SUCCESS", 1400062, 1)},
		{name: "refund before marker", task: asyncBillTaskMarker("FAILURE", 0, false)},
		{name: "partial refund", task: asyncBillTask("SUCCESS", 400000), found: true, quota: 400000},
		{name: "success zero", task: asyncBillTask("SUCCESS", 0), found: true},
		{name: "failure refunded", task: asyncBillTask("FAILURE", 0), found: true},
		{name: "failure refund pending", task: asyncBillTask("FAILURE", 800000)},
		{name: "in progress", task: asyncBillTask("IN_PROGRESS", 1400062)},
		{name: "queued", task: asyncBillTask("QUEUED", 800000)},
		{name: "wrong task", task: map[string]any{"task_id": "other", "user_id": 4, "status": "SUCCESS", "quota": 1400062, "admin_info": map[string]any{"request_id": "native1"}}},
		{name: "wrong owner", task: map[string]any{"task_id": "task1", "user_id": 5, "status": "SUCCESS", "quota": 1400062, "admin_info": map[string]any{"request_id": "native1"}}},
		{name: "wrong request", task: map[string]any{"task_id": "task1", "user_id": 4, "status": "SUCCESS", "quota": 1400062, "admin_info": map[string]any{"request_id": "other"}}},
		{name: "missing request", task: map[string]any{"task_id": "task1", "user_id": 4, "status": "SUCCESS", "quota": 1400062}},
		{name: "duplicate tasks", task: asyncBillTask("SUCCESS", 1400062), duplicate: true, wantErr: true},
		{name: "missing quota", task: asyncBillTask("SUCCESS", nil), wantErr: true},
		{name: "negative quota", task: asyncBillTask("SUCCESS", -1), wantErr: true},
		{name: "fractional quota", task: asyncBillTask("SUCCESS", 1.5), wantErr: true},
		{name: "inexact quota", task: asyncBillTask("SUCCESS", 9007199254740992.0), wantErr: true},
		{name: "overflow quota", task: asyncBillTask("SUCCESS", "9223372036854775808"), wantErr: true},
		{name: "missing task ID", metadata: map[string]any{"is_task": true}, task: asyncBillTask("SUCCESS", 1400062), wantErr: true},
		{name: "invalid task metadata", metadata: "{", task: asyncBillTask("SUCCESS", 1400062), wantErr: true},
		{name: "inline presentation is not settlement proof", metadata: map[string]any{"is_task": true, "task_id": "task1", "task_sync": true}, task: asyncBillTaskMarker("SUCCESS", 800000, nil)},
		{name: "zero reservation", zeroReserve: true, task: asyncBillTask("SUCCESS", 1400062), found: true, quota: 1400062},
	} {
		t.Run(tc.name, func(t *testing.T) {
			metadata := tc.metadata
			if metadata == nil {
				metadata = `{"is_task":true,"task_id":"task1"}`
			}
			reserve := int64(800000)
			if tc.zeroReserve {
				reserve = 0
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.Header.Get("Authorization") != "Bearer scoped-pat" {
					t.Error("bill reader must use read-only scoped PAT requests")
				}
				var items []any
				switch r.URL.Path {
				case "/api/log/":
					items = []any{map[string]any{"id": 124, "request_id": "native1", "user_id": 4, "type": 2, "quota": reserve, "other": metadata}}
				case "/api/task":
					items = []any{tc.task}
					if tc.duplicate {
						items = append(items, tc.task)
					}
				default:
					t.Error("unexpected native endpoint")
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"items": items}})
			}))
			defer server.Close()
			c := New(0)
			for _, h3 := range []bool{false, true} {
				var bill Bill
				var found bool
				var err error
				if h3 {
					bill, found, err = c.FindH3Bill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1", 4)
				} else {
					bill, found, err = c.FindBill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1")
				}
				if found != tc.found || (err != nil) != tc.wantErr || (found && (bill.FinalQuota != tc.quota || bill.ID != "124")) {
					t.Errorf("h3=%v bill=%+v found=%v err=%v", h3, bill, found, err)
				}
			}
		})
	}
}

func TestAsyncBillWaitsForSettlementMarker(t *testing.T) {
	for _, tc := range []struct {
		status string
		quota  int64
	}{{"SUCCESS", 1400062}, {"SUCCESS", 800000}, {"SUCCESS", 0}, {"FAILURE", 0}} {
		status, finalQuota := tc.status, tc.quota
		for _, h3 := range []bool{false, true} {
			queries := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var items []any
				if r.URL.Path == "/api/log/" {
					items = []any{map[string]any{"id": 124, "request_id": "native1", "user_id": 4, "type": 2, "quota": 800000, "other": map[string]any{"is_task": true, "task_id": "task1"}}}
				} else {
					quota := finalQuota
					if queries == 0 {
						quota = 800000
					}
					queries++
					items = []any{asyncBillTaskMarker(status, quota, queries > 1)}
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"items": items}})
			}))
			c := New(0)
			for attempt := range 4 {
				var bill Bill
				var found bool
				var err error
				if h3 {
					bill, found, err = c.FindH3Bill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1", 4)
				} else {
					bill, found, err = c.FindBill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1")
				}
				if err != nil || found != (attempt > 0) || (found && (bill.ID != "124" || bill.FinalQuota != finalQuota || bill.Status != status)) {
					t.Errorf("status=%s h3=%v attempt=%d bill=%+v found=%v err=%v", status, h3, attempt, bill, found, err)
				}
			}
			server.Close()
		}
	}
}

func asyncBillTask(status string, quota any) map[string]any {
	return asyncBillTaskMarker(status, quota, true)
}

func asyncBillTaskMarker(status string, quota any, marker any) map[string]any {
	admin := map[string]any{"request_id": "native1"}
	if marker != nil {
		admin["billing_settled"] = marker
	}
	return map[string]any{"task_id": "task1", "user_id": 4, "status": status, "quota": quota, "admin_info": admin}
}

func TestAsyncBillRejectsConflictingReceipts(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/log/" {
			t.Error("ambiguous receipt must not select a task")
		}
		_, _ = w.Write([]byte(`{"success":true,"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":800000,"other":{"is_task":true,"task_id":"task1"}},{"id":125,"request_id":"native1","user_id":5,"type":2,"quota":1400062}]}}`))
	}))
	defer server.Close()
	_, found, err := New(0).FindBill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1")
	if found || err == nil {
		t.Fatalf("conflicting request receipts: found=%v err=%v", found, err)
	}
}

func TestAsyncBillUsesOwnedTaskFinalQuota(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer scoped-pat" {
			t.Error("missing scoped authorization")
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/log/":
			if r.URL.Query().Get("request_id") != "native1" {
				t.Error("bill lookup lost exact request correlation")
			}
			_, _ = w.Write([]byte(`{"success":true,"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":800000,"other":"{\"is_task\":true,\"task_id\":\"task1\"}"}]}}`))
		case "/api/task":
			if r.URL.Query().Get("task_id") != "task1" {
				t.Error("task lookup lost exact task correlation")
			}
			_, _ = w.Write([]byte(`{"success":true,"data":{"items":[{"task_id":"task1","user_id":4,"status":"SUCCESS","quota":1400062,"admin_info":{"request_id":"native1","billing_settled":true}}]}}`))
		default:
			t.Error("unexpected native endpoint")
		}
	}))
	defer server.Close()
	client := New(0)
	for _, reader := range []struct {
		name string
		read func() (Bill, bool, error)
	}{
		{"generic", func() (Bill, bool, error) {
			return client.FindBill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1")
		}},
		{"H3", func() (Bill, bool, error) {
			return client.FindH3Bill(context.Background(), server.URL, "scoped-pat", "/api/log/", "native1", "relay1", 4)
		}},
	} {
		t.Run(reader.name, func(t *testing.T) {
			for range 3 {
				bill, found, err := reader.read()
				if err != nil || !found || bill.ID != "124" || bill.FinalQuota != 1400062 || bill.Status != "SUCCESS" {
					t.Fatalf("final bill=%+v found=%v err=%v", bill, found, err)
				}
			}
		})
	}
}
