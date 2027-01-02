package membership

import (
	"context"
	"fmt"
	"log"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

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
		WHERE environment=$1 AND partner=$2 AND external_id=ANY($3)`, s.cfg.Environment, p.Name, p.Allowed).Scan(&due); err != nil || due == nil {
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
func (s *server) runDue(ctx context.Context) error {
	var first error
	for _, p := range s.cfg.Partners {
		rows, err := s.cfg.Pool.Query(ctx, `SELECT external_id FROM cheapbuddy_integration.partner_bindings
   WHERE environment=$1 AND partner=$2 AND external_id=ANY($3) AND due_at<=$4 ORDER BY due_at LIMIT 100`, s.cfg.Environment, p.Name, p.Allowed, s.now())
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		for _, id := range ids {
			if !slices.Contains(p.Allowed, id) {
				continue
			}
			op, cancel := context.WithTimeout(ctx, 25*time.Second)
			in := partnerInput{partner: p, external: id}
			err = s.withAccount(op, in, func(db *pgx.Conn) error {
				j := journal{db: db, in: in}
				if err := j.load(op, s.cfg.Environment); err != nil {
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
					if err := db.QueryRow(op, `SELECT digest FROM cheapbuddy_integration.partner_receipts WHERE binding_id=$1 AND action='subscription' AND idem=$2 AND version=$3`, j.id, e.ID, e.Version).Scan(&j.in.digest); err != nil {
						return err
					}
					if err := j.open(op, s.cfg.Environment); err != nil {
						return err
					}
					return s.syncEvent(ctxID(op, j.result.Request), &j)
				}
				return s.renewFree(op, &j)
			})
			cancel()
			if err != nil && err != errBusy && first == nil {
				first = err
			}
		}
	}
	return first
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
