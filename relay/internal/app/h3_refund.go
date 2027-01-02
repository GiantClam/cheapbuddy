package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
)

// All H3 terminal billing decisions use the same durable request lock. Persist
// the decision BEFORE a remote call: a lost capture response must never turn
// into a refund from another request's aggregate frozen funds.
type h3BillingStore interface {
	WithMediaBillingLock(context.Context, string, func(context.Context) error) error
	FindMediaRequest(context.Context, string) (store.MediaRequest, bool, error)
	FindMapping(context.Context, int64) (store.Mapping, bool, error)
	MarkBilling(context.Context, string, string, int64, string, string, string) error
	DecideMediaBilling(context.Context, string, string, int64, string, string) (bool, error)
}

type mediaReservationStore interface {
	h3BillingStore
	CreateMediaRequest(context.Context, store.MediaRequest) (bool, error)
}

var errMediaRequestExists = errors.New("media request correlation already exists")

// Persist the intent before reserve so reconciliation can recover a hold
// even if the reservation response is lost.
func (s *Server) prepareMediaReservation(ctx context.Context, durable mediaReservationStore, request store.MediaRequest) error {
	created, err := durable.CreateMediaRequest(ctx, request)
	if err != nil {
		return err
	}
	if !created {
		return errMediaRequestExists
	}
	return durable.WithMediaBillingLock(ctx, request.RequestID, func(ctx context.Context) error {
		fresh, found, err := durable.FindMediaRequest(ctx, request.RequestID)
		if err != nil {
			return err
		}
		if !found || fresh.BillingStatus != "reserved" {
			return fmt.Errorf("media reservation is no longer pending")
		}
		_, err = s.mediaLedger(ctx, "reserve", fresh)
		if err == nil {
			if fresh.BillingMode == store.MediaBillingSubscriptionNewAPI && fresh.Model != "MiniMax-H3" {
				return durable.MarkBilling(ctx, fresh.RequestID, "pending_reconciliation", 0, "", "", "Media reservation accepted; awaiting dispatch result")
			}
			return nil
		}
		stateCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), maxDuration(s.Config.Sub2APITimeout, 5*time.Second))
		defer cancel()
		status, reason := "pending_reconciliation", "Media reservation response unavailable; awaiting deadline reconciliation"
		if fresh.BillingMode == store.MediaBillingSubscriptionNewAPI && fresh.Model != "MiniMax-H3" {
			status = "reserved"
		}
		var upstreamError *upstream.HTTPStatusError
		if errors.As(err, &upstreamError) && upstreamError.StatusCode == http.StatusPaymentRequired {
			status, reason = "released", "Media reservation rejected for insufficient balance"
		}
		return errors.Join(err, durable.MarkBilling(stateCtx, request.RequestID, status, 0, "", "", reason))
	})
}

func h3Terminal(status string) bool {
	return status == "settled" || status == "released" || status == "settlement_exception"
}

func (s *Server) reconcileH3Request(ctx context.Context, durable h3BillingStore, snapshot store.MediaRequest) error {
	return durable.WithMediaBillingLock(ctx, snapshot.RequestID, func(ctx context.Context) error {
		request, found, err := durable.FindMediaRequest(ctx, snapshot.RequestID)
		if err != nil {
			return err
		}
		if !found || request.Model != "MiniMax-H3" || h3Terminal(request.BillingStatus) {
			return nil
		}
		if request.BillingStatus == "capture_pending" || request.BillingStatus == "release_pending" {
			return s.finishMediaBillingDecision(ctx, durable, request)
		}
		expired := s.mediaDeadlineExceeded(request)
		subscription := request.BillingMode == store.MediaBillingSubscriptionNewAPI
		if expired && (!subscription || request.NativeTaskID == "") {
			return s.decideMediaRelease(ctx, durable, request, "H3 task deadline exceeded; reservation released")
		}
		if request.NativeTaskID == "" {
			return nil
		}
		mapping, found, err := durable.FindMapping(ctx, request.CheapBuddyUserID)
		if err != nil {
			return err
		}
		if !found {
			return nil
		}
		taskCtx, cancel := context.WithTimeout(ctx, s.Config.NewAPITimeout)
		status, found, err := s.Upstream.FindH3TaskStatus(taskCtx, s.Config.NewAPIURL, s.Config.NewAPIAdminToken, request.NativeTaskID, mapping.NewAPIUserID, request.NewAPIRequestID, request.RequestID)
		cancel()
		if err != nil {
			return err
		}
		if !found && !expired {
			return nil
		}
		switch strings.ToUpper(status) {
		case "FAILURE", "FAILED", "CANCELLED", "CANCELED", "REJECTED", "ERROR", "TIMEOUT", "TIMED_OUT":
			return s.decideMediaRelease(ctx, durable, request, "H3 upstream task failed; reservation released")
		case "SUCCESS", "SUCCEEDED", "COMPLETED":
			return s.decideH3Capture(ctx, durable, request, mapping.NewAPIUserID)
		default:
			if expired {
				return s.decideMediaRelease(ctx, durable, request, "H3 task deadline exceeded; reservation released")
			}
			return nil
		}
	})
}

func (s *Server) releaseMediaRequest(ctx context.Context, durable h3BillingStore, requestID, reason string) error {
	return durable.WithMediaBillingLock(ctx, requestID, func(ctx context.Context) error {
		request, found, err := durable.FindMediaRequest(ctx, requestID)
		if err != nil {
			return err
		}
		if !found {
			return fmt.Errorf("media request correlation unavailable")
		}
		if h3Terminal(request.BillingStatus) || request.BillingStatus == "capture_pending" {
			return nil
		}
		if request.BillingStatus == "release_pending" {
			return s.finishMediaBillingDecision(ctx, durable, request)
		}
		return s.decideMediaRelease(ctx, durable, request, reason)
	})
}

func (s *Server) decideMediaRelease(ctx context.Context, durable h3BillingStore, request store.MediaRequest, reason string) error {
	applied, err := durable.DecideMediaBilling(ctx, request.RequestID, "release_pending", 0, "", reason)
	if err != nil {
		return err
	}
	if !applied {
		return nil
	}
	request.BillingStatus = "release_pending"
	request.LastError = reason
	return s.finishMediaBillingDecision(ctx, durable, request)
}

func (s *Server) decideH3Capture(ctx context.Context, durable h3BillingStore, request store.MediaRequest, shadowUserID int64) error {
	if request.ReservationAmount == 0 {
		return durable.MarkBilling(ctx, request.RequestID, "settled", 0, "", "", "")
	}
	if request.NewAPIRequestID == "" {
		return nil
	}
	billCtx, cancel := context.WithTimeout(ctx, s.Config.NewAPITimeout)
	bill, found, err := s.Upstream.FindH3Bill(billCtx, s.Config.NewAPIURL, s.Config.NewAPIAdminToken, s.Config.NewAPILogPath, request.NewAPIRequestID, request.RequestID, shadowUserID)
	cancel()
	if err != nil || !found {
		return err
	}
	return s.decideMediaBill(ctx, durable, request, bill)
}

func (s *Server) decideMediaBill(ctx context.Context, durable h3BillingStore, request store.MediaRequest, bill upstream.Bill) error {
	multiplier, ok := s.Config.MediaMultiplierByModel[request.Model]
	if !ok {
		return fmt.Errorf("media multiplier unavailable")
	}
	amount, release := settlementAmount(bill, multiplier)
	if release {
		return s.decideMediaRelease(ctx, durable, request, "NewAPI task completed without billable output; reservation released")
	}
	if amount > request.ReservationAmount {
		if request.BillingMode == store.MediaBillingSubscriptionNewAPI {
			return durable.MarkBilling(ctx, request.RequestID, "settlement_exception", amount, bill.ID, "", "Final usage exceeds reservation")
		}
		return fmt.Errorf("H3 final usage exceeds reservation")
	}
	if amount <= 0 {
		return fmt.Errorf("invalid media settlement amount")
	}
	applied, err := durable.DecideMediaBilling(ctx, request.RequestID, "capture_pending", amount, bill.ID, "")
	if err != nil || !applied {
		return err
	}
	request.BillingStatus = "capture_pending"
	request.FinalQuota = amount
	request.NativeBillID = bill.ID
	return s.finishMediaBillingDecision(ctx, durable, request)
}

func (s *Server) finishMediaBillingDecision(ctx context.Context, durable h3BillingStore, request store.MediaRequest) error {
	if request.BillingStatus == "release_pending" {
		if _, err := s.mediaLedger(ctx, "release", request); err != nil {
			return err
		}
		return durable.MarkBilling(ctx, request.RequestID, "released", 0, "", "", request.LastError)
	}
	if request.BillingStatus != "capture_pending" || request.FinalQuota <= 0 || request.FinalQuota > request.ReservationAmount {
		return fmt.Errorf("invalid media billing decision")
	}
	ledgerID, err := s.mediaLedger(ctx, "capture", request)
	if err != nil {
		return err
	}
	return durable.MarkBilling(ctx, request.RequestID, "settled", request.FinalQuota, request.NativeBillID, ledgerID, "")
}
