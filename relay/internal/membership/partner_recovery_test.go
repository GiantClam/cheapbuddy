package membership

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5"
	"strings"
	"testing"
	"time"
)

func (x *partnerFixture) applyFree() string {
	x.t.Helper()
	path := x.bind()
	x.send(path, "evt1", x.ev(1, "free", "activation", 0), true, 200)
	return path
}
func (x *partnerFixture) due() {
	x.t.Helper()
	if err := x.s.runDue(x.t.Context()); err != nil {
		x.t.Fatal(err)
	}
}
func TestPartnerReconcileScheduleRestart(t *testing.T) {
	x := partnerSetup(t)
	path := x.applyFree()
	start := x.f.now
	x.send(path, "evt2", x.ev(2, "pro", "upgrade", 30), false, 200)
	*x.f.groups[103].MonthlyUsageUSD = 4
	x.f.now = start.Add(30 * 24 * time.Hour)
	cancel := x.ev(3, "free", "cancellation", 0)
	x.f.now = start
	if x.send(path, "evt3", cancel, false, 202)["status"] != "scheduled" {
		t.Fatal("not scheduled")
	}
	renewed := x.ev(4, "pro", "renewal", 60)
	x.send(path, "evt4", renewed, false, 200)
	x.send(path, "evt4", renewed, false, 200)
	x.send(path, "evt3", cancel, false, 409)
	x.f.now = start.Add(30 * 24 * time.Hour)
	x.due()
	if *x.f.groups[103].MonthlyUsageUSD != 4 || x.f.groups[103].Status != "active" {
		t.Fatal("renewal reset or superseded by stale schedule")
	}
	x.f.now = start.Add(60 * 24 * time.Hour)
	down := x.ev(5, "standard", "downgrade", 30)
	x.f.now = start.Add(35 * 24 * time.Hour)
	x.send(path, "evt5", down, false, 202)
	if x.f.groups[102] != nil {
		t.Fatal("downgraded early")
	}
	restart, err := New(x.s.cfg)
	if err != nil {
		t.Fatal(err)
	}
	restart.native = x.f
	restart.now = x.s.now
	x.s = restart
	x.f.now = start.Add(60 * 24 * time.Hour)
	x.due()
	x.due()
	x.send(path, "evt5", down, false, 200)
	if x.f.moves != 2 || x.f.groups[102].Status != "active" || x.f.groups[103].Status != "revoked" {
		t.Fatal("schedule not applied exactly once")
	}
	x.f.now = start.Add(90 * 24 * time.Hour)
	x.send(path, "evt6", x.ev(6, "free", "expiration", 0), false, 200)
	if x.f.groups[101].Status != "active" {
		t.Fatal("free not resumed")
	}
}
func TestFreeMaintenanceNoCalendarReset(t *testing.T) {
	x := partnerSetup(t)
	start := time.Date(2027, time.January, 30, 10, 0, 0, 0, time.UTC)
	x.f.now = start
	x.applyFree()
	g := x.f.groups[101]
	*g.MonthlyUsageUSD = 1.5
	x.f.now = start.Add(48 * time.Hour)
	x.due()
	if !g.ExpiresAt.Equal(start.Add(30 * 24 * time.Hour)) {
		t.Fatal("early reset")
	}
	x.f.now = start.Add(29 * 24 * time.Hour)
	x.due()
	x.due()
	if !g.ExpiresAt.After(start.Add(30*24*time.Hour)) || *g.MonthlyUsageUSD != 1.5 || x.f.assigns != 1 {
		t.Fatal("bad free renewal")
	}
}

func TestPartnerOpaqueTimeoutAndProof(t *testing.T) {
	x := partnerSetup(t)
	x.f.lost = true
	body := strings.Replace(userOne, "}", `,"email":"new@example.test"}`, 1)
	if x.send("/v1/users", "uid", body, false, 202)["status"] != "pending" {
		t.Fatal("lost write misreported")
	}
	x.send("/v1/users", "uid", body, false, 202)
	x.f.user++
	x.send("/v1/users", "uid", body, true, 409)
	x.f.user--
	x.send("/v1/users", "uid", body, true, 201)
	if x.f.provisions != 1 {
		t.Fatal("create twice")
	}
	x.f.user++
	x.send("/v1/users", "uid", body, true, 409)
}
func TestPartnerLockAndUnevenPeriod(t *testing.T) {
	x := partnerSetup(t)
	path := x.applyFree()
	in := partnerInput{external: pilotOne, partner: x.s.cfg.Partners[0]}
	if err := x.s.withAccount(t.Context(), in, func(_ *pgx.Conn) error {
		x.send(path, "evt2", x.ev(2, "standard", "upgrade", 30), false, 429)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	odd := strings.Replace(x.ev(2, "standard", "upgrade", 30), x.f.now.Add(30*24*time.Hour).Format(time.RFC3339), x.f.now.Add(30*24*time.Hour-time.Second).Format(time.RFC3339), 1)
	x.send(path, "evt2", odd, false, 422)
	if x.f.groups[101].Status != "active" || x.f.moves != 0 {
		t.Fatal("revoked before admission")
	}
}

func TestPartnerMigrationAndInflight(t *testing.T) {
	x := partnerSetup(t)
	db := x.s.cfg.Pool
	_, err := db.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.onesagent_accounts(environment,external_id,email,marker,key_hash,key_box,user_id,disabled,valid_until,in_flight)
 VALUES ($1,$2,$1||'@example.test',$1,$1,'test',$3,true,now()-interval '1 day',1)`, x.s.cfg.Environment, pilotOne, x.f.user)
	if err != nil {
		t.Fatal(err)
	}
	x.send("/v1/users", "open", userOne, false, 202)
	x.send("/v1/users", "open", userOne, true, 202)
	if _, err = db.Exec(t.Context(), `UPDATE cheapbuddy_integration.onesagent_accounts SET in_flight=0 WHERE environment=$1`, x.s.cfg.Environment); err != nil {
		t.Fatal(err)
	}
	path := x.applyFree()
	_, err = db.Exec(t.Context(), `INSERT INTO cheapbuddy_integration.media_requests(request_id,cheapbuddy_user_id,api_key_id,reservation_id,billing_status)
 VALUES ($1,$2,$3,$1,'reserved')`, x.s.cfg.Environment, x.f.user, x.key1)
	if err != nil {
		t.Fatal(err)
	}
	upgrade := x.ev(2, "pro", "upgrade", 30)
	x.send(path, "evt2", upgrade, false, 202)
	if x.f.groups[101].Status != "active" || x.f.moves != 0 {
		t.Fatal("in flight switch")
	}
	if _, err = db.Exec(t.Context(), `UPDATE cheapbuddy_integration.media_requests SET billing_status='settled' WHERE request_id=$1`, x.s.cfg.Environment); err != nil {
		t.Fatal(err)
	}
	x.send(path, "evt2", upgrade, false, 200)
	x.send(path, "evt3", strings.Replace(x.ev(3, "free", "full_refund", 0), "evt2", "old-invoice", 1), false, 409)
	x.send(path, "evt3", x.ev(3, "", "deactivation", 0), false, 202)
	if x.f.groups[103].Status != "active" {
		t.Fatal("revoked before user consent")
	}
	x.send(path, "evt3", x.ev(3, "", "deactivation", 0), true, 200)
}

func TestPartnerRejectInvalidEvents(t *testing.T) {
	x := partnerSetup(t)
	path := x.applyFree()
	sample := x.ev(2, "pro", "upgrade", 30)
	for _, change := range [][2]string{{"upgrade", "unknown"}, {"pro", "free"}, {"active", "disabled"}, {"evt2", "stale"}, {`"version":2`, `"version":0`}, {"expires_at", "amount"}, {"Z", "-01:00"}} {
		x.send(path, "evt2", strings.ReplaceAll(sample, change[0], change[1]), false, 400)
	}
	for _, why := range []string{"activation", "renewal", "downgrade"} {
		x.send(path, "evt2", x.ev(2, "pro", why, 30), false, 409)
	}
	x.send(path, "evt2", sample, false, 200)
	x.send(path, "evt3", x.ev(3, "pro", "upgrade", 30), false, 409)
	x.send(path, "evt3", x.ev(3, "standard", "downgrade", 30), false, 409)
	x.send(path, "evt3", x.ev(3, "free", "cancellation", 0), false, 409)
	x.key1++
	x.key2++
	x.send(path, "evt2", sample, true, 409)
	x.token = "invalid"
	x.send(path, "evt3", sample, false, 401)
}

type lostMove struct {
	*partnerStub
	called bool
}

func (f *lostMove) movePartnerKey(ctx context.Context, k partnerKeyPair, g int64, r string) error {
	if !f.called {
		f.called = true
		return errPartnerIdentity
	}
	return f.partnerStub.movePartnerKey(ctx, k, g, r)
}
func TestPartnerRecoverMoveOnly(t *testing.T) {
	x := partnerSetup(t)
	path := x.applyFree()
	x.s.native = &lostMove{partnerStub: x.f}
	upgrade := x.ev(2, "pro", "upgrade", 30)
	x.send(path, "evt2", upgrade, false, 202)
	x.send(path, "evt3", x.ev(3, "free", "full_refund", 0), false, 409)
	x.send(path, "evt2", upgrade, false, 200)
	if x.f.assigns != 2 || x.f.moves != 1 {
		t.Fatal(fmt.Sprint(x.f.assigns, " ", x.f.moves))
	}
}

type missedWindow struct{ *partnerStub }

func (f missedWindow) syncNativePlan(ctx context.Context, op nativePlanOp) (nativePlanResult, error) {
	if op.Plan == "pro" && !op.Revoke {
		return nativePlanResult{}, errWindowMissed
	}
	return f.partnerStub.syncNativePlan(ctx, op)
}
func TestPartnerLateBeforeAssignRestoresOriginal(t *testing.T) {
	x := partnerSetup(t)
	path := x.applyFree()
	current := x.f.groups[101]
	*current.MonthlyUsageUSD = 1.25
	expires := current.ExpiresAt
	x.s.native = missedWindow{x.f}
	up := x.ev(2, "pro", "upgrade", 30)
	for range 2 {
		x.send(path, "evt2", up, false, 422)
	}
	if x.f.groups[103] != nil || current.Status != "active" || *current.MonthlyUsageUSD != 1.25 || !current.ExpiresAt.Equal(expires) || x.f.moves != 0 {
		t.Fatal("failed to restore verified prior")
	}
}
func TestPartnerConfirmationRejectsConflictingNativePlans(t *testing.T) {
	x := partnerSetup(t)
	path := x.bind()
	event := x.ev(1, "free", "activation", 0)
	x.send(path, "evt1", event, false, 202)
	x.f.groups[102] = &subscription{Status: "active"}
	x.send(path, "evt1", event, true, 202)
	delete(x.f.groups, 102)
	x.send(path, "evt1", event, true, 200)
}
func TestPartnerNativeExclusivePlan(t *testing.T) {
	f, s, _ := newNativePlanFixture(t)
	want := f.prior(0)
	p := Partner{Groups: map[string]int64{"free": 41, "standard": 42, "pro": 43}}
	if err := s.verifyActivePlan(t.Context(), p, want); err != nil {
		t.Fatal(err)
	}
	f.row.ID++
	if err := s.verifyActivePlan(t.Context(), p, want); err == nil {
		t.Fatal("accepted wrong native ID")
	}
	f.row = nil
	if err := s.verifyActivePlan(t.Context(), p, want); err == nil {
		t.Fatal("accepted missing native ID")
	}
}
