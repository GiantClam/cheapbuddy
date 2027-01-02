package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// Media rights come from the customer's group, independently of which models
// the Sub2API text providers can list. Check before shadow mapping or funds.
func (s *Server) authorizeMediaModel(w http.ResponseWriter, r *http.Request, model, apiKey, requestID string) bool {
	if !s.Config.EnforceMediaModelPermissions {
		return true
	}
	return s.checkCustomerMediaModel(w, r, model, apiKey, requestID)
}

func (s *Server) checkCustomerMediaModel(w http.ResponseWriter, r *http.Request, model, apiKey, requestID string) bool {
	allowedModels, status, err := s.customerMediaPermissions(r, apiKey, requestID, []string{model})
	if err != nil {
		writeMediaModelCatalogError(w, status)
		return false
	}
	if _, allowed := allowedModels[model]; !allowed {
		writeError(w, http.StatusForbidden, "permission_error", "This API key cannot access this media model")
		return false
	}
	return true
}

func (s *Server) customerMediaPermissions(r *http.Request, apiKey, requestID string, models []string) (map[string]struct{}, int, error) {
	body, err := json.Marshal(map[string]any{"api_key": apiKey, "models": models})
	if err != nil {
		return nil, http.StatusBadGateway, err
	}
	ctx, cancel := context.WithTimeout(r.Context(), s.Config.Sub2APITimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(s.Config.BillingBaseURL(), "/")+"/api/internal/cheapbuddy/media-model-permissions", bytes.NewReader(body))
	if err != nil {
		return nil, http.StatusBadGateway, err
	}
	request.Header.Set("Authorization", "Bearer "+s.Config.RelayServiceToken)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", requestID)
	transport := s.Transport
	if transport == nil {
		transport = http.DefaultTransport
	}
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return nil, http.StatusBadGateway, fmt.Errorf("media permission lookup unavailable")
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, response.StatusCode, fmt.Errorf("media permission lookup rejected")
	}
	var payload struct {
		Models []string `json:"models"`
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 16385))
	if err != nil || len(data) > 16384 || json.Unmarshal(data, &payload) != nil || payload.Models == nil {
		return nil, http.StatusBadGateway, fmt.Errorf("invalid media permission response")
	}
	requested := make(map[string]struct{}, len(models))
	for _, id := range models {
		requested[id] = struct{}{}
	}
	allowed := make(map[string]struct{}, len(payload.Models))
	for _, id := range payload.Models {
		if _, ok := requested[id]; !ok {
			return nil, http.StatusBadGateway, fmt.Errorf("unexpected media permission response")
		}
		allowed[id] = struct{}{}
	}
	return allowed, http.StatusOK, nil
}

func writeMediaModelCatalogError(w http.ResponseWriter, status int) {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusTooManyRequests:
	default:
		status = http.StatusBadGateway
	}
	writeModelCatalogError(w, status)
}

// Alias expansion may add rows after merging catalogs. Keep text aliases while
// requiring an exact group permission for every media row and media alias.
func (s *Server) filterUnauthorizedMediaModels(rows []any, sourceIDs map[string]struct{}) []any {
	filtered := make([]any, 0, len(rows))
	for _, row := range rows {
		item, ok := row.(map[string]any)
		if !ok {
			continue
		}
		id, _ := item["id"].(string)
		_, verified := s.Config.VerifiedMediaModels[id]
		if verified || isKnownMediaModelID(id) || hasMediaModelClassification(item) {
			if _, allowed := sourceIDs[id]; !allowed {
				continue
			}
		}
		filtered = append(filtered, row)
	}
	return filtered
}
