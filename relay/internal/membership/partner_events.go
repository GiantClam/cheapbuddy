package membership

import (
	"context"
	"errors"
	"time"
)

func (d *accountState) transition(e event) error {
	if d.Disabled || !d.Wallet || e.Version <= d.Latest {
		return errConflict
	}
	if e.Reason == "activation" {
		if d.Active != "" {
			return errConflict
		}
		return nil
	}
	if d.Active == "" {
		return errConflict
	}
	switch e.Reason {
	case "upgrade":
		if limits[e.Plan] <= limits[d.Active] {
			return errConflict
		}
	case "renewal":
		cancelSchedule := d.Scheduled != nil && d.Contract == e.Contract && e.Expires.Equal(d.Until)
		if e.Plan != d.Active || (!cancelSchedule && !e.Expires.After(d.Until)) || e.Effective.After(d.Until) {
			return errConflict
		}
	case "cancellation", "expiration", "downgrade":
		if limits[e.Plan] >= limits[d.Active] || d.Until.IsZero() || !e.Effective.Equal(d.Until) {
			return errConflict
		}
	case "full_refund":
		if d.Active == "free" || e.Refunded != d.LastEvent || d.Contract != e.Contract || d.Rows["free"] == nil {
			return errConflict
		}
	case "deactivation":
		if e.Contract != d.Contract {
			return errConflict
		}
	default:
		return errInvalid
	}
	return nil
}

// Keep contractual dates intact for event identity and billing comparisons.
// Only end-of-term changes wait for the confirmed service deadline.
func (d *accountState) dispatchTime(e event) time.Time {
	if d.ActiveFromActivation {
		switch e.Reason {
		case "cancellation", "expiration", "downgrade":
			if row := d.Rows[d.Active]; row != nil && row.ExpiresAt.After(e.Effective) {
				return row.ExpiresAt
			}
		}
	}
	return e.Effective
}

func (j *journal) target() nativePlanOp {
	e := j.in.event
	return nativePlanOp{UserID: j.uid, GroupID: j.in.partner.Groups[e.Plan], Plan: e.Plan,
		LimitUSD: limits[e.Plan], Reason: e.Reason, Receipt: j.result.Request + "-target",
		EffectiveAt: e.Effective, ExpiresAt: e.Expires, Prior: j.data.Rows[e.Plan],
		FromActivation: j.data.TargetFromActivation, ContractUntil: j.data.Until, DispatchAt: j.data.DispatchAt}
}
func (j *journal) undrained(ctx context.Context) (bool, error) {
	var held bool
	err := j.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM cheapbuddy_integration.media_requests WHERE cheapbuddy_user_id=$1 AND billing_status NOT IN ('settled','released'))`, j.uid).Scan(&held)
	return held, err
}
func (s *server) syncEvent(ctx context.Context, j *journal) error {
	d, i := &j.data, j.in
	e := i.event
	if d.Managed && i.partner.ManagedKeys && j.uid > 0 && e.State == "disabled" && d.Keys.SubscriptionID == 0 &&
		d.Applied == 0 && d.InProgress == nil && len(d.Rows) == 0 {
		if d.Disabled || e.Version <= d.Latest || e.Effective.After(s.now()) {
			return errConflict
		}
		// A verified managed binding can be retired before any native
		// allocation has started, without creating a set of unused keys.
		d.Disabled, d.Latest, d.Applied = true, e.Version, e.Version
		d.Scheduled = nil
		return j.finish(ctx, 200, "disabled")
	}
	if j.uid == 0 || !d.Wallet {
		return errConflict
	}
	if i.candidates != (managedKeyCandidates{}) && !d.Managed ||
		d.Managed && (!i.partner.ManagedKeys || (d.Keys.SubscriptionID == 0 && !i.candidates.valid())) {
		return errForbidden
	}
	if e.State == "disabled" && e.Effective.After(s.now()) {
		return errInvalid
	}
	if i.subKey > 0 && d.Keys.SubscriptionID != 0 && (d.Keys.SubscriptionID != i.subKey || d.Keys.WalletID != i.walletKey) {
		return errConflict
	}
	if d.InProgress != nil {
		if d.InProgress.ID != e.ID || d.Latest != e.Version {
			return errConflict
		}
	} else if d.Scheduled == nil || d.Scheduled.ID != i.key {
		if err := d.transition(e); err != nil {
			return err
		}
		if e.Plan != "" {
			if err := s.native.checkPlanGroup(ctx, i.partner.Groups[e.Plan], limits[e.Plan]); err != nil {
				return err
			}
		}
		d.Latest = e.Version
		d.Scheduled = &e
		// Snapshot the policy before side effects. A retry or a deployment
		// cannot change the agreed period of a confirmed purchase.
		d.TargetFromActivation = e.Plan != "" && e.Plan != "free" && i.partner.PaidTermBasis == "activation"
		if e.Reason == "renewal" {
			d.TargetFromActivation = d.ActiveFromActivation
		}
		d.DispatchAt = time.Time{}
	}
	if e.Version != d.Latest {
		return errConflict
	}
	due := d.dispatchTime(e)
	if due.After(s.now()) {
		if !e.Expires.IsZero() && e.Reason != "renewal" {
			if _, err := nativeDays(e.Effective, e.Expires); err != nil || !d.TargetFromActivation && e.Effective.Nanosecond() != 0 {
				return errPlanConfig
			}
		}
		j.result.Effective = &e.Effective
		if due.After(e.Effective) {
			j.result.ScheduledFor = &due
		}
		if err := j.finish(ctx, 202, "scheduled"); err != nil {
			return err
		}
		select {
		case s.wake <- struct{}{}:
		default:
		}
		return nil
	}
	// Finish or reconcile a previous dispatch even when a client retried
	// after the deadline. Never initiate a new expired entitlement.
	if d.InProgress == nil {
		if !e.Expires.IsZero() && !e.Expires.After(s.now()) {
			return errConflict
		}
		if e.Plan != "" {
			if err := s.native.preflightPlan(ctx, j.target()); err != nil {
				if errors.Is(err, errNativeReview) {
					return errPlanConfig
				}
				return err
			}
		}
		d.InProgress = &e
		d.Scheduled = nil
		d.Phase = "intent"
		if err := j.save(ctx, d.Phase); err != nil {
			return err
		}
	}
	err := s.applyEvent(ctx, j)
	switch {
	case errors.Is(err, errPartnerConsent):
		return j.finish(ctx, 202, "authorization_required")
	case errors.Is(err, errNativeReview), errors.Is(err, errPartnerIdentity):
		return j.finish(ctx, 202, "pending")
	default:
		return err
	}
}

func (s *server) applyEvent(ctx context.Context, j *journal) error {
	d, i := &j.data, j.in
	e := i.event
	firstDispatch := d.Phase == "intent"
	if d.Phase == "restore" {
		return s.recoverPriorTerm(ctx, j)
	}
	if d.Phase == "intent" {
		if e.State == "disabled" && !d.Managed {
			if i.token == "" {
				return errPartnerConsent
			}
			uid, err := s.native.partnerProfile(ctx, i.token)
			if err != nil {
				return err
			}
			if uid != j.uid {
				return errPartnerConsent
			}
		}
		if d.Active != "" && d.Active != e.Plan {
			if err := s.stopPrevious(ctx, j); err != nil {
				return err
			}
		}
		d.Phase = "target"
		d.DispatchAt = s.now()
		if err := j.save(ctx, d.Phase); err != nil {
			return err
		}
	}
	if e.State == "disabled" {
		var err error
		if d.Managed {
			err = s.revokeManagedPair(ctx, j)
		} else {
			err = s.native.disablePartnerKeys(ctx, d.Keys, i.token)
		}
		if err != nil {
			return err
		}
		d.Disabled = true
	} else {
		if d.Phase == "target" {
			op := j.target()
			out, err := s.native.syncNativePlan(ctx, op)
			if firstDispatch && errors.Is(err, errWindowMissed) {
				d.Phase = "restore"
				if err := j.save(ctx, d.Phase); err != nil {
					return err
				}
				return s.recoverPriorTerm(ctx, j)
			}
			if err != nil {
				return err
			}
			if out.Current == nil || out.Current.Status != "active" || out.Current.GroupID != op.GroupID || out.Current.UserID != j.uid {
				return errNativeReview
			}
			d.Rows[e.Plan] = out.Current
			d.Phase = "keys"
			if err := j.save(ctx, d.Phase); err != nil {
				return err
			}
		}
		if err := s.confirmPair(ctx, j); err != nil {
			return err
		}
	}
	d.Active = e.Plan
	d.LastEvent = e.ID
	d.Contract = e.Contract
	d.Applied = e.Version
	d.Until = e.Expires
	d.ActiveFromActivation = d.TargetFromActivation
	if d.ActiveFromActivation {
		native := d.Rows[e.Plan]
		j.result.NativeStart, j.result.NativeEnd = &native.StartsAt, &native.ExpiresAt
	}
	d.NextFree = time.Time{}
	if e.Plan == "free" && e.Expires.IsZero() {
		d.NextFree = d.Rows["free"].ExpiresAt.Add(-24 * time.Hour)
	}
	d.InProgress = nil
	d.Phase = ""
	if d.Disabled {
		return j.finish(ctx, 200, "disabled")
	}
	j.result.Plan = d.Active
	if d.Managed {
		j.result.KeyIDs = &managedKeyIDs{Subscription: d.Keys.SubscriptionID, Wallet: d.Keys.WalletID}
	}
	return j.finish(ctx, 200, "applied")
}

// Only the explicit, pre-POST clock rejection is safe to compensate. A lost
// assignment response may have committed and must be reconciled instead.
func (s *server) recoverPriorTerm(ctx context.Context, j *journal) error {
	d := &j.data
	if prior := d.Rows[d.Active]; prior != nil {
		if !prior.ExpiresAt.After(s.now()) || prior.Status != "revoked" || prior.GroupID != d.Keys.SubscriptionGroup {
			return errNativeReview
		}
		op := nativePlanOp{UserID: j.uid, GroupID: prior.GroupID, LimitUSD: limits[d.Active], Plan: d.Active, Prior: prior,
			EffectiveAt: s.now(), ExpiresAt: prior.ExpiresAt, Reason: "renewal", Receipt: j.result.Request + "-recover"}
		r, err := s.native.syncNativePlan(ctx, op)
		if err != nil {
			return err
		}
		if !nativeSameTerm(prior, r.Current) || r.Current.Status != "active" {
			return errNativeReview
		}
		if err := s.native.verifyActivePlan(ctx, j.in.partner, r.Current); err != nil {
			return err
		}
		if err := s.native.verifyPartnerKeys(ctx, d.Keys); err != nil {
			return err
		}
		d.Rows[d.Active] = r.Current
	}
	d.InProgress = nil
	d.Phase = ""
	j.status = 422
	j.result = reply{Request: j.result.Request, Code: "UNREPRESENTABLE_PERIOD"}
	return j.save(ctx, "period-rejected")
}

func (s *server) stopPrevious(ctx context.Context, j *journal) error {
	d, i := &j.data, j.in
	if held, err := j.undrained(ctx); err != nil {
		return err
	} else if held {
		return errNativeReview
	}
	plan := d.Active
	if d.Keys.SubscriptionGroup != i.partner.Groups[plan] {
		return errNativeReview
	}
	if err := s.native.verifyPartnerKeys(ctx, d.Keys); err != nil {
		return err
	}
	if i.event.Plan != "" {
		// A delayed replay (e.g. after draining a media task) may have
		// crossed the native assignment boundary since admission.
		if err := s.native.preflightPlan(ctx, j.target()); err != nil {
			return err
		}
	}
	out, err := s.native.syncNativePlan(ctx, nativePlanOp{UserID: j.uid, GroupID: i.partner.Groups[plan], LimitUSD: limits[plan], Plan: plan, Prior: d.Rows[plan], Receipt: j.result.Request + "-stop", Reason: i.event.Reason, Revoke: true})
	if err != nil {
		return err
	}
	if out.Current == nil || out.Current.Status != "revoked" {
		return errNativeReview
	}
	d.Rows[plan] = out.Current
	if held, err := j.undrained(ctx); err != nil {
		return err
	} else if held {
		return errNativeReview
	}
	return nil
}

func (s *server) confirmPair(ctx context.Context, j *journal) error {
	d, i := &j.data, j.in
	group := i.partner.Groups[i.event.Plan]
	sub := d.Rows[i.event.Plan]
	if sub == nil || sub.GroupID != group || !sub.ExpiresAt.After(s.now()) {
		return errNativeReview
	}
	if err := s.native.verifyActivePlan(ctx, i.partner, sub); err != nil {
		return err
	}
	k := d.Keys
	if k.SubscriptionID == 0 {
		if d.Managed {
			var err error
			k, err = s.issueManagedPair(ctx, j, group)
			if err != nil {
				return err
			}
		} else {
			if i.subKey <= 0 {
				return errPartnerIdentity
			}
			uid, err := s.native.partnerProfile(ctx, i.token)
			if err != nil {
				return err
			}
			if uid != j.uid {
				return errConflict
			}
			k = partnerKeyPair{UserID: uid, AccountID: j.id, SubscriptionID: i.subKey, WalletID: i.walletKey, SubscriptionGroup: group, WalletGroup: 4}
		}
	} else if k.SubscriptionGroup != group {
		if err := s.native.movePartnerKey(ctx, k, group, j.result.Request+"-move"); err != nil {
			return err
		}
		k.SubscriptionGroup = group
	}
	if err := s.native.verifyPartnerKeys(ctx, k); err != nil {
		return err
	}
	if err := s.native.verifyActivePlan(ctx, i.partner, sub); err != nil {
		return err
	}
	d.Keys = k
	return nil
}
