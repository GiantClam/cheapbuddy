package upstream

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestImageBillRequiresExactFinalOwnerReceipt(t *testing.T) {
	for _, tc := range []struct {
		name             string
		rows             []map[string]any
		found, wantError bool
	}{
		{"zero final", []map[string]any{{"id": 1, "request_id": "native1", "user_id": 4, "type": 2, "quota": 0}}, true, false},
		{"different owner", []map[string]any{{"id": 1, "request_id": "native1", "user_id": 5, "type": 2, "quota": 205350}}, false, false},
		{"different request", []map[string]any{{"id": 1, "request_id": "other", "user_id": 4, "type": 2, "quota": 205350}}, false, false},
		{"wrong log type", []map[string]any{{"id": 1, "request_id": "native1", "user_id": 4, "type": 1, "quota": 205350}}, false, false},
		{"async reservation", []map[string]any{{"id": 1, "request_id": "native1", "user_id": 4, "type": 2, "quota": 100000, "other": "{\"is_task\":true}"}}, false, true},
		{"duplicate", []map[string]any{{"id": 1, "request_id": "native1", "user_id": 4, "type": 2, "quota": 205350}, {"id": 2, "request_id": "native1", "user_id": 4, "type": 2, "quota": 205350}}, false, true},
		{"negative", []map[string]any{{"id": 1, "request_id": "native1", "user_id": 4, "type": 2, "quota": -1}}, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("request_id") != "native1" {
					t.Error("missing exact request filter")
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": map[string]any{"items": tc.rows}})
			}))
			defer srv.Close()
			_, found, err := New(0).FindImageBill(context.Background(), srv.URL, "unused", "/api/log/", "native1", "relay1", 4)
			if found != tc.found || (err != nil) != tc.wantError {
				t.Fatalf("found=%v err=%v", found, err)
			}
		})
	}
}
