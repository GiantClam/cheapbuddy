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

// FindImageBill accepts only one synchronous consumption receipt belonging to
// the exact persisted request and shadow owner. A zero quota is a valid final
// image charge; async task reservations are not final image receipts.
func (c *Client) FindImageBill(ctx context.Context, baseURL, adminToken, logPath, nativeRequestID, requestID string, userID int64) (Bill, bool, error) {
	if nativeRequestID == "" || userID <= 0 {
		return Bill{}, false, nil
	}
	payload, err := c.rawGetJSON(ctx, baseURL+logPath+"?request_id="+url.QueryEscape(nativeRequestID), adminToken, requestID)
	if err != nil {
		return Bill{}, false, err
	}
	data, ok := dataOf(payload).(map[string]any)
	if !ok {
		return Bill{}, false, fmt.Errorf("invalid image bill envelope")
	}
	items, ok := data["items"].([]any)
	if !ok {
		return Bill{}, false, fmt.Errorf("invalid image bill items")
	}
	var bill Bill
	found := false
	for _, item := range items {
		row, ok := item.(map[string]any)
		if !ok || nestedString(row, "request_id") != nativeRequestID || nestedInt(row, "user_id") != userID || nestedInt(row, "type") != 2 {
			continue
		}
		if found {
			return Bill{}, false, fmt.Errorf("ambiguous image bill correlation")
		}
		var other map[string]any
		switch value := row["other"].(type) {
		case string:
			if strings.TrimSpace(value) != "" {
				if err := json.Unmarshal([]byte(value), &other); err != nil {
					return Bill{}, false, fmt.Errorf("invalid image bill metadata")
				}
			}
		case map[string]any:
			other = value
		case nil:
		default:
			return Bill{}, false, fmt.Errorf("invalid image bill metadata")
		}
		if other["is_task"] == true || nestedString(other, "task_id") != "" {
			return Bill{}, false, fmt.Errorf("async reservation is not a final synchronous image bill")
		}
		quota, valid := imageFinalQuota(row["quota"])
		id, idValid := numeric(row["id"])
		if !valid || !idValid {
			return Bill{}, false, fmt.Errorf("invalid final image bill")
		}
		bill = Bill{ID: strconv.FormatInt(id, 10), FinalQuota: quota, Status: nestedString(row, "status")}
		found = true
	}
	return bill, found, nil
}

func imageFinalQuota(value any) (int64, bool) {
	switch v := value.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 1<<53-1 || math.Trunc(v) != v {
			return 0, false
		}
		return int64(v), true
	case json.Number:
		n, err := v.Int64()
		return n, err == nil && n >= 0
	case string:
		n, err := strconv.ParseInt(v, 10, 64)
		return n, err == nil && n >= 0
	default:
		return 0, false
	}
}
