package upstream

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"
)

func taskLogInfo(row map[string]any) (map[string]any, error) {
	switch other := row["other"].(type) {
	case nil:
		return nil, nil
	case string:
		if strings.TrimSpace(other) == "" {
			return nil, nil
		}
		var info map[string]any
		if err := json.Unmarshal([]byte(other), &info); err != nil {
			return nil, fmt.Errorf("invalid task bill metadata")
		}
		return info, nil
	case map[string]any:
		return other, nil
	default:
		return nil, fmt.Errorf("invalid task bill metadata")
	}
}

// A request-correlated consumption receipt is not the final cost of an async task.
// The native gateway records later adjustments separately, so resolve the exact
// task and retain the original receipt ID for Relay's idempotent settlement.
func (c *Client) resolveTaskBill(ctx context.Context, baseURL, adminToken, nativeRequestID, requestID string, row map[string]any, bill Bill) (Bill, bool, error) {
	info, err := taskLogInfo(row)
	if err != nil {
		return Bill{}, false, err
	}
	taskID := nestedString(info, "task_id")
	if taskID == "" && info["is_task"] != true {
		return Bill{}, false, nil
	}
	userID := nestedInt(row, "user_id")
	if taskID == "" || userID <= 0 || nativeRequestID == "" || nestedString(row, "request_id") != nativeRequestID {
		return Bill{}, false, fmt.Errorf("incomplete task bill correlation")
	}
	payload, err := c.rawGetJSON(ctx, baseURL+"/api/task?task_id="+url.QueryEscape(taskID)+"&p=1&page_size=20", adminToken, requestID)
	if err != nil {
		return Bill{}, false, err
	}
	data, ok := dataOf(payload).(map[string]any)
	if !ok {
		return Bill{}, false, fmt.Errorf("invalid task bill envelope")
	}
	items, ok := data["items"].([]any)
	if !ok {
		return Bill{}, false, fmt.Errorf("invalid task bill items")
	}
	var matched map[string]any
	for _, item := range items {
		task, ok := item.(map[string]any)
		if !ok || nestedString(task, "task_id") != taskID || nestedInt(task, "user_id") != userID {
			continue
		}
		admin, _ := task["admin_info"].(map[string]any)
		if nestedString(admin, "request_id") != nativeRequestID {
			continue
		}
		if matched != nil {
			return Bill{}, false, fmt.Errorf("ambiguous task bill correlation")
		}
		matched = task
	}
	if matched == nil {
		return Bill{}, false, nil
	}
	status := strings.ToUpper(strings.TrimSpace(nestedString(matched, "status")))
	if status != "SUCCESS" && status != "FAILURE" {
		return Bill{}, false, nil
	}
	admin, _ := matched["admin_info"].(map[string]any)
	if admin["billing_settled"] != true {
		return Bill{}, false, nil
	}
	quota, valid := taskQuota(matched["quota"])
	if !valid {
		return Bill{}, false, fmt.Errorf("invalid final task quota")
	}
	if status == "FAILURE" && quota != 0 {
		return Bill{}, false, nil
	}
	bill.FinalQuota, bill.Status = quota, status
	return bill, true, nil
}

// Unlike numeric (used for positive IDs), a final quota may legitimately be zero.
func taskQuota(value any) (int64, bool) {
	switch n := value.(type) {
	case float64:
		if math.IsNaN(n) || math.IsInf(n, 0) || n < 0 || n > 1<<53-1 || math.Trunc(n) != n {
			return 0, false
		}
		return int64(n), true
	case json.Number:
		quota, err := n.Int64()
		return quota, err == nil && quota >= 0
	case string:
		quota, err := strconv.ParseInt(n, 10, 64)
		return quota, err == nil && quota >= 0
	default:
		return 0, false
	}
}

func taskConsumptionRow(payload any, requestID string) (map[string]any, error) {
	object, _ := payload.(map[string]any)
	data, _ := dataOf(object).(map[string]any)
	items, _ := data["items"].([]any)
	var candidate map[string]any
	consumptions := 0
	for _, item := range items {
		row, ok := item.(map[string]any)
		if !ok || nestedString(row, "request_id") != requestID || nestedInt(row, "type") != 2 {
			continue
		}
		consumptions++
		info, err := taskLogInfo(row)
		if err != nil {
			return nil, err
		}
		if nestedString(info, "task_id") == "" && info["is_task"] != true {
			continue
		}
		if candidate != nil {
			return nil, fmt.Errorf("ambiguous task consumption")
		}
		candidate = row
	}
	if candidate != nil && consumptions != 1 {
		return nil, fmt.Errorf("ambiguous task consumption")
	}
	return candidate, nil
}
