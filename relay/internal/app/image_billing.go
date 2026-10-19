package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

func imageSubmissionPath(path string) bool {
	return path == "/v1/images/generations" || path == "/v1/images/edits" || path == "/v1/images/variations"
}

// Legacy image requests retain their original bounded policy. Persist the
// decision before touching the wallet so a lost acknowledgement cannot turn a
// capture into a refund, or consume another request's aggregate frozen funds.
func (s *Server) reconcileImageRequest(ctx context.Context, durable h3BillingStore, snapshot store.MediaRequest) error {
	return durable.WithMediaBillingLock(ctx, snapshot.RequestID, func(ctx context.Context) error {
		request, found, err := durable.FindMediaRequest(ctx, snapshot.RequestID)
		if err != nil || !found || h3Terminal(request.BillingStatus) {
			return err
		}
		if request.BillingStatus == "capture_pending" || request.BillingStatus == "release_pending" {
			return s.finishImageDecision(ctx, durable, request)
		}
		if request.AllowOverHold && request.NewAPIRequestID == "" && (request.BillingStatus == "reserved" || request.BillingStatus == "reserve_pending") {
			// The creator persists the row just before taking its reservation lock.
			// Give that tiny gap a grace period; reserve_pending is explicit proof
			// that the creator already stopped before any provider submission.
			if request.BillingStatus == "reserved" && !request.CreatedAt.IsZero() && time.Since(request.CreatedAt) < maxDuration(s.Config.Sub2APITimeout, 5*time.Second) {
				return nil
			}
			return s.recoverImageReservation(ctx, durable, request)
		}
		if request.NewAPIRequestID == "" {
			return nil
		}
		if request.NativeTaskID != "" {
			return fmt.Errorf("asynchronous image task requires explicit final billing verification")
		}
		mapping, found, err := durable.FindMapping(ctx, request.CheapBuddyUserID)
		if err != nil || !found {
			return err
		}
		billCtx, cancel := context.WithTimeout(ctx, s.Config.NewAPITimeout)
		bill, found, err := s.Upstream.FindImageBill(billCtx, s.Config.NewAPIURL, s.Config.NewAPIAdminToken, s.Config.NewAPILogPath, request.NewAPIRequestID, request.RequestID, mapping.NewAPIUserID)
		cancel()
		if err != nil || !found {
			return err
		}
		multiplier, ok := s.Config.MediaMultiplierByModel[request.Model]
		if !ok {
			return fmt.Errorf("image media multiplier unavailable")
		}
		amount, release := settlementAmount(bill, multiplier)
		if release {
			return s.decideImageRelease(ctx, durable, request, "Image completed without billable output")
		}
		if amount > request.ReservationAmount && !request.AllowOverHold {
			return fmt.Errorf("historical image charge exceeds its bounded reservation; explicit reconciliation required")
		}
		applied, err := durable.DecideMediaBilling(ctx, request.RequestID, "capture_pending", amount, bill.ID, "")
		if err != nil {
			return err
		}
		if !applied {
			return fmt.Errorf("image capture decision was not applied")
		}
		request.BillingStatus, request.FinalQuota, request.NativeBillID = "capture_pending", amount, bill.ID
		return s.finishImageDecision(ctx, durable, request)
	})
}

// These states prove no provider submission was started. Replaying reserve
// confirms the exact request's hold before release; a failed first reserve
// must never be refunded out of another request's frozen balance.
func (s *Server) recoverImageReservation(ctx context.Context, durable h3BillingStore, request store.MediaRequest) error {
	_, err := s.h3Ledger(ctx, "reserve", request.RequestID, map[string]any{"request_id": request.RequestID, "api_key_id": request.APIKeyID, "user_id": request.CheapBuddyUserID, "amount": request.ReservationAmount, "payload_hash": ""}, request.ReservationAmount)
	if err != nil {
		var response *upstream.HTTPStatusError
		if errors.As(err, &response) && response.StatusCode == 402 {
			return durable.MarkBilling(ctx, request.RequestID, "released", 0, "", "", "Image reservation was rejected; upstream submission never started")
		}
		return err
	}
	return s.decideImageRelease(ctx, durable, request, "Image submission never started; confirmed reservation released")
}

func (s *Server) releaseImageRequest(ctx context.Context, durable h3BillingStore, requestID, reason string) error {
	return durable.WithMediaBillingLock(ctx, requestID, func(ctx context.Context) error {
		request, found, err := durable.FindMediaRequest(ctx, requestID)
		if err != nil {
			return err
		}
		if !found {
			return fmt.Errorf("image request correlation unavailable")
		}
		if h3Terminal(request.BillingStatus) {
			return nil
		}
		if request.BillingStatus == "capture_pending" {
			return fmt.Errorf("image capture already decided; refusing opposite release")
		}
		if request.BillingStatus == "release_pending" {
			return s.finishImageDecision(ctx, durable, request)
		}
		return s.decideImageRelease(ctx, durable, request, reason)
	})
}

// A definitive upstream rejection is evidence we must retain even if the
// finalizer lock is busy. The atomic direction CAS excludes an existing capture
// before the wallet call; reconciliation can finish this release later.
func (s *Server) rejectImageRequest(ctx context.Context, durable h3BillingStore, requestID, reason string) error {
	applied, err := durable.DecideMediaBilling(ctx, requestID, "release_pending", 0, "", reason)
	if err != nil {
		return err
	}
	if !applied {
		request, found, err := durable.FindMediaRequest(ctx, requestID)
		if err != nil {
			return err
		}
		if !found {
			return fmt.Errorf("image rejection correlation unavailable")
		}
		if request.BillingStatus == "released" {
			return nil
		}
		if request.BillingStatus != "release_pending" {
			return fmt.Errorf("image rejection cannot replace an existing billing decision")
		}
	}
	return s.releaseImageRequest(ctx, durable, requestID, reason)
}

func (s *Server) decideImageRelease(ctx context.Context, durable h3BillingStore, request store.MediaRequest, reason string) error {
	applied, err := durable.DecideMediaBilling(ctx, request.RequestID, "release_pending", 0, "", reason)
	if err != nil {
		return err
	}
	if !applied {
		return fmt.Errorf("image release decision was not applied")
	}
	request.BillingStatus, request.FinalQuota, request.LastError = "release_pending", 0, reason
	return s.finishImageDecision(ctx, durable, request)
}

func (s *Server) finishImageDecision(ctx context.Context, durable h3BillingStore, request store.MediaRequest) error {
	operation, amount := "release", request.ReservationAmount
	payload := map[string]any{"request_id": request.RequestID, "api_key_id": request.APIKeyID, "user_id": request.CheapBuddyUserID, "amount": request.ReservationAmount, "payload_hash": ""}
	if request.BillingStatus == "capture_pending" {
		if request.FinalQuota <= 0 || (request.FinalQuota > request.ReservationAmount && !request.AllowOverHold) {
			return fmt.Errorf("invalid image capture decision")
		}
		operation, amount = "capture", request.FinalQuota
		payload = map[string]any{"request_id": request.RequestID, "api_key_id": request.APIKeyID, "user_id": request.CheapBuddyUserID, "held_amount": request.ReservationAmount, "actual_amount": request.FinalQuota, "payload_hash": "", "allow_over_hold": request.AllowOverHold}
	} else if request.BillingStatus != "release_pending" {
		return fmt.Errorf("invalid image billing decision")
	}
	response, err := s.h3Ledger(ctx, operation, request.RequestID, payload, amount)
	if err != nil {
		return err
	}
	ledgerID, _ := response["billing_request_id"].(string)
	status, final := "released", int64(0)
	if operation == "capture" {
		status, final = "settled", request.FinalQuota
	}
	return durable.MarkBilling(ctx, request.RequestID, status, final, request.NativeBillID, ledgerID, request.LastError)
}

func imageBillingRequest(request store.MediaRequest) bool {
	return request.AllowOverHold || strings.Contains(strings.ToLower(request.Model), "image")
}
