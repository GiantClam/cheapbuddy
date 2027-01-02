package app

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"

	"github.com/cheapbuddy/relay/internal/upstream"
)

const subscriptionImageModel = "gpt-image-2.6"

func (s *Server) membershipMediaStatus(ctx context.Context, identity upstream.Identity, requestID string) int {
	ctx, cancel := context.WithTimeout(ctx, s.Config.Sub2APITimeout)
	defer cancel()
	// During the pilot, leave unrelated users on the existing media policy.
	// Never infer eligibility from missing key refs during a change of group.
	if s.Config.MembershipPartnerOnly {
		var linked bool
		if s.Store == nil || s.Store.Pool == nil || s.Store.Pool.QueryRow(ctx,
			"SELECT EXISTS(SELECT 1 FROM cheapbuddy_integration.partner_bindings WHERE user_id=$1)",
			identity.UserID).Scan(&linked) != nil {
			return http.StatusBadGateway
		}
		if !linked {
			return http.StatusNoContent
		}
	}
	body, err := json.Marshal(identity)
	if err != nil {
		return http.StatusBadGateway
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, s.Config.MembershipInternalURL+"/internal/membership/media-authorization", bytes.NewReader(body))
	if err != nil {
		return http.StatusBadGateway
	}
	request.Header.Set("Authorization", "Bearer "+s.Config.MembershipMediaToken)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", requestID)
	client := http.Client{
		Transport: s.Transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	response, err := client.Do(request)
	if err != nil {
		return http.StatusBadGateway
	}
	defer response.Body.Close()
	return response.StatusCode
}

func writeMembershipMediaUnavailable(w http.ResponseWriter) {
	writeError(w, http.StatusBadGateway, "upstream_error", "Could not verify media submission authorization")
}
