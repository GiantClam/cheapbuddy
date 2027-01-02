package app

import (
	"encoding/json"
	"io"
	"net/http"
)

func writeModelCatalogError(w http.ResponseWriter, status int) {
	switch status {
	case http.StatusUnauthorized:
		writeError(w, status, "authentication_error", "Invalid API key")
	case http.StatusPaymentRequired:
		writeJSON(w, status, insufficientBalanceErrorPayload())
	case http.StatusForbidden:
		writeError(w, status, "permission_error", "This API key cannot access a model group. Check its group and account permissions")
	case http.StatusTooManyRequests:
		w.Header().Set("Retry-After", "60")
		writeError(w, status, "rate_limit_error", "Model catalog rate limit exceeded")
	default:
		writeError(w, status, "upstream_error", "Model list unavailable")
	}
}

func hasCatalogInsufficientBalanceCode(body io.Reader) bool {
	const maxErrorBody = 64 << 10
	data, err := io.ReadAll(io.LimitReader(body, maxErrorBody+1))
	if err != nil || len(data) > maxErrorBody {
		return false
	}
	var payload struct {
		Code  string `json:"code"`
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if json.Unmarshal(data, &payload) != nil {
		return false
	}
	if payload.Code != "" {
		return payload.Code == insufficientBalanceCode
	}
	return payload.Error.Code == insufficientBalanceCode
}
