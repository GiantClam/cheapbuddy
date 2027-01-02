package membership

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
)

// Filter before paging so out-of-scope rows cannot delay legitimate jobs.
const duePartnerScope = `environment=$1 AND partner=$2
	AND (external_id=ANY($3) OR ($4 AND external_id COLLATE "C" ~ $5))`

// RunPartnerJobs only maintains current Free terms and confirmed schedules.
// It never invents a paid renewal or issues a wallet credit.
func (s *server) RunPartnerJobs(ctx context.Context) {
	for {
		if err := s.runDue(ctx); err != nil && ctx.Err() == nil {
			log.Print("partner reconciliation requires attention")
		}
		delay := s.nextWake(ctx)
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-s.wake:
			timer.Stop()
		case <-timer.C:
		}
	}
}

// Native assignments start at dispatch. Wake at the intended UTC second,
// including after restart. Never backdate a late, unrepresentable term.
func (s *server) nextWake(ctx context.Context) time.Duration {
	delay := time.Minute
	for _, p := range s.cfg.Partners {
		var due *time.Time
		if err := s.cfg.Pool.QueryRow(ctx, `SELECT min(due_at) FROM cheapbuddy_integration.partner_bindings
		WHERE due_at IS NOT NULL AND `+duePartnerScope,
			s.cfg.Environment, p.Name, p.Allowed, p.allowsAllOnesagentAccounts(), onesagentAccountPattern).Scan(&due); err != nil || due == nil {
			continue
		}
		if d := due.Sub(s.now()); d < delay {
			if d <= 0 {
				d = time.Second
			}
			delay = d
		}
	}
	return delay
}

type duePartnerBinding struct {
	ID, ExternalID string
	DueAt          time.Time
}

func (s *server) runDue(ctx context.Context) error {
	const batchSize = 100
	cutoff := s.now()
	var first error
	for _, p := range s.cfg.Partners {
		var cursorAt *time.Time
		var cursorID string
		for {
			rows, err := s.cfg.Pool.Query(ctx, `SELECT id,external_id,due_at FROM cheapbuddy_integration.partner_bindings
				WHERE `+duePartnerScope+` AND due_at<=$6
				AND ($7::timestamptz IS NULL OR (due_at,id)>($7,$8::text))
				ORDER BY due_at,id LIMIT $9`, s.cfg.Environment, p.Name, p.Allowed, p.allowsAllOnesagentAccounts(),
				onesagentAccountPattern, cutoff, cursorAt, cursorID, batchSize)
			if err != nil {
				return err
			}
			bindings, err := pgx.CollectRows(rows, pgx.RowToStructByPos[duePartnerBinding])
			if err != nil {
				return err
			}
			for _, binding := range bindings {
				if err := s.runDueBinding(ctx, p, binding); err != nil && err != errBusy && first == nil {
					first = err
				}
			}
			if len(bindings) < batchSize {
				break
			}
			// Advance even if the oldest jobs are locked or keep failing.
			last := bindings[len(bindings)-1]
			cursorAt, cursorID = &last.DueAt, last.ID
		}
	}
	return first
}

func (s *server) runDueBinding(ctx context.Context, p Partner, binding duePartnerBinding) error {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	in := partnerInput{partner: p, id: binding.ID, external: binding.ExternalID}
	return s.withAccount(ctx, in, func(db *pgx.Conn) error {
		j := journal{db: db, in: in}
		if err := j.load(ctx, s.cfg.Environment); err != nil {
			return err
		}
		if j.data.Disabled || j.uid == 0 {
			return nil
		}
		e := j.data.InProgress
		if e == nil {
			e = j.data.Scheduled
		}
		if e != nil && e.Version == j.data.Latest && !j.data.dispatchTime(*e).After(s.now()) {
			j.in.action = "subscription"
			j.in.key = e.ID
			j.in.event = *e
			if err := db.QueryRow(ctx, `SELECT digest FROM cheapbuddy_integration.partner_receipts WHERE binding_id=$1 AND action='subscription' AND idem=$2 AND version=$3`, j.id, e.ID, e.Version).Scan(&j.in.digest); err != nil {
				return err
			}
			if err := j.open(ctx, s.cfg.Environment); err != nil {
				return err
			}
			return s.syncEvent(ctxID(ctx, j.result.Request), &j)
		}
		return s.renewFree(ctx, &j)
	})
}

func (s *server) renewFree(ctx context.Context, j *journal) error {
	d := &j.data
	if d.InProgress != nil || d.Active != "free" || !d.Until.IsZero() || d.NextFree.IsZero() || d.NextFree.After(s.now()) {
		return nil
	}
	prior := d.Rows["free"]
	if prior == nil || prior.GroupID != j.in.partner.Groups["free"] || prior.ID <= 0 {
		return errNativeReview
	}
	if err := s.native.verifyPartnerKeys(ctx, d.Keys); err != nil {
		return err
	}
	receipt := fmt.Sprintf("renew-%s-%d-%d", j.id, prior.ID, prior.ExpiresAt.Unix())
	op := nativePlanOp{UserID: j.uid, Plan: "free", GroupID: prior.GroupID, LimitUSD: limits["free"], Reason: "renewal", Prior: prior, Receipt: receipt, EffectiveAt: d.NextFree}
	out, err := s.native.syncNativePlan(ctx, op)
	if err != nil {
		return err
	}
	if out.Current == nil || out.Current.Status != "active" || out.Current.ID != prior.ID || !out.Current.ExpiresAt.After(prior.ExpiresAt) {
		return errNativeReview
	}
	d.Rows["free"] = out.Current
	d.NextFree = out.Current.ExpiresAt.Add(-24 * time.Hour)
	return j.save(ctx, "extended")
}
