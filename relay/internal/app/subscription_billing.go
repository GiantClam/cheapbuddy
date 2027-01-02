package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

const subscriptionVideoModel = "MiniMax-H3"

func subscriptionMediaSubmitPath(model string) string {
	switch model {
	case subscriptionImageModel:
		return "/v1/images/generations"
	case subscriptionVideoModel:
		return "/v1/videos"
	default:
		return ""
	}
}

func subscriptionNewAPIPriceConfigured(cfg config.Config, model string) bool {
	return mediaModelConfigured(cfg, model) && mediaBillingMode(cfg, model) == "paid" &&
		cfg.ReservationQuotaByModel[model] > 0 && cfg.MediaMultiplierByModel[model] > 0
}

func (s *Server) mediaDecision(ctx context.Context, identity upstream.Identity, model, path, requestID string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, s.Config.Sub2APITimeout)
	defer cancel()
	return s.Upstream.MediaDecision(ctx, s.Config.MembershipInternalURL, s.Config.MembershipMediaToken, requestID, identity, model, path)
}

func (s *Server) subscriptionMediaDecision(w http.ResponseWriter, r *http.Request, identity upstream.Identity, model, apiKey, requestID string) (store.MediaBillingMode, bool) {
	membershipStatus := s.membershipMediaStatus(r.Context(), identity, requestID)
	switch membershipStatus {
	case http.StatusAccepted:
		if !s.Config.EnforceMediaModelPermissions && !s.checkCustomerMediaModel(w, r, model, apiKey, requestID) {
			return "", false
		}
	case http.StatusNoContent:
	case http.StatusForbidden:
		writeError(w, http.StatusForbidden, "permission_error", "This API key cannot submit this media request")
		return "", false
	default:
		writeMembershipMediaUnavailable(w)
		return "", false
	}
	decision, err := s.mediaDecision(r.Context(), identity, model, r.URL.Path, requestID)
	var status *upstream.HTTPStatusError
	switch {
	case errors.As(err, &status) && status.StatusCode == http.StatusForbidden:
		writeError(w, http.StatusForbidden, "permission_error", "This API key cannot submit this media request")
	case err != nil:
		writeMembershipMediaUnavailable(w)
	case membershipStatus == http.StatusAccepted && decision == "native" && model == subscriptionImageModel && r.URL.Path == "/v1/images/generations":
		s.proxy(w, r, s.Config.Sub2APIURL, apiKey, requestID, nil)
	case membershipStatus == http.StatusAccepted && decision == string(store.MediaBillingSubscriptionNewAPI),
		membershipStatus == http.StatusNoContent && decision == string(store.MediaBillingWallet):
		return store.MediaBillingMode(decision), true
	case membershipStatus == http.StatusAccepted && decision == string(store.MediaBillingWallet):
		writeError(w, http.StatusForbidden, "permission_error", "This API key cannot use wallet media billing")
	default:
		writeMembershipMediaUnavailable(w)
	}
	return "", false
}

// Only the supported image and video routes are advertised to plan keys.
// The shared NewAPI catalog may include other wallet models.
func (s *Server) subscriptionCatalogModels(r *http.Request, identity upstream.Identity, apiKey, requestID string, acl map[string]struct{}) (map[string]struct{}, map[string]struct{}) {
	allowed := make(map[string]struct{})
	newAPI := make(map[string]struct{})
	if !s.Config.EnforceMediaModelPermissions {
		var err error
		acl, _, err = s.customerMediaPermissions(r, apiKey, requestID, []string{subscriptionImageModel, subscriptionVideoModel})
		if err != nil {
			return allowed, newAPI
		}
	}
	for _, model := range []string{subscriptionImageModel, subscriptionVideoModel} {
		if _, ok := acl[model]; !ok || !mediaModelEnabled(s.Config, model) {
			continue
		}
		mode, err := s.mediaDecision(r.Context(), identity, model, subscriptionMediaSubmitPath(model), requestID)
		if err != nil {
			continue
		}
		switch {
		case mode == "native" && model == subscriptionImageModel:
			allowed[model] = struct{}{}
		case mode == string(store.MediaBillingSubscriptionNewAPI) && subscriptionNewAPIPriceConfigured(s.Config, model):
			allowed[model] = struct{}{}
			newAPI[model] = struct{}{}
		}
	}
	return allowed, newAPI
}

func (s *Server) mediaLedger(ctx context.Context, operation string, request store.MediaRequest) (string, error) {
	if request.ReservationAmount <= 0 && operation != "capture" {
		return "", nil
	}
	ctx, cancel := context.WithTimeout(ctx, s.Config.Sub2APITimeout)
	defer cancel()
	payload := map[string]any{"request_id": request.RequestID, "api_key_id": request.APIKeyID, "user_id": request.CheapBuddyUserID, "payload_hash": ""}
	if operation == "capture" {
		payload["held_amount"] = request.ReservationAmount
		payload["actual_amount"] = request.FinalQuota
	} else {
		payload["amount"] = request.ReservationAmount
	}
	if request.BillingMode == store.MediaBillingSubscriptionNewAPI {
		if s.Config.Sub2APIBillingInternalURL == "" {
			return "", fmt.Errorf("subscription billing private URL is unavailable")
		}
		if operation == "reserve" {
			payload["model"] = request.Model
		}
		response, err := s.Upstream.SubscriptionBilling(ctx, s.Config.BillingBaseURL(), s.Config.RelayServiceToken, operation, request.RequestID, payload)
		if err != nil {
			return "", err
		}
		ledgerID, _ := response["billing_request_id"].(string)
		if ledgerID == "" {
			return "", fmt.Errorf("subscription billing acknowledgement is missing")
		}
		return ledgerID, nil
	}
	if request.BillingMode != "" && request.BillingMode != store.MediaBillingWallet {
		return "", fmt.Errorf("unknown media billing mode %q", request.BillingMode)
	}
	response, err := s.Upstream.Billing(ctx, s.Config.BillingBaseURL(), s.Config.RelayServiceToken, operation, request.RequestID, payload)
	if err != nil {
		return "", err
	}
	ledgerID, _ := response["billing_request_id"].(string)
	if request.Model == "MiniMax-H3" {
		claim := operation
		if operation == "reserve" {
			claim = "hold"
		}
		if ledgerID != "batch_image_"+claim+":"+request.RequestID {
			return "", fmt.Errorf("H3 ledger acknowledgement mismatch")
		}
	}
	return ledgerID, nil
}

func (s *Server) mediaDeadlineExceeded(request store.MediaRequest) bool {
	timeout := s.Config.H3TaskTimeout
	if timeout <= 0 {
		timeout = 30 * time.Minute
	}
	now := time.Now()
	if s.clock != nil {
		now = s.clock()
	}
	return !request.CreatedAt.IsZero() && !now.Before(request.CreatedAt.Add(timeout))
}

func (s *Server) reconcileSubscriptionMedia(ctx context.Context, durable h3BillingStore, snapshot store.MediaRequest) error {
	return durable.WithMediaBillingLock(ctx, snapshot.RequestID, func(ctx context.Context) error {
		request, found, err := durable.FindMediaRequest(ctx, snapshot.RequestID)
		if err != nil || !found || request.BillingMode != store.MediaBillingSubscriptionNewAPI || h3Terminal(request.BillingStatus) {
			return err
		}
		switch request.BillingStatus {
		case "capture_pending", "release_pending":
			return s.finishMediaBillingDecision(ctx, durable, request)
		case "reserved":
			if s.mediaDeadlineExceeded(request) {
				return s.decideMediaRelease(ctx, durable, request, "Media reservation expired before dispatch")
			}
		}
		if request.NewAPIRequestID == "" {
			return nil
		}
		billCtx, cancel := context.WithTimeout(ctx, s.Config.NewAPITimeout)
		defer cancel()
		bill, found, err := s.Upstream.FindBill(billCtx, s.Config.NewAPIURL, s.Config.NewAPIAdminToken, s.Config.NewAPILogPath, request.NewAPIRequestID, request.RequestID)
		if err != nil || !found {
			return err
		}
		return s.decideMediaBill(ctx, durable, request, bill)
	})
}
