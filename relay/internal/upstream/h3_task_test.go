package upstream

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Exercise the production Responses alias through both status and rc45 billing.
// The receipt retains its original ID while final cost comes from its owned task.
func TestH3ResponsesBillWaitsForOwnedSettlement(t *testing.T) {
	for _, settled := range []bool{false, true} {
		t.Run(map[bool]string{false: "pending", true: "settled"}[settled], func(t *testing.T) {
			taskQueries := 0
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.Header.Get("Authorization") != "Bearer admin" || r.Header.Get("X-Request-ID") != "relay1" {
					t.Error("lost read-only authentication or trace correlation")
				}
				var items []any
				switch r.URL.Path {
				case "/api/task":
					taskQueries++
					if r.URL.Query().Get("task_id") != "task_Abc123" {
						t.Error("lost canonical Responses task lookup")
					}
					items = []any{map[string]any{"task_id": "task_Abc123", "user_id": 4, "status": "SUCCESS", "quota": 60000, "admin_info": map[string]any{"request_id": "native1", "billing_settled": settled}}}
				case "/api/log/":
					if r.URL.Query().Get("request_id") != "native1" {
						t.Error("lost original native request correlation")
					}
					items = []any{map[string]any{"id": 124, "request_id": "native1", "user_id": 4, "type": 2, "quota": 120000, "other": map[string]any{"is_task": true, "task_id": "task_Abc123"}}}
				default:
					t.Error("unexpected native path")
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"data": map[string]any{"items": items}})
			}))
			defer srv.Close()
			client := New(0)
			status, found, err := client.FindH3TaskStatus(context.Background(), srv.URL, "admin", "resp_Abc123", 4, "native1", "relay1")
			if err != nil || !found || status != "SUCCESS" {
				t.Fatalf("status=%q found=%v err=%v", status, found, err)
			}
			bill, found, err := client.FindH3Bill(context.Background(), srv.URL, "admin", "/api/log/", "native1", "relay1", 4)
			if err != nil || found != settled || (found && (bill.ID != "124" || bill.FinalQuota != 60000 || bill.Status != "SUCCESS")) || taskQueries != 2 {
				t.Fatalf("bill=%+v found=%v err=%v taskQueries=%d", bill, found, err, taskQueries)
			}
		})
	}
}

func TestH3ResponsesTaskUsesCanonicalNativeLookup(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer admin" || r.Header.Get("X-Request-ID") != "relay1" {
			t.Error("missing native lookup authentication or trace correlation")
		}
		switch r.URL.Path {
		case "/api/task":
			if r.URL.Query().Get("task_id") != "task_Abc123" {
				t.Errorf("native task lookup = %q, want task_Abc123", r.URL.Query().Get("task_id"))
			}
			_, _ = w.Write([]byte(`{"success":true,"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","quota":120000,"admin_info":{"request_id":"native1","billing_settled":true}}]}}`))
		case "/api/log/":
			if r.URL.Query().Get("request_id") != "native1" {
				t.Error("native bill lookup must retain the original request identity")
			}
			_, _ = w.Write([]byte(`{"success":true,"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":120000,"other":{"is_task":true,"task_id":"task_Abc123"}}]}}`))
		default:
			t.Errorf("unexpected native lookup path %q", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	client := New(0)
	status, found, err := client.FindH3TaskStatus(context.Background(), srv.URL, "admin", "resp_Abc123", 4, "native1", "relay1")
	if err != nil || !found || status != "SUCCESS" {
		t.Fatalf("Responses task status=%q found=%v err=%v", status, found, err)
	}
	bill, found, err := client.FindH3Bill(context.Background(), srv.URL, "admin", "/api/log/", "native1", "relay1", 4)
	if err != nil || !found || bill.ID != "124" || bill.FinalQuota != 120000 {
		t.Fatalf("Responses bill=%+v found=%v err=%v", bill, found, err)
	}
}

func TestH3ResponsesTaskRequiresExactOwnedCorrelation(t *testing.T) {
	for _, tc := range []struct {
		name, body     string
		status         string
		found, wantErr bool
	}{
		{"success", `{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, "SUCCESS", true, false},
		{"failure", `{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"FAILURE","admin_info":{"request_id":"native1"}}]}}`, "FAILURE", true, false},
		{"wrong owner", `{"data":{"items":[{"task_id":"task_Abc123","user_id":5,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, "", false, false},
		{"wrong request", `{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"other"}}]}}`, "", false, false},
		{"missing request", `{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS"}]}}`, "", false, false},
		{"wrong task", `{"data":{"items":[{"task_id":"task_Other123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, "", false, false},
		{"response identity is not a native task", `{"data":{"items":[{"task_id":"resp_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, "", false, false},
		{"duplicate", `{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}},{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, "", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("task_id") != "task_Abc123" {
					t.Error("Responses lookup did not use its canonical native task identity")
				}
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()
			status, found, err := New(0).FindH3TaskStatus(context.Background(), srv.URL, "admin", "resp_Abc123", 4, "native1", "relay1")
			if found != tc.found || status != tc.status || (err != nil) != tc.wantErr {
				t.Fatalf("status=%q found=%v err=%v", status, found, err)
			}
		})
	}
}

func TestH3ResponsesTaskRejectsMalformedIdentity(t *testing.T) {
	for _, tc := range []struct{ name, taskID, nativeRequestID string }{
		{"empty suffix", "resp_", "native1"},
		{"nested response prefix", "resp_resp_Abc123", "native1"},
		{"nested task prefix", "resp_task_Abc123", "native1"},
		{"path suffix", "resp_Abc/123", "native1"},
		{"escaped path suffix", "resp_Abc%2F123", "native1"},
		{"query suffix", "resp_Abc?user_id=5", "native1"},
		{"whitespace suffix", "resp_ Abc123", "native1"},
		{"control suffix", "resp_Abc\n123", "native1"},
		{"missing native request", "resp_Abc123", ""},
		{"blank native request", "resp_Abc123", " "},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				t.Error("malformed Responses identity must not reach the native task lookup")
				_, _ = w.Write([]byte(`{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`))
			}))
			defer srv.Close()
			status, found, err := New(0).FindH3TaskStatus(context.Background(), srv.URL, "admin", tc.taskID, 4, tc.nativeRequestID, "relay1")
			if err != nil || found || status != "" {
				t.Fatalf("status=%q found=%v err=%v", status, found, err)
			}
		})
	}
}

func TestH3TaskPreservesNonResponsesIdentity(t *testing.T) {
	for _, taskID := range []string{"task_Abc123", "RESP_Abc123", "Resp_Abc123", "response_Abc123", "xresp_Abc123", "resp-Abc123", " resp_Abc123", "resp"} {
		t.Run(taskID, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("task_id") != taskID {
					t.Error("non-Responses task identity was changed")
				}
				_, _ = w.Write([]byte(`{"data":{"items":[{"task_id":"task_Abc123","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`))
			}))
			defer srv.Close()
			_, found, err := New(0).FindH3TaskStatus(context.Background(), srv.URL, "admin", taskID, 4, "native1", "relay1")
			if err != nil || found != (taskID == "task_Abc123") {
				t.Fatalf("found=%v err=%v", found, err)
			}
		})
	}
}

func TestH3TaskRequiresExactOwnedCorrelation(t *testing.T) {
	for _, tc := range []struct {
		name, body     string
		found, wantErr bool
	}{
		{"success", `{"success":true,"data":{"items":[{"task_id":"task1","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, true, false},
		{"failed", `{"success":true,"data":{"items":[{"task_id":"task1","user_id":4,"status":"FAILURE","admin_info":{"request_id":"native1"}}]}}`, true, false},
		{"other owner", `{"success":true,"data":{"items":[{"task_id":"task1","user_id":5,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, false, false},
		{"other correlation", `{"success":true,"data":{"items":[{"task_id":"task1","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"other"}}]}}`, false, false},
		{"other task", `{"success":true,"data":{"items":[{"task_id":"other","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, false, false},
		{"business error", `{"success":false,"message":"unavailable"}`, false, true},
		{"duplicate", `{"success":true,"data":{"items":[{"task_id":"task1","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}},{"task_id":"task1","user_id":4,"status":"SUCCESS","admin_info":{"request_id":"native1"}}]}}`, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/task" || r.URL.Query().Get("task_id") != "task1" || r.Header.Get("Authorization") != "Bearer admin" {
					t.Error("wrong task request")
				}
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()
			_, found, err := New(0).FindH3TaskStatus(context.Background(), srv.URL, "admin", "task1", 4, "native1", "relay1")
			if found != tc.found || (err != nil) != tc.wantErr {
				t.Fatalf("found=%v err=%v", found, err)
			}
		})
	}
}

func TestH3BillRequiresUniqueOwnedConsumption(t *testing.T) {
	for _, tc := range []struct {
		name, body     string
		found, wantErr bool
	}{
		{"historical missing task metadata stays pending", `{"success":true,"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":120000}]}}`, false, false},
		{"wrong owner", `{"success":true,"data":{"items":[{"id":124,"request_id":"native1","user_id":5,"type":2,"quota":120000}]}}`, false, false},
		{"error log", `{"success":true,"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":5,"quota":0}]}}`, false, false},
		{"wrong request", `{"success":true,"data":{"items":[{"id":124,"request_id":"other","user_id":4,"type":2,"quota":120000}]}}`, false, false},
		{"business failure", `{"success":false,"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":120000}]}}`, false, true},
		{"ambiguous", `{"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":120000},{"id":125,"request_id":"native1","user_id":4,"type":2,"quota":120000}]}}`, false, true},
		{"negative", `{"data":{"items":[{"id":124,"request_id":"native1","user_id":4,"type":2,"quota":-1}]}}`, false, true},
		{"missing identity", `{"data":{"items":[{"request_id":"native1","user_id":4,"type":2,"quota":120000}]}}`, false, true},
		{"invalid items", `{"data":{}}`, false, true},
		{"invalid envelope", `{}`, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(tc.body)) }))
			defer srv.Close()
			_, found, err := New(0).FindH3Bill(context.Background(), srv.URL, "admin", "/api/log/", "native1", "relay1", 4)
			if found != tc.found || (err != nil) != tc.wantErr {
				t.Fatalf("found=%v err=%v", found, err)
			}
		})
	}
}
