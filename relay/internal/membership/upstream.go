package membership

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/mail"
)

type upstreamError struct {
	status int
	code   string
}

func unavailable() *upstreamError {
	return &upstreamError{http.StatusBadGateway, "MEMBERSHIP_UPSTREAM_UNAVAILABLE"}
}

func writeUpstreamError(w http.ResponseWriter, err *upstreamError) {
	writeError(w, err.status, err.code)
}

func (s *server) request(ctx context.Context, method, endpoint, authHeader, auth, key string, input any) ([]byte, int, error) {
	var reader io.Reader
	if input != nil {
		payload, err := json.Marshal(input)
		if err != nil {
			return nil, 0, err
		}
		reader = bytes.NewReader(payload)
	}
	r, err := http.NewRequestWithContext(ctx, method, endpoint, reader)
	if err != nil {
		return nil, 0, err
	}
	r.Header.Set(authHeader, auth)
	r.Header.Set("Accept", "application/json")
	if input != nil {
		r.Header.Set("Content-Type", "application/json")
		// A request with Idempotency-Key and GetBody can be retried by Go's
		// transport. Replays belong to the caller after checking native state.
		r.GetBody = nil
	}
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	resp, err := s.client.Do(r)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	const limit = 2 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(data) > limit {
		return nil, resp.StatusCode, fmt.Errorf("invalid upstream body")
	}
	return data, resp.StatusCode, nil
}

func (s *server) admin(ctx context.Context, key, method, path, idempotencyKey string, input, output any) *upstreamError {
	raw, status, err := s.request(ctx, method, s.cfg.Sub2APIURL+"/api/v1/admin"+path, "x-api-key", key, idempotencyKey, input)
	if err != nil {
		return unavailable()
	}
	var envelope struct {
		Code   *int            `json:"code"`
		Reason string          `json:"reason"`
		Data   json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return unavailable()
	}
	if status < 200 || status >= 300 {
		switch status {
		case http.StatusBadRequest, http.StatusNotFound, http.StatusConflict, http.StatusTooManyRequests:
			code := "MEMBERSHIP_PROVIDER_REJECTED"
			if reasonCode.MatchString(envelope.Reason) {
				code = envelope.Reason
			}
			return &upstreamError{status, code}
		default:
			return unavailable()
		}
	}
	if envelope.Code == nil || *envelope.Code != 0 || (output != nil && (len(envelope.Data) == 0 || bytes.Equal(envelope.Data, []byte("null")) || json.Unmarshal(envelope.Data, output) != nil)) {
		return unavailable()
	}
	return nil
}

type binding struct {
	AccountID     string `json:"account_id"`
	UserID        int64  `json:"user_id"`
	Version       string `json:"binding_version"`
	VerifiedEmail string `json:"verified_email"`
}

func (s *server) accountBinding(w http.ResponseWriter, r *http.Request) (binding, bool) {
	var b binding
	account := r.PathValue("account")
	if !identifier.MatchString(account) {
		writeError(w, http.StatusBadRequest, "MEMBERSHIP_INVALID_ACCOUNT")
		return b, false
	}
	raw, status, err := s.request(r.Context(), "GET", s.cfg.BindingURL+"/internal/cheapbuddy-membership/bindings/"+account, "Authorization", "Bearer "+s.cfg.BindingToken, "", nil)
	if err == nil && status == http.StatusNotFound {
		writeError(w, http.StatusForbidden, "MEMBERSHIP_BINDING_UNVERIFIED")
		return b, false
	}
	if err != nil || status != http.StatusOK || json.Unmarshal(raw, &b) != nil || b.AccountID != account || b.UserID < 0 || (b.UserID > 0 && !identifier.MatchString(b.Version)) {
		writeUpstreamError(w, unavailable())
		return binding{}, false
	}
	return b, true
}

type accountResult struct {
	UserID int64  `json:"user_id"`
	Status string `json:"status"`
}

func (s *server) provision(w http.ResponseWriter, r *http.Request) {
	if s.cfg.ProvisionAdminKey == "" {
		writeError(w, http.StatusServiceUnavailable, "MEMBERSHIP_PROVISION_UNAVAILABLE")
		return
	}
	if !decodeInput(w, r, &struct{}{}) {
		return
	}
	b, ok := s.accountBinding(w, r)
	if !ok {
		return
	}
	if b.UserID > 0 {
		writeError(w, http.StatusConflict, "MEMBERSHIP_ACCOUNT_ALREADY_BOUND")
		return
	}
	address, err := mail.ParseAddress(b.VerifiedEmail)
	if err != nil || address.Address != b.VerifiedEmail || address.Name != "" || len(b.VerifiedEmail) > 254 {
		writeError(w, http.StatusForbidden, "MEMBERSHIP_EMAIL_UNVERIFIED")
		return
	}
	var initialSecret [24]byte
	if _, err := rand.Read(initialSecret[:]); err != nil {
		writeUpstreamError(w, unavailable())
		return
	}
	input := map[string]string{"email": b.VerifiedEmail, "role": "user", "password": base64.RawURLEncoding.EncodeToString(initialSecret[:])}
	var result struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
		Role   string `json:"role"`
	}
	if err := s.admin(r.Context(), s.cfg.ProvisionAdminKey, "POST", "/users", "", input, &result); err != nil {
		writeUpstreamError(w, err)
		return
	}
	if result.ID <= 0 || result.Status != "active" || result.Role != "user" {
		writeUpstreamError(w, unavailable())
		return
	}
	writeJSON(w, http.StatusCreated, accountResult{result.ID, result.Status})
}

type keyMetadata struct {
	ID      int64  `json:"id"`
	UserID  int64  `json:"user_id"`
	GroupID *int64 `json:"group_id"`
}

type pageResult[T any] struct {
	Items []T  `json:"items"`
	Page  int  `json:"page"`
	Pages int  `json:"pages"`
	Total *int `json:"total"`
}

func (s *server) authorizeMedia(w http.ResponseWriter, r *http.Request) {
	var claim struct {
		UserID   int64 `json:"user_id"`
		APIKeyID int64 `json:"api_key_id"`
	}
	if !decodeInput(w, r, &claim) {
		return
	}
	if claim.UserID <= 0 || claim.APIKeyID <= 0 {
		writeError(w, http.StatusBadRequest, "MEMBERSHIP_INVALID_IDENTITY")
		return
	}
	for page := 1; page <= 20; page++ {
		var result pageResult[keyMetadata]
		path := fmt.Sprintf("/users/%d/api-keys?page=%d&page_size=100", claim.UserID, page)
		if err := s.admin(r.Context(), s.cfg.MediaAdminKey, "GET", path, "", nil, &result); err != nil || result.Page != page || result.Pages < page {
			writeUpstreamError(w, unavailable())
			return
		}
		for _, key := range result.Items {
			if key.ID != claim.APIKeyID {
				continue
			}
			if key.UserID != claim.UserID || key.GroupID == nil || *key.GroupID <= 0 {
				writeUpstreamError(w, unavailable())
				return
			}
			if *key.GroupID == s.cfg.StandardGroupID || *key.GroupID == s.cfg.ProGroupID {
				writeError(w, http.StatusForbidden, "MEMBERSHIP_TEXT_ONLY")
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if result.Pages == page {
			break
		}
	}
	writeError(w, http.StatusBadGateway, "MEMBERSHIP_KEY_GROUP_UNKNOWN")
}
