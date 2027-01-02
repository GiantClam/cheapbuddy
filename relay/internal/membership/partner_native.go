package membership

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
)

var (
	errNativeReview          = errors.New("native subscription requires review")
	errWindowMissed          = fmt.Errorf("%w: assignment start missed before dispatch", errNativeReview)
	errPlanConfig            = errors.New("invalid partner subscription group")
	errNativePlanUnavailable = errors.New("native subscription unavailable")
)

const nativeMonth = 30 * 24 * time.Hour

type nativePlanOp struct {
	UserID, GroupID        int64
	LimitUSD               float64
	Plan, Reason, Receipt  string
	EffectiveAt, ExpiresAt time.Time
	ContractUntil          time.Time
	DispatchAt             time.Time
	FromActivation         bool
	Prior                  *subscription
	Revoke                 bool
}

type nativePlanResult struct {
	Current *subscription
}

func nativePlanError(err *upstreamError) error {
	switch err.status {
	case http.StatusConflict, http.StatusNotFound, http.StatusBadRequest:
		return errNativeReview
	default:
		return errNativePlanUnavailable
	}
}

func (s *server) checkPlanGroup(ctx context.Context, id int64, limit float64) error {
	if id <= 0 || id == 4 || id == 8 || id == 9 || limit <= 0 {
		return errPlanConfig
	}
	var g group
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/groups/%d", id), "", nil, &g); err != nil {
		if err.status == http.StatusNotFound {
			return errPlanConfig
		}
		return nativePlanError(err)
	}
	if g.ID != id || g.Status != "active" || g.SubscriptionType != "subscription" ||
		g.MonthlyLimitUSD != limit || g.RateMultiplier <= 0 || g.Platform != "composite" ||
		!g.IsExclusive || g.AllowImage == nil || !g.ModelAllowlist.Enabled ||
		g.FallbackGroupID != nil || g.InvalidFallback != nil ||
		(g.DailyLimitUSD != nil && *g.DailyLimitUSD > 0 && *g.DailyLimitUSD < limit) ||
		(g.WeeklyLimitUSD != nil && *g.WeeklyLimitUSD > 0 && *g.WeeklyLimitUSD < limit) {
		return errPlanConfig
	}
	if *g.AllowImage && (id != s.cfg.SubscriptionImageGroupID || !slices.Contains(g.ModelAllowlist.Models, "gpt-image-2.6")) {
		return errPlanConfig
	}
	if s.subscriptionNewAPIGroup(id) &&
		(!slices.Contains(g.ModelAllowlist.Models, "gpt-image-2.6") || !slices.Contains(g.ModelAllowlist.Models, "MiniMax-H3")) {
		return errPlanConfig
	}
	for _, model := range g.ModelAllowlist.Models {
		if strings.TrimSpace(model) != "" {
			return nil
		}
	}
	return errPlanConfig
}

// A native write uses integer days and saturates at the end of 2099.
// Never round a requested term or allow the provider to silently clamp it.
func nativeDays(from, to time.Time) (int, error) {
	const day = 24 * time.Hour
	delta := to.Sub(from)
	if from.IsZero() || delta <= 0 || delta%day != 0 || delta/day > maxDays ||
		to.After(time.Date(2099, 12, 31, 23, 59, 59, 0, time.UTC)) {
		return 0, errNativeReview
	}
	return int(delta / day), nil
}

// Whole-second partner timestamps name a UTC second. Preserve the native
// fractional part in snapshots. A specified fraction requires exact equality.
func nativeTimeMatches(actual, requested time.Time) bool {
	if requested.Nanosecond() == 0 {
		actual = actual.Truncate(time.Second)
	}
	return actual.Equal(requested)
}

type nativePlanChange struct {
	current                *subscription
	assignDays, extendDays int
	target                 time.Time
}

// Share every admission check between the pre-revoke inspection and the
// actual dispatch. No prepared state is trusted across the two operations.
func (s *server) preflightPlan(ctx context.Context, op nativePlanOp) error {
	_, err := s.inspectNativePlan(ctx, op)
	return err
}

func (s *server) syncNativePlan(ctx context.Context, op nativePlanOp) (nativePlanResult, error) {
	change, err := s.inspectNativePlan(ctx, op)
	if err != nil {
		return nativePlanResult{}, err
	}
	row := change.current
	switch {
	case op.Revoke:
		if row.Status != "revoked" {
			row, err = s.revokeNativePlan(ctx, op, row)
		}
	case change.assignDays > 0:
		row, err = s.assignNativePlan(ctx, op, change.assignDays)
	case row.Status == "revoked" || change.extendDays > 0:
		row, err = s.continueNativePlan(ctx, op, change)
	}
	if err != nil {
		return nativePlanResult{}, err
	}
	return nativePlanResult{Current: row}, nil
}

func (s *server) inspectNativePlan(ctx context.Context, op nativePlanOp) (nativePlanChange, error) {
	var change nativePlanChange
	if op.UserID <= 0 || op.EffectiveAt.After(s.now()) || len(op.Receipt) == 0 || len(op.Receipt) > 128 {
		return change, errNativeReview
	}
	for _, ch := range op.Receipt {
		if ch < 33 || ch > 126 {
			return change, errNativeReview
		}
	}
	p := op.Prior
	if p != nil && (!p.valid() || p.UserID != op.UserID || p.GroupID != op.GroupID) {
		return change, errNativeReview
	}
	if op.Revoke {
		if p == nil {
			return change, errNativeReview
		}
	} else if limits[op.Plan] == 0 || limits[op.Plan] != op.LimitUSD || (op.ExpiresAt.IsZero() && op.Plan != "free") ||
		(!op.ExpiresAt.IsZero() && !op.ExpiresAt.After(s.now())) {
		return change, errNativeReview
	}
	if err := s.checkPlanGroup(ctx, op.GroupID, op.LimitUSD); err != nil {
		return change, err
	}
	row, err := s.currentSubscription(ctx, op.UserID, op.GroupID)
	if err != nil {
		return change, err
	}
	// A missed dispatch may restore the very same paid term. A fresh
	// purchase on a previously used group must still receive a new ID.
	restorePrior := p != nil && op.Reason == "renewal" && op.ExpiresAt.Equal(p.ExpiresAt)
	if !op.Revoke && (p == nil || (p.Status == "revoked" && op.Plan != "free" && !restorePrior)) {
		return s.inspectNativeAssignment(ctx, op, row)
	}
	if row == nil || row.ID != p.ID || !row.StartsAt.Equal(p.StartsAt) {
		return change, errNativeReview
	}
	if row.Status != "revoked" {
		row, err = s.getSubscription(ctx, op.UserID, op.GroupID, p.ID, "")
		if err != nil {
			return change, err
		}
		if !row.StartsAt.Equal(p.StartsAt) {
			return change, errNativeReview
		}
	}
	if !nativeUsagePreserved(p, row, s.now(), p.Status != "revoked") {
		return change, errNativeReview
	}
	if op.Revoke {
		if !nativeSameTerm(p, row) || (p.Status == "revoked" && !sameNativeRevocation(p, row)) {
			return change, errNativeReview
		}
		return nativePlanChange{current: row}, nil
	}
	return inspectNativeContinuation(op, row, s.now())
}

func sameNativeRevocation(p, row *subscription) bool {
	return row.Status == "revoked" && p.Status == "revoked" && nativeSameTerm(p, row) && p.RevokedAt.Equal(*row.RevokedAt)
}

func nativeSameTerm(p, row *subscription) bool {
	return row != nil && p.ID == row.ID && row.StartsAt.Equal(p.StartsAt) && row.ExpiresAt.Equal(p.ExpiresAt)
}

func nativeUsageValid(row *subscription, now time.Time) bool {
	if row.MonthlyUsageUSD == nil || *row.MonthlyUsageUSD < 0 || row.StartsAt.After(now) {
		return false
	}
	if row.MonthlyWindowStart == nil {
		// A new assignment has no window until first use.
		return *row.MonthlyUsageUSD == 0
	}
	return !row.MonthlyWindowStart.Before(row.StartsAt) && !row.MonthlyWindowStart.After(now)
}

// A live term may accrue usage between events. A revoked term and the
// immediate readback of a mutation must retain their exact usage.
func nativeUsagePreserved(p, row *subscription, now time.Time, live bool) bool {
	if !nativeUsageValid(p, now) || !nativeUsageValid(row, now) {
		return false
	}
	a, b := p.MonthlyWindowStart, row.MonthlyWindowStart
	if a == nil {
		return live || b == nil
	}
	if b != nil && b.Equal(*a) {
		return *row.MonthlyUsageUSD == *p.MonthlyUsageUSD || (live && *row.MonthlyUsageUSD > *p.MonthlyUsageUSD)
	}
	next := a.Add(nativeMonth)
	if now.Before(next) {
		return false
	}
	if b == nil {
		// Native list responses hide elapsed windows, including revoked rows.
		return row.Status == "revoked" && next.Before(row.ExpiresAt)
	}
	return !b.Before(next) && b.Sub(*a)%nativeMonth == 0
}

func (s *server) revokeNativePlan(ctx context.Context, op nativePlanOp, before *subscription) (*subscription, error) {
	path := fmt.Sprintf("/subscriptions/%d/revoke", before.ID)
	// Revoke and restore have no native idempotency support. A key on a
	// bodyless POST would allow net/http to replay it before reconciliation.
	if e := s.admin(ctx, s.cfg.AdminKey, "POST", path, "", nil, nil); e != nil {
		return nil, nativePlanError(e)
	}
	after, err := s.currentSubscription(ctx, op.UserID, op.GroupID)
	if err != nil {
		return nil, err
	}
	if !nativeSameTerm(before, after) || after.Status != "revoked" || !nativeUsagePreserved(before, after, s.now(), false) {
		return nil, errNativeReview
	}
	// List hides elapsed windows. Keep the last verified stored anchor so
	// restore can compare the raw detail without inventing a new window.
	if after.MonthlyWindowStart == nil && before.MonthlyWindowStart != nil {
		after.MonthlyWindowStart = before.MonthlyWindowStart
		after.MonthlyUsageUSD = before.MonthlyUsageUSD
	}
	return after, nil
}

// A previously used paid group needs an entirely new record. Assigning
// over an expired but non-deleted record would reset it in place.
func (s *server) inspectNativeAssignment(ctx context.Context, op nativePlanOp, row *subscription) (nativePlanChange, error) {
	var change nativePlanChange
	if op.Reason == "full_refund" || op.Reason == "renewal" {
		return change, errNativeReview
	}
	days := 30
	if !op.ExpiresAt.IsZero() {
		var err error
		days, err = nativeDays(op.EffectiveAt, op.ExpiresAt)
		if err != nil {
			return change, err
		}
	}
	if row != nil && row.Status != "revoked" {
		// Only a matching, opaque assignment receipt can resolve a lost POST.
		got, err := s.verifiedNativeAssignment(ctx, op, row.ID, days)
		return nativePlanChange{current: got}, err
	}
	if op.Prior == nil && row != nil || op.Prior != nil && (row == nil || !sameNativeRevocation(op.Prior, row)) {
		return change, errNativeReview
	}
	if op.FromActivation {
		// Reject an unrepresentable term before stopping the old group.
		now := s.now()
		if _, err := nativeDays(now, now.Add(time.Duration(days)*24*time.Hour)); err != nil {
			return change, err
		}
	} else if !op.ExpiresAt.IsZero() && (op.EffectiveAt.Nanosecond() != 0 || !nativeTimeMatches(s.now(), op.EffectiveAt)) {
		return change, errWindowMissed
	}
	return nativePlanChange{assignDays: days}, nil
}

func (s *server) assignNativePlan(ctx context.Context, op nativePlanOp, days int) (*subscription, error) {
	body := map[string]any{"user_id": op.UserID, "group_id": op.GroupID, "validity_days": days, "notes": op.Receipt}
	var out struct {
		ID int64 `json:"id"`
	}
	if e := s.admin(ctx, s.cfg.AdminKey, "POST", "/subscriptions/assign", op.Receipt, body, &out); e != nil {
		return nil, nativePlanError(e)
	}
	return s.verifiedNativeAssignment(ctx, op, out.ID, days)
}

func (s *server) verifiedNativeAssignment(ctx context.Context, op nativePlanOp, id int64, days int) (*subscription, error) {
	if id <= 0 || (op.Prior != nil && id == op.Prior.ID) {
		return nil, errNativeReview
	}
	got, err := s.getSubscription(ctx, op.UserID, op.GroupID, id, op.Receipt)
	if err != nil {
		return nil, err
	}
	if got.Status != "active" || !got.ExpiresAt.After(s.now()) || !nativeUsageValid(got, s.now()) || *got.MonthlyUsageUSD != 0 ||
		!got.ExpiresAt.Equal(got.StartsAt.Add(time.Duration(days)*24*time.Hour)) ||
		(!op.FromActivation && !op.ExpiresAt.IsZero() && !nativeTimeMatches(got.ExpiresAt, op.ExpiresAt)) {
		return nil, errNativeReview
	}
	if op.FromActivation && (got.StartsAt.Before(op.EffectiveAt) || !got.StartsAt.Before(op.ExpiresAt)) {
		return nil, errNativeReview
	}
	return got, nil
}

func (s *server) changeNativePlan(ctx context.Context, op nativePlanOp, action string, body any) (*subscription, error) {
	var out struct {
		ID int64 `json:"id"`
	}
	path := fmt.Sprintf("/subscriptions/%d/%s", op.Prior.ID, action)
	key := ""
	if action == "extend" {
		key = op.Receipt
	}
	if e := s.admin(ctx, s.cfg.AdminKey, "POST", path, key, body, &out); e != nil {
		return nil, nativePlanError(e)
	}
	if out.ID != op.Prior.ID {
		return nil, errNativeReview
	}
	return s.getSubscription(ctx, op.UserID, op.GroupID, out.ID, "")
}

func inspectNativeContinuation(op nativePlanOp, row *subscription, now time.Time) (nativePlanChange, error) {
	change := nativePlanChange{current: row, target: op.ExpiresAt}
	p := op.Prior
	if row.Status == "suspended" || (op.Plan != "free" && op.Reason != "renewal") ||
		(row.Status == "revoked" && !sameNativeRevocation(p, row)) {
		return change, errNativeReview
	}
	base := p.ExpiresAt
	if base.Before(now) {
		base = now
	}
	if op.FromActivation {
		return inspectPaidRenewal(op, row, base, now)
	}
	if op.ExpiresAt.IsZero() {
		change.target = p.ExpiresAt
		if !p.ExpiresAt.After(now.Add(24 * time.Hour)) {
			change.target = base.Add(nativeMonth)
			// Native extends expired terms from dispatch time. An open Free
			// term can already have been renewed during an interrupted run.
			if !p.ExpiresAt.After(now) && row.ExpiresAt.After(now) &&
				!row.ExpiresAt.Before(p.ExpiresAt.Add(nativeMonth)) && !row.ExpiresAt.After(change.target) {
				change.target = row.ExpiresAt
			}
		}
	}
	if nativeTimeMatches(row.ExpiresAt, change.target) {
		if row.Status != "active" && row.Status != "revoked" {
			return change, errNativeReview
		}
		return change, nil
	}
	if !row.ExpiresAt.Equal(p.ExpiresAt) {
		return change, errNativeReview
	}
	if change.target.Nanosecond() == 0 {
		base = base.Truncate(time.Second)
	}
	days, err := nativeDays(base, change.target)
	if err != nil {
		return change, err
	}
	change.extendDays = days
	return change, nil
}

// The invoice end and provider expiry are different clocks. Extend only
// the new invoice delta, including when a scheduled cancellation is withdrawn.
func inspectPaidRenewal(op nativePlanOp, row *subscription, base, now time.Time) (nativePlanChange, error) {
	p := op.Prior
	change := nativePlanChange{current: row, target: p.ExpiresAt}
	if row.Status == "revoked" || op.ContractUntil.IsZero() || op.EffectiveAt.After(op.ContractUntil) {
		return change, errNativeReview
	}
	if op.ContractUntil.Equal(op.ExpiresAt) {
		if row.Status != "active" || !row.ExpiresAt.Equal(p.ExpiresAt) {
			return change, errNativeReview
		}
		return change, nil
	}
	days, err := nativeDays(op.ContractUntil, op.ExpiresAt)
	if err != nil {
		return change, err
	}
	duration := time.Duration(days) * 24 * time.Hour
	change.target = base.Add(duration)
	if !row.ExpiresAt.Equal(p.ExpiresAt) {
		// Only reconcile an extension after the durable dispatch checkpoint.
		// Active terms extend exactly from their old expiry. Expired terms
		// extend from the native server's clock during the request.
		anchor := row.ExpiresAt.Add(-duration)
		if op.DispatchAt.IsZero() || row.Status != "active" || !row.ExpiresAt.After(now) ||
			!validRenewalAnchor(anchor, p.ExpiresAt, op.DispatchAt, now) {
			return change, errNativeReview
		}
		change.target = row.ExpiresAt
		return change, nil
	}
	if _, err := nativeDays(base, change.target); err != nil {
		return change, err
	}
	change.extendDays = days
	return change, nil
}

func validRenewalAnchor(anchor, oldExpiry, dispatch, now time.Time) bool {
	if oldExpiry.After(dispatch) && anchor.Equal(oldExpiry) {
		return true
	}
	return !anchor.Before(oldExpiry) && !anchor.Before(dispatch) && !anchor.After(now) &&
		!anchor.After(dispatch.Add(28*time.Second))
}

func (s *server) continueNativePlan(ctx context.Context, op nativePlanOp, change nativePlanChange) (*subscription, error) {
	row := change.current
	if row.Status == "revoked" {
		restored, err := s.changeNativePlan(ctx, op, "restore", nil)
		if err != nil {
			return nil, err
		}
		if !nativeSameTerm(op.Prior, restored) || restored.Status == "suspended" ||
			!nativeUsagePreserved(op.Prior, restored, s.now(), false) {
			return nil, errNativeReview
		}
		row = restored
	}
	if change.extendDays > 0 {
		after, err := s.changeNativePlan(ctx, op, "extend", map[string]int{"days": change.extendDays})
		if err != nil {
			return nil, err
		}
		if !after.StartsAt.Equal(row.StartsAt) || !nativeUsagePreserved(row, after, s.now(), false) {
			return nil, errNativeReview
		}
		row = after
	}
	now := s.now()
	if row.Status != "active" || !row.ExpiresAt.After(now) {
		return nil, errNativeReview
	}
	// An expired open-ended Free term is extended from the provider's
	// clock inside the POST. Bound that clock by inspection and readback.
	if op.FromActivation && change.extendDays > 0 {
		anchor := row.ExpiresAt.Add(-time.Duration(change.extendDays) * 24 * time.Hour)
		if !validRenewalAnchor(anchor, op.Prior.ExpiresAt, op.DispatchAt, now) {
			return nil, errNativeReview
		}
	} else if op.ExpiresAt.IsZero() && change.extendDays > 0 && !op.Prior.ExpiresAt.After(now) {
		if row.ExpiresAt.Before(change.target) || row.ExpiresAt.After(now.Add(nativeMonth)) {
			return nil, errNativeReview
		}
	} else if !nativeTimeMatches(row.ExpiresAt, change.target) {
		return nil, errNativeReview
	}
	return row, nil
}
