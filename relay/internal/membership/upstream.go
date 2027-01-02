package membership

import (
	"bytes"
	"context"

	"encoding/json"
	"fmt"
	"io"
	"net/http"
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
	if id, ok := ctx.Value(partnerRequestID{}).(string); ok {
		r.Header.Set("X-Request-ID", id)
	}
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
	defer func() { _ = resp.Body.Close() }()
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
		UserID                   int64  `json:"user_id"`
		APIKeyID                 int64  `json:"api_key_id"`
		Model                    string `json:"model"`
		Path                     string `json:"path"`
		SubscriptionCycleEnabled bool   `json:"subscription_cycle_enabled"`
	}
	if !decodeInput(w, r, &claim) {
		return
	}
	if claim.UserID <= 0 || claim.APIKeyID <= 0 {
		writeError(w, http.StatusBadRequest, "MEMBERSHIP_INVALID_IDENTITY")
		return
	}
	decision := r.URL.Path == "/internal/membership/media-decision"
	if decision && (len(claim.Model) == 0 || len(claim.Model) > 200 || len(claim.Path) == 0 || len(claim.Path) > 200) ||
		!decision && (claim.Model != "" || claim.Path != "") {
		writeError(w, http.StatusBadRequest, "MEMBERSHIP_INVALID_INPUT")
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
			if s.subscriptionGroup(*key.GroupID) {
				legacyImage := *key.GroupID == s.cfg.SubscriptionImageGroupID
				newAPIMedia := s.subscriptionNewAPIGroup(*key.GroupID)
				if legacyImage || newAPIMedia {
					var linked bool
					if err := s.cfg.Pool.QueryRow(r.Context(), `SELECT EXISTS (
						SELECT 1 FROM cheapbuddy_integration.partner_bindings AS binding
						JOIN cheapbuddy_integration.partner_key_refs AS ref ON ref.binding_id = binding.id
						WHERE binding.environment = $1 AND binding.user_id = $2 AND ref.native_id = $3
						AND ref.group_id = $4 AND ref.purpose = 'subscription' AND ref.enabled
					)`, s.cfg.Environment, claim.UserID, claim.APIKeyID, *key.GroupID).Scan(&linked); err != nil {
						writeUpstreamError(w, unavailable())
						return
					}
					if linked {
						if decision {
							s.writeSubscriptionMediaDecision(w, claim.Model, claim.Path, legacyImage, newAPIMedia && claim.SubscriptionCycleEnabled)
							return
						}
						w.WriteHeader(http.StatusAccepted)
						return
					}
				}
				writeError(w, http.StatusForbidden, "MEMBERSHIP_TEXT_ONLY")
				return
			}
			if decision {
				writeJSON(w, http.StatusOK, map[string]string{"billing_mode": "wallet"})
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

func (s *server) writeSubscriptionMediaDecision(w http.ResponseWriter, model, path string, legacyImage, newAPIMedia bool) {
	image := model == "gpt-image-2.6" && path == "/v1/images/generations"
	video := model == "MiniMax-H3" && path == "/v1/videos"
	switch {
	case (image || video) && newAPIMedia:
		writeJSON(w, http.StatusOK, map[string]string{"billing_mode": "subscription_newapi"})
	case image && legacyImage:
		writeJSON(w, http.StatusOK, map[string]string{"billing_mode": "native"})
	default:
		writeError(w, http.StatusForbidden, "MEMBERSHIP_MEDIA_NOT_ALLOWED")
	}
}
