package membership

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
)

// Sub2API's MCP catalog uses JSON safe integers for resource IDs.
const partnerMaxMCPID = 1<<53 - 1

var partnerBearerValue = regexp.MustCompile(`^[A-Za-z0-9._~+/-]+=*$`)

func (s *server) partnerProfile(ctx context.Context, token string) (int64, error) {
	if len(token) > 8192 || !partnerBearerValue.MatchString(token) || token == s.cfg.AdminKey {
		return 0, errPartnerConsent
	}
	data, err := s.partnerUserTool(ctx, token, "user_get_profile", map[string]any{})
	if err != nil {
		return 0, err
	}
	var profile struct {
		ID        *int64  `json:"id"`
		UserID    *int64  `json:"user_id"`
		Role      string  `json:"role"`
		Status    string  `json:"status"`
		DeletedAt *string `json:"deleted_at"`
	}
	if json.Unmarshal(data, &profile) != nil {
		return 0, errPartnerIdentity
	}
	id := profile.ID
	if id == nil {
		id = profile.UserID
	}
	if id == nil || *id <= 0 || *id > partnerMaxMCPID || profile.UserID != nil && *id != *profile.UserID {
		return 0, errPartnerIdentity
	}
	if profile.Role != "user" || profile.Status != "active" || profile.DeletedAt != nil {
		return 0, errPartnerConsent
	}
	return *id, nil
}

// The native endpoint is stateless and returns JSON. Each request is an
// independent tools/call, with both accepted media types required by MCP.
func (s *server) partnerUserTool(ctx context.Context, token, name string, args map[string]any) (json.RawMessage, error) {
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": name, "arguments": args},
	})
	if err != nil {
		return nil, errPartnerIdentity
	}
	req, err := http.NewRequestWithContext(ctx, "POST", s.cfg.Sub2APIURL+"/api/v1/mcp", bytes.NewReader(body))
	if err != nil {
		return nil, errPartnerNativeUnavailable
	}
	req.GetBody = nil
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("MCP-Protocol-Version", "2025-06-18")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, errPartnerNativeUnavailable
	}
	defer func() { _ = resp.Body.Close() }()
	if err := partnerToolStatus(resp.StatusCode); err != nil {
		return nil, err
	}
	const limit = 2 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(raw) > limit {
		return nil, errPartnerNativeUnavailable
	}
	return partnerToolResult(raw)
}

func partnerToolStatus(status int) error {
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return errPartnerConsent
	case status == http.StatusTooManyRequests || status == http.StatusRequestTimeout || status >= 500:
		return errPartnerNativeUnavailable
	case status < 200 || status >= 300:
		return errPartnerIdentity
	}
	return nil
}

func partnerToolResult(raw []byte) (json.RawMessage, error) {
	var rpc struct {
		JSONRPC string `json:"jsonrpc"`
		ID      int    `json:"id"`
		Error   *struct {
			Code int `json:"code"`
		} `json:"error"`
		Result struct {
			IsError bool `json:"isError"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"result"`
	}
	if json.Unmarshal(raw, &rpc) != nil || rpc.JSONRPC != "2.0" || rpc.ID != 1 {
		return nil, errPartnerIdentity
	}
	if rpc.Error != nil {
		// The native tool catalog omits writes for read-only grants.
		if rpc.Error.Code == -32602 {
			return nil, errPartnerConsent
		}
		return nil, errPartnerNativeUnavailable
	}
	var tool struct {
		Status int `json:"http_status"`
		Result struct {
			Code *int            `json:"code"`
			Data json.RawMessage `json:"data"`
		} `json:"result"`
	}
	content := rpc.Result.Content
	if len(content) != 1 || content[0].Type != "text" || json.Unmarshal([]byte(content[0].Text), &tool) != nil {
		return nil, errPartnerIdentity
	}
	if err := partnerToolStatus(tool.Status); err != nil {
		return nil, err
	}
	if rpc.Result.IsError || tool.Result.Code == nil || *tool.Result.Code != 0 || len(tool.Result.Data) == 0 || bytes.Equal(tool.Result.Data, []byte("null")) {
		return nil, errPartnerIdentity
	}
	return tool.Result.Data, nil
}
