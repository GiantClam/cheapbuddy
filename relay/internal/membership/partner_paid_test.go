package membership

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// Configuration is controlled by the service. An old configuration must
// keep its strict deadlines even after adding activation-based fulfilment.
func TestPartnerPaidBasis(t *testing.T) {
	for _, basis := range []string{"", "contract", "activation", "invalid"} {
		p := testPartner()
		if err := json.Unmarshal([]byte(fmt.Sprintf(`{"paid_term_basis":%q}`, basis)), &p); err != nil {
			t.Fatal(err)
		}
		if (validPartners("production", []Partner{p}) == nil) != (basis != "invalid") {
			t.Fatalf("accepted unexpected policy %q", basis)
		}
	}
}

type paidProvider struct{ *partnerStub }

func (p paidProvider) syncNativePlan(ctx context.Context, op nativePlanOp) (nativePlanResult, error) {
	if op.FromActivation && !op.Revoke {
		if op.Reason == "renewal" {
			op.ExpiresAt = op.Prior.ExpiresAt.Add(op.ExpiresAt.Sub(op.ContractUntil))
		} else {
			op.ExpiresAt = p.now.Add(op.ExpiresAt.Sub(op.EffectiveAt))
		}
	}
	return p.partnerStub.syncNativePlan(ctx, op)
}

func TestPartnerUpgradePreservesWalletAndPaidWindow(t *testing.T) {
	x := partnerSetup(t)
	x.s.cfg.Partners[0].PaidTermBasis = "activation"
	x.s.native = paidProvider{x.f}
	path := x.applyFree()
	*x.f.groups[101].MonthlyUsageUSD = 1.25
	first := x.ev(2, "standard", "upgrade", 30)
	x.f.now = x.f.now.Add(10 * time.Minute)
	x.send(path, "evt2", first, false, 200)
	*x.f.groups[102].MonthlyUsageUSD = 3
	order := x.f.now
	paid := x.ev(3, "pro", "upgrade", 30)
	x.f.now = order.Add(45 * time.Second)
	x.send(path, "evt3", paid, false, 200)
	g := x.f.groups[103]
	if x.f.groups[102].Status != "revoked" || g.Status != "active" || *g.MonthlyUsageUSD != 0 || x.f.moves != 2 {
		t.Fatal("wrong upgrade")
	}
	*g.MonthlyUsageUSD = 4
	until := g.ExpiresAt
	x.f.now = order.Add(nativeMonth)
	cancel := x.ev(4, "free", "cancellation", 0)
	renew := x.ev(5, "pro", "renewal", 30)
	x.f.now = order.Add(4 * time.Hour)
	x.send(path, "evt4", cancel, false, 202)
	x.s.cfg.Partners[0].PaidTermBasis = "contract"
	x.f.now = order.Add(nativeMonth + 10*time.Second)
	for range 2 {
		x.send(path, "evt5", renew, false, 200)
	}
	x.f.now = until
	x.due()
	if g.Status != "active" || !g.ExpiresAt.Equal(until.Add(nativeMonth)) || *g.MonthlyUsageUSD != 4 || x.f.moves != 2 || x.f.assigns != 3 {
		t.Fatal("duplicate renewal or lost deadline")
	}
	refund := strings.Replace(x.ev(6, "free", "full_refund", 0), "evt2", "evt5", 1)
	x.send(path, "evt6", refund, false, 200)
	if g.Status != "revoked" || *x.f.groups[101].MonthlyUsageUSD != 1.25 || x.f.moves != 3 {
		t.Fatal("refund failed")
	}
	var n int
	if err := x.s.cfg.Pool.QueryRow(t.Context(), `SELECT count(*) FROM cheapbuddy_integration.partner_key_refs k JOIN cheapbuddy_integration.partner_bindings b ON b.id=k.binding_id WHERE b.environment=$1 AND ((k.purpose='wallet' AND k.native_id=$2 AND k.group_id=4) OR (k.purpose='subscription' AND k.native_id=$3 AND k.group_id=101))`, x.s.cfg.Environment, x.key2, x.key1).Scan(&n); err != nil || n != 2 {
		t.Fatalf("missing original keys %v", err)
	}
}

func TestPartnerPaidRenewalReadback(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Prior = f.prior(4)
	op.Reason = "renewal"
	op.FromActivation = true
	op.ContractUntil = op.Prior.ExpiresAt.Add(-4 * time.Minute)
	op.EffectiveAt = op.ContractUntil.Add(-nativeMonth)
	op.ExpiresAt = op.ContractUntil
	f.now = op.ContractUntil.Add(-time.Minute)
	op.DispatchAt = f.now
	if _, err := s.syncNativePlan(t.Context(), op); err != nil || len(f.writes) != 0 {
		t.Fatal("withdrawing cancellation should not extend")
	}
	op.ExpiresAt = op.ExpiresAt.Add(nativeMonth)
	op.EffectiveAt = op.ContractUntil
	f.now = op.ContractUntil
	op.DispatchAt = f.now
	f.delay = 2 * time.Second
	if r, err := s.syncNativePlan(t.Context(), op); err != nil || !r.Current.ExpiresAt.Equal(op.Prior.ExpiresAt.Add(nativeMonth)) {
		t.Fatalf("live renewal %v", err)
	}
	f.row.ExpiresAt = f.row.ExpiresAt.Add(time.Hour)
	if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || len(f.writes) != 1 {
		t.Fatal("accepted unverified expiry")
	}
}

func TestPartnerPaidDeadlineAndReplay(t *testing.T) {
	x := partnerSetup(t)
	p := &x.s.cfg.Partners[0]
	if err := json.Unmarshal([]byte(`{"paid_term_basis":"activation"}`), p); err != nil {
		t.Fatal(err)
	}
	x.s.native = paidProvider{x.f}
	path := x.applyFree()
	*x.f.groups[101].MonthlyUsageUSD = 1.25
	paid := x.ev(2, "standard", "upgrade", 31)
	invoiceEnd := x.f.now.Add(31 * 24 * time.Hour)
	x.f.now = x.f.now.Add(81*time.Second + 333*time.Millisecond)
	actual := x.f.now.Add(31 * 24 * time.Hour)
	for range 2 {
		rsp := x.send(path, "evt2", paid, false, 200)
		if rsp["native_expires_at"] != actual.Format(time.RFC3339Nano) || rsp["native_starts_at"] != x.f.now.Format(time.RFC3339Nano) {
			t.Fatalf("missing confirmed period %v", rsp)
		}
	}
	x.f.now = invoiceEnd
	end := x.ev(3, "free", "expiration", 0)
	rsp := x.send(path, "evt3", end, false, 202)
	if rsp["scheduled_for"] != actual.Format(time.RFC3339Nano) || rsp["effective_at"] != invoiceEnd.Format(time.RFC3339Nano) {
		t.Fatalf("wrong end %v", rsp)
	}
	x.due()
	if x.f.groups[102].Status != "active" || x.f.moves != 1 {
		t.Fatal("paid coverage cut short")
	}
	x.f.now = actual
	x.due()
	x.send(path, "evt3", end, false, 200)
	if x.f.groups[102].Status != "revoked" || x.f.moves != 2 || *x.f.groups[101].MonthlyUsageUSD != 1.25 {
		t.Fatal("incorrect Free recovery")
	}
}

func TestPartnerPaidNativeLateAssignment(t *testing.T) {
	for _, days := range []int{28, 29, 30, 31} {
		f, s, op := newNativePlanFixture(t)
		op.FromActivation = true
		op.EffectiveAt = f.now.Add(-1500 * time.Millisecond)
		duration := time.Duration(days) * 24 * time.Hour
		op.ExpiresAt = op.EffectiveAt.Add(duration)
		f.now = f.now.Add(34 * time.Minute)
		f.delay = 2 * time.Second
		start := f.now.Add(f.delay)
		f.lost = true
		if err := s.preflightPlan(t.Context(), op); err != nil {
			t.Fatal(err)
		}
		if _, err := s.syncNativePlan(t.Context(), op); err == nil || len(f.writes) != 1 {
			t.Fatalf("lost response %v", err)
		}
		f.now = f.now.Add(time.Hour)
		r, err := s.syncNativePlan(t.Context(), op)
		if err != nil || !r.Current.StartsAt.Equal(start) || !r.Current.ExpiresAt.Equal(start.Add(duration)) || len(f.writes) != 1 {
			t.Fatalf("lost assignment %v %+v", err, r)
		}
		f.row.StartsAt = op.EffectiveAt.Add(-time.Minute)
		f.row.ExpiresAt = f.row.StartsAt.Add(duration)
		if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) {
			t.Fatal("adopted an earlier term")
		}
	}
}
func TestPartnerPaidNativeLateRenewal(t *testing.T) {
	for _, lag := range []time.Duration{-time.Minute, 5 * time.Minute} {
		f, s, op := newNativePlanFixture(t)
		op.Prior = f.prior(4)
		op.Reason = "renewal"
		op.FromActivation = true
		op.ContractUntil = op.Prior.ExpiresAt.Add(-3 * time.Minute)
		op.EffectiveAt = op.ContractUntil
		op.ExpiresAt = op.ContractUntil.Add(30 * 24 * time.Hour)
		f.now = op.Prior.ExpiresAt.Add(lag)
		op.DispatchAt = f.now
		expected := op.Prior.ExpiresAt.Add(nativeMonth)
		f.delay = 2 * time.Second
		if lag > 0 {
			expected = f.now.Add(f.delay).Add(nativeMonth)
		}
		f.lost = true
		if _, err := s.syncNativePlan(t.Context(), op); err == nil || len(f.writes) != 1 {
			t.Fatalf("expected committed extension %v %v", f.writes, err)
		}
		f.now = f.now.Add(15 * time.Minute)
		r, err := s.syncNativePlan(t.Context(), op)
		if err != nil || !r.Current.ExpiresAt.Equal(expected) || *r.Current.MonthlyUsageUSD != 4 || len(f.writes) != 1 {
			t.Fatalf("renewal %v %v", err, f.writes)
		}
	}
}
func TestPartnerPaidNativeInvalidDuration(t *testing.T) {
	for _, delta := range []time.Duration{-time.Hour, 31 * 24 * time.Hour} {
		f, s, op := newNativePlanFixture(t)
		op.FromActivation = true
		if delta < 0 {
			op.ExpiresAt = op.ExpiresAt.Add(delta)
		} else {
			f.now = f.now.Add(delta)
		}
		if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || len(f.writes) != 0 {
			t.Fatalf("invalid period %v %v", err, f.writes)
		}
	}
}
