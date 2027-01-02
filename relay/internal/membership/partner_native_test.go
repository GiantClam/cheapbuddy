package membership

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Model the native boundary, including soft deletion, lazy window activation,
// ID-only write responses and a dropped response after a committed write.
type nativePlanFixture struct {
	t             *testing.T
	now           time.Time
	group         group
	row           *subscription
	notes         string
	writes        []string
	lost          bool
	afterWrite    func()
	failurePath   string
	failureStatus int
	delay         time.Duration
}

func newNativePlanFixture(t *testing.T) (*nativePlanFixture, *server, nativePlanOp) {
	t.Helper()
	now := time.Date(2027, 1, 31, 13, 0, 0, 0, time.UTC)
	g := group{ID: 41, Status: "active", Platform: "composite", SubscriptionType: "subscription",
		MonthlyLimitUSD: 10, RateMultiplier: 0.5, IsExclusive: true, AllowImage: new(bool)}
	g.ModelAllowlist.Enabled = true
	g.ModelAllowlist.Models = []string{"test-model"}
	f := &nativePlanFixture{t: t, now: now, group: g}
	s := &server{cfg: Config{Sub2APIURL: "https://native.invalid", AdminKey: "fixture"}, client: &http.Client{Transport: f}, now: func() time.Time { return f.now }}
	op := nativePlanOp{UserID: 23, GroupID: g.ID, LimitUSD: 10, Plan: "pro", Reason: "upgrade", Receipt: "opaque-001", EffectiveAt: now, ExpiresAt: now.AddDate(0, 0, 28)}
	return f, s, op
}

func TestNativePlanImageGroupRequiresExactModel(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	*f.group.AllowImage = true
	if err := s.checkPlanGroup(t.Context(), op.GroupID, op.LimitUSD); !errors.Is(err, errPlanConfig) {
		t.Fatalf("unexpected image-enabled group result: %v", err)
	}
	s.cfg.SubscriptionImageGroupID = op.GroupID
	f.group.ModelAllowlist.Models = append(f.group.ModelAllowlist.Models, "gpt-image-2.6-*")
	if err := s.checkPlanGroup(t.Context(), op.GroupID, op.LimitUSD); !errors.Is(err, errPlanConfig) {
		t.Fatalf("wildcard must not replace the exact model: %v", err)
	}
	f.group.ModelAllowlist.Models = append(f.group.ModelAllowlist.Models, "gpt-image-2.6")
	if err := s.checkPlanGroup(t.Context(), op.GroupID, op.LimitUSD); err != nil {
		t.Fatal(err)
	}
}

func (f *nativePlanFixture) prior(used float64) *subscription {
	start := f.now.AddDate(0, 0, -10)
	row := subscription{ID: 71, UserID: 23, GroupID: 41, StartsAt: start, ExpiresAt: start.AddDate(0, 0, 30), Status: "active", MonthlyWindowStart: &start, MonthlyUsageUSD: &used}
	f.row = &row
	prior := row
	return &prior
}

func (f *nativePlanFixture) listedRow() subscription {
	row := *f.row
	if row.MonthlyWindowStart != nil {
		next := row.MonthlyWindowStart.Add(30 * 24 * time.Hour)
		if next.Before(row.ExpiresAt) && !next.After(f.now) {
			row.MonthlyWindowStart = nil
			row.MonthlyUsageUSD = new(float64)
		}
	}
	return row
}

func (f *nativePlanFixture) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Header.Get("x-api-key") != "fixture" || !strings.HasPrefix(r.URL.Path, "/api/v1/admin/") {
		f.t.Fatalf("unexpected admin request %s", r.URL.Path)
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/admin")
	if path == f.failurePath {
		return &http.Response{StatusCode: f.failureStatus, Body: io.NopCloser(strings.NewReader(`{"code":1}`))}, nil
	}
	var data any
	switch {
	case r.Method == "POST":
		f.now = f.now.Add(f.delay)
		data = f.write(r, path)
		if f.afterWrite != nil {
			f.afterWrite()
		}
		if f.lost {
			f.lost = false
			return nil, context.DeadlineExceeded
		}
	case path == "/groups/41":
		data = f.group
	case path == "/users/23/subscriptions":
		rows := []subscription{{ID: 5, UserID: 23, GroupID: 8}}
		if f.row != nil && f.row.Status != "revoked" {
			rows = append(rows, f.listedRow())
		}
		data = rows
	case path == "/subscriptions":
		q := r.URL.Query()
		if q.Get("user_id") != "23" || q.Get("group_id") != "41" || q.Get("status") != "revoked" {
			f.t.Fatal("unscoped lookup")
		}
		rows := []subscription{}
		if f.row != nil && f.row.Status == "revoked" {
			rows = append(rows, f.listedRow())
		}
		data = map[string]any{"page": 1, "pages": len(rows), "total": len(rows), "items": rows}
	case f.row != nil && path == fmt.Sprintf("/subscriptions/%d", f.row.ID) && f.row.Status != "revoked":
		data = struct {
			*subscription
			Notes string `json:"notes"`
		}{f.row, f.notes}
	default:
		f.t.Fatalf("unexpected request %s %s", r.Method, path)
	}
	b, err := json.Marshal(map[string]any{"code": 0, "data": data})
	if err != nil {
		f.t.Fatal(err)
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(b)))}, nil
}

func (f *nativePlanFixture) write(r *http.Request, path string) any {
	f.writes = append(f.writes, path)
	if r.Body == nil && r.Header.Get("Idempotency-Key") != "" {
		f.t.Fatal("bodyless POST must not enable automatic transport replay")
	}
	var body map[string]any
	if r.Body != nil && r.Body != http.NoBody {
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			f.t.Fatal(err)
		}
	}
	switch path {
	case "/subscriptions/assign":
		if len(body) != 4 || body["user_id"] != float64(23) || body["group_id"] != float64(41) || body["notes"] != "opaque-001" {
			f.t.Fatalf("invalid assign body %v", body)
		}
		f.notes = body["notes"].(string)
		used := 0.0
		f.row = &subscription{ID: 72, UserID: 23, GroupID: 41, StartsAt: f.now, ExpiresAt: f.now.AddDate(0, 0, int(body["validity_days"].(float64))), Status: "active", MonthlyUsageUSD: &used}
	case "/subscriptions/71/revoke":
		f.row.Status = "revoked"
		at := f.now
		f.row.RevokedAt = &at
		return map[string]string{"message": "revoked"}
	case "/subscriptions/71/restore":
		f.row.Status = "active"
		if !f.row.ExpiresAt.After(f.now) {
			f.row.Status = "expired"
		}
		f.row.RevokedAt = nil
	case "/subscriptions/71/extend":
		if len(body) != 1 || r.Header.Get("Idempotency-Key") != "opaque-001" {
			f.t.Fatalf("invalid extend %v", body)
		}
		base := f.row.ExpiresAt
		if base.Before(f.now) {
			base = f.now
		}
		f.row.ExpiresAt = base.AddDate(0, 0, int(body["days"].(float64)))
		f.row.Status = "active"
	default:
		f.t.Fatalf("unexpected mutation %s", path)
	}
	return map[string]int64{"id": f.row.ID}
}

func TestPartnerNativeAssignAndLostResponse(t *testing.T) {
	for _, days := range []int{28, 29, 30, 31} {
		t.Run(fmt.Sprint(days), func(t *testing.T) {
			f, s, op := newNativePlanFixture(t)
			op.ExpiresAt = f.now.AddDate(0, 0, days)
			f.lost = true
			if _, err := s.syncNativePlan(t.Context(), op); err == nil || errors.Is(err, errNativeReview) {
				t.Fatalf("expected retryable timeout, got %v", err)
			}
			f.now = f.now.Add(time.Minute)
			out, err := s.syncNativePlan(t.Context(), op)
			if err != nil || out.Current == nil || out.Current.ID != 72 || !out.Current.ExpiresAt.Equal(op.ExpiresAt) || *out.Current.MonthlyUsageUSD != 0 || len(f.writes) != 1 {
				t.Fatalf("retry: %+v %v %v", out.Current, err, f.writes)
			}
			for _, bad := range []string{"", "other", "opaque-001-other"} {
				f.notes = bad
				if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || len(f.writes) != 1 {
					t.Fatalf("adopted foreign subscription: %v", err)
				}
			}
		})
	}
}

func TestPartnerNativePreflightIsReadOnly(t *testing.T) {
	for name, arrange := range map[string]func(*nativePlanFixture, *nativePlanOp){
		"unowned active": func(f *nativePlanFixture, op *nativePlanOp) { f.prior(0) },
		"missing owned":  func(f *nativePlanFixture, op *nativePlanOp) { op.Prior = f.prior(0); f.row = nil },
		"unowned revoked": func(f *nativePlanFixture, op *nativePlanOp) {
			f.prior(0)
			f.row.Status = "revoked"
			f.row.RevokedAt = &f.now
		},
		"delay":          func(f *nativePlanFixture, op *nativePlanOp) { f.now = f.now.Add(time.Second) },
		"fractional day": func(f *nativePlanFixture, op *nativePlanOp) { op.ExpiresAt = op.ExpiresAt.Add(time.Nanosecond) },
		"subsecond start": func(f *nativePlanFixture, op *nativePlanOp) {
			op.EffectiveAt = f.now.Add(-time.Millisecond)
			op.ExpiresAt = op.ExpiresAt.Add(-time.Millisecond)
		},
		"wrong renewal anchor": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Prior = f.prior(0)
			op.Reason = "renewal"
			op.ExpiresAt = op.ExpiresAt.Add(time.Second)
		},
	} {
		t.Run(name, func(t *testing.T) {
			f, s, op := newNativePlanFixture(t)
			arrange(f, &op)
			if err := s.preflightPlan(t.Context(), op); !errors.Is(err, errNativeReview) || len(f.writes) > 0 {
				t.Fatalf("preflight: %v %v", err, f.writes)
			}
		})
	}
}

func TestPartnerNativeSecondPrecision(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	f.now = f.now.Add(234 * time.Millisecond)
	if err := s.preflightPlan(t.Context(), op); err != nil || len(f.writes) > 0 {
		t.Fatalf("preflight: %v %v", err, f.writes)
	}
	out, err := s.syncNativePlan(t.Context(), op)
	if err != nil || out.Current == nil || !out.Current.ExpiresAt.Equal(op.ExpiresAt.Add(234*time.Millisecond)) {
		t.Fatalf("assign: %+v %v", out.Current, err)
	}
	f, s, op = newNativePlanFixture(t)
	f.now = f.now.Add(322 * time.Millisecond)
	op.Prior = f.prior(4)
	op.Reason = "renewal"
	if err := s.preflightPlan(t.Context(), op); err != nil || len(f.writes) > 0 {
		t.Fatalf("renew preflight: %v %v", err, f.writes)
	}
	if out, err = s.syncNativePlan(t.Context(), op); err != nil || !out.Current.ExpiresAt.Equal(op.ExpiresAt.Add(322*time.Millisecond)) {
		t.Fatalf("renew: %+v %v", out.Current, err)
	}
}

func TestPartnerNativeDeadlineRechecked(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	if err := s.preflightPlan(t.Context(), op); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(time.Second)
	if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || len(f.writes) > 0 {
		t.Fatalf("late dispatch: %v %v", err, f.writes)
	}
}

func TestPartnerNativeRevokedPaidGroupNeedsNewTerm(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Prior = f.prior(6)
	f.row.Status, op.Prior.Status = "revoked", "revoked"
	f.row.RevokedAt, op.Prior.RevokedAt = &f.now, &f.now
	for range 2 {
		if err := s.preflightPlan(t.Context(), op); err != nil {
			t.Fatal(err)
		}
		out, err := s.syncNativePlan(t.Context(), op)
		if err != nil || out.Current == nil || out.Current.ID == op.Prior.ID || *out.Current.MonthlyUsageUSD != 0 {
			t.Fatalf("new cycle: %+v %v", out.Current, err)
		}
	}
	if fmt.Sprint(f.writes) != "[/subscriptions/assign]" {
		t.Fatal(f.writes)
	}
}

func TestPartnerNativePaidRestorePreservesTerm(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Prior = f.prior(3.25)
	op.Prior.Status, f.row.Status = "revoked", "revoked"
	op.Prior.RevokedAt, f.row.RevokedAt = &f.now, &f.now
	op.Reason, op.ExpiresAt = "renewal", op.Prior.ExpiresAt
	// Simulate a pre-dispatch rollback whose restore response was lost.
	f.lost = true
	if _, err := s.syncNativePlan(t.Context(), op); err == nil || len(f.writes) != 1 {
		t.Fatalf("expected lost restore, got %v %v", err, f.writes)
	}
	out, err := s.syncNativePlan(t.Context(), op)
	if err != nil || !nativeSameTerm(op.Prior, out.Current) || out.Current.Status != "active" ||
		*out.Current.MonthlyUsageUSD != 3.25 || fmt.Sprint(f.writes) != "[/subscriptions/71/restore]" {
		t.Fatalf("expected the same paid period, got %+v %v %v", out.Current, err, f.writes)
	}
}

func TestPartnerNativeFreeRollover(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Plan, op.LimitUSD, op.Reason, op.ExpiresAt = "free", 2, "activation", time.Time{}
	f.group.MonthlyLimitUSD = 2
	op.Prior = f.prior(1.25)
	f.now = op.Prior.ExpiresAt.Add(-time.Hour)
	out, err := s.syncNativePlan(t.Context(), op)
	if err != nil || out.Current == nil || !out.Current.ExpiresAt.Equal(op.Prior.ExpiresAt.AddDate(0, 0, 30)) {
		t.Fatalf("free maintenance: %+v %v", out.Current, err)
	}
	f.now = f.now.Add(2 * time.Hour)
	op.Prior = out.Current
	op.Revoke = true
	out, err = s.syncNativePlan(t.Context(), op)
	if err != nil || out.Current == nil || out.Current.Status != "revoked" {
		t.Fatalf("revoke: %+v %v", out.Current, err)
	}
	op.Prior = out.Current
	op.Reason, op.Revoke = "full_refund", false
	if err := s.preflightPlan(t.Context(), op); err != nil {
		t.Fatal(err)
	}
	out, err = s.syncNativePlan(t.Context(), op)
	if err != nil || out.Current == nil || out.Current.Status != "active" || *out.Current.MonthlyUsageUSD != 1.25 {
		t.Fatalf("restore: %+v %v", out.Current, err)
	}
	if fmt.Sprint(f.writes) != "[/subscriptions/71/extend /subscriptions/71/revoke /subscriptions/71/restore]" {
		t.Fatal(f.writes)
	}
}

func TestPartnerNativeOpenFreeOnce(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	f.group.MonthlyLimitUSD = 2
	op.Plan, op.LimitUSD, op.Reason, op.ExpiresAt = "free", 2, "activation", time.Time{}
	start := f.now
	for range 2 {
		if err := s.preflightPlan(t.Context(), op); err != nil {
			t.Fatal(err)
		}
		out, err := s.syncNativePlan(t.Context(), op)
		if err != nil || out.Current == nil || !out.Current.ExpiresAt.Equal(start.AddDate(0, 0, 30)) {
			t.Fatalf("free assignment %+v %v", out.Current, err)
		}
		f.now = f.now.Add(24 * time.Hour)
	}
	if fmt.Sprint(f.writes) != "[/subscriptions/assign]" {
		t.Fatal(f.writes)
	}
}

func TestPartnerNativeExpiredFreeUsesNativeClock(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Plan, op.LimitUSD, op.Reason, op.ExpiresAt = "free", 2, "renewal", time.Time{}
	f.group.MonthlyLimitUSD = 2
	op.Prior = f.prior(1.25)
	f.now = op.Prior.ExpiresAt.Add(150 * time.Millisecond)
	f.delay = 35 * time.Millisecond
	f.row.Status = "expired"
	for range 2 {
		out, err := s.syncNativePlan(t.Context(), op)
		if err != nil || out.Current == nil || !out.Current.ExpiresAt.Equal(f.now.AddDate(0, 0, 30)) {
			t.Fatalf("expired free %+v %v", out.Current, err)
		}
	}
	if fmt.Sprint(f.writes) != "[/subscriptions/71/extend]" {
		t.Fatal(f.writes)
	}
}

func newNativeMutationFixture(t *testing.T, action string) (*nativePlanFixture, *server, nativePlanOp) {
	t.Helper()
	f, s, op := newNativePlanFixture(t)
	op.Prior = f.prior(1.25)
	switch action {
	case "revoke":
		op.Revoke = true
	case "restore":
		op.Plan, op.LimitUSD, op.Reason, op.ExpiresAt = "free", 2, "full_refund", time.Time{}
		f.group.MonthlyLimitUSD = 2
		op.Prior.Status, f.row.Status = "revoked", "revoked"
		op.Prior.RevokedAt, f.row.RevokedAt = &f.now, &f.now
	case "extend":
		op.Reason = "renewal"
	}
	return f, s, op
}

func TestPartnerNativeWriteRecovery(t *testing.T) {
	for _, action := range []string{"revoke", "restore", "extend"} {
		t.Run(action, func(t *testing.T) {
			f, s, op := newNativeMutationFixture(t, action)
			f.lost = true
			if _, err := s.syncNativePlan(t.Context(), op); err == nil || errors.Is(err, errNativeReview) {
				t.Fatalf("timeout %v", err)
			}
			out, err := s.syncNativePlan(t.Context(), op)
			if err != nil || out.Current == nil || *out.Current.MonthlyUsageUSD != 1.25 || len(f.writes) != 1 {
				t.Fatalf("%+v %v %v", out.Current, err, f.writes)
			}
		})
	}
}

func TestPartnerNativeErrorClasses(t *testing.T) {
	for _, tc := range []struct {
		path   string
		status int
		want   error
	}{
		{"/groups/41", 404, errPlanConfig},
		{"/groups/41", 503, errNativePlanUnavailable},
		{"/users/23/subscriptions", 429, errNativePlanUnavailable},
		{"/subscriptions", 503, errNativePlanUnavailable},
		{"/subscriptions/assign", 409, errNativeReview},
		{"/subscriptions/72", 404, errNativeReview},
	} {
		f, s, op := newNativePlanFixture(t)
		f.failurePath, f.failureStatus = tc.path, tc.status
		if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, tc.want) {
			t.Errorf("%s status %d: %v", tc.path, tc.status, err)
		}
	}
}

func TestPartnerNativeRefusesChangedUsageAfterMutation(t *testing.T) {
	for _, action := range []string{"revoke", "restore", "extend"} {
		t.Run(action, func(t *testing.T) {
			f, s, op := newNativeMutationFixture(t, action)
			f.afterWrite = func() { f.row.MonthlyUsageUSD = new(float64) }
			if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || len(f.writes) != 1 {
				t.Fatalf("mutation: %v %v", err, f.writes)
			}
		})
	}
}

func TestPartnerNativeRenewOnlyMissingDays(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Prior = f.prior(4)
	op.Reason = "renewal"
	op.ExpiresAt = op.Prior.ExpiresAt.AddDate(0, 0, 31)
	for range 2 {
		out, err := s.syncNativePlan(t.Context(), op)
		if err != nil || out.Current == nil || !out.Current.ExpiresAt.Equal(op.ExpiresAt) || *out.Current.MonthlyUsageUSD != 4 || !out.Current.MonthlyWindowStart.Equal(*op.Prior.MonthlyWindowStart) {
			t.Fatalf("renewed: %+v, %v", out.Current, err)
		}
	}
	if fmt.Sprint(f.writes) != "[/subscriptions/71/extend]" {
		t.Fatalf("writes %v", f.writes)
	}
}

func TestPartnerNativeRevokeRefund(t *testing.T) {
	for _, used := range []float64{1.25, 2} {
		f, s, op := newNativePlanFixture(t)
		f.group.MonthlyLimitUSD = 2
		op.Plan, op.LimitUSD, op.ExpiresAt = "free", 2, time.Time{}
		op.Prior = f.prior(0)
		f.row.MonthlyUsageUSD = &used
		op.Revoke = true
		revoked, err := s.syncNativePlan(t.Context(), op)
		if err != nil || revoked.Current == nil || revoked.Current.Status != "revoked" || *revoked.Current.MonthlyUsageUSD != used {
			t.Fatalf("revoke: %+v %v", revoked.Current, err)
		}
		if _, err := s.syncNativePlan(t.Context(), op); err != nil {
			t.Fatal(err)
		}
		op.Prior = revoked.Current
		op.Revoke, op.Reason = false, "full_refund"
		for range 2 {
			out, err := s.syncNativePlan(t.Context(), op)
			if err != nil || out.Current == nil || out.Current.Status != "active" || *out.Current.MonthlyUsageUSD != used || !out.Current.MonthlyWindowStart.Equal(*op.Prior.MonthlyWindowStart) {
				t.Fatalf("refund: %+v %v", out.Current, err)
			}
		}
		if fmt.Sprint(f.writes) != "[/subscriptions/71/revoke /subscriptions/71/restore]" {
			t.Fatalf("writes %v", f.writes)
		}
	}
}

func TestPartnerNativeExpiredRevokeAndFreeRenewal(t *testing.T) {
	f, s, op := newNativePlanFixture(t)
	op.Prior = f.prior(1.25)
	f.now = op.Prior.ExpiresAt
	f.row.Status = "expired"
	op.Revoke = true
	out, err := s.syncNativePlan(t.Context(), op)
	if err != nil || out.Current == nil || out.Current.Status != "revoked" {
		t.Fatalf("expired revoke: %+v %v", out.Current, err)
	}
	f.group.MonthlyLimitUSD = 2
	op.Prior = out.Current
	op.Revoke, op.Plan, op.LimitUSD, op.Reason, op.ExpiresAt = false, "free", 2, "expiration", time.Time{}
	for range 2 {
		out, err = s.syncNativePlan(t.Context(), op)
		if err != nil || out.Current == nil || !out.Current.ExpiresAt.Equal(f.now.AddDate(0, 0, 30)) || *out.Current.MonthlyUsageUSD != 1.25 {
			t.Fatalf("renew free: %+v %v", out.Current, err)
		}
	}
	if fmt.Sprint(f.writes) != "[/subscriptions/71/revoke /subscriptions/71/restore /subscriptions/71/extend]" {
		t.Fatal(f.writes)
	}
}

func TestPartnerNativeRefusesAmbiguousChanges(t *testing.T) {
	for name, arrange := range map[string]func(*nativePlanFixture, *nativePlanOp){
		"future":              func(f *nativePlanFixture, op *nativePlanOp) { op.EffectiveAt = f.now.Add(time.Hour) },
		"fractional":          func(f *nativePlanFixture, op *nativePlanOp) { op.ExpiresAt = op.ExpiresAt.Add(time.Second) },
		"clamped":             func(f *nativePlanFixture, op *nativePlanOp) { op.ExpiresAt = f.now.AddDate(90, 0, 0) },
		"missing paid expiry": func(f *nativePlanFixture, op *nativePlanOp) { op.ExpiresAt = time.Time{} },
		"missing receipt":     func(f *nativePlanFixture, op *nativePlanOp) { op.Receipt = "" },
		"unowned":             func(f *nativePlanFixture, op *nativePlanOp) { f.prior(0) },
		"unowned revoke":      func(f *nativePlanFixture, op *nativePlanOp) { f.prior(0); op.Revoke = true },
		"wrong ID":            func(f *nativePlanFixture, op *nativePlanOp) { op.Prior = f.prior(0); op.Prior.ID++; op.Revoke = true },
		"wrong user":          func(f *nativePlanFixture, op *nativePlanOp) { op.Prior = f.prior(0); f.row.UserID++; op.Revoke = true },
		"wrong group": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Prior = f.prior(0)
			op.Prior.GroupID++
			op.Revoke = true
		},
		"replacement term": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Prior = f.prior(0)
			f.row.ExpiresAt = op.ExpiresAt
			op.Revoke = true
		},
		"missing prior": func(f *nativePlanFixture, op *nativePlanOp) { op.Prior = f.prior(0); f.row = nil },
		"shorter": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Reason = "renewal"
			op.Prior = f.prior(2)
			op.ExpiresAt = f.now.AddDate(0, 0, 10)
		},
		"partial extension": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Reason = "renewal"
			op.Prior = f.prior(2)
			op.ExpiresAt = op.ExpiresAt.Add(time.Minute)
		},
		"suspended": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Reason = "renewal"
			op.Prior = f.prior(2)
			f.row.Status = "suspended"
		},
		"reuse paid with spend": func(f *nativePlanFixture, op *nativePlanOp) { op.Prior = f.prior(4) },
		"refund lost evidence": func(f *nativePlanFixture, op *nativePlanOp) {
			op.Prior = f.prior(1.25)
			f.group.MonthlyLimitUSD = 2
			op.Plan, op.LimitUSD, op.Reason, op.ExpiresAt = "free", 2, "full_refund", time.Time{}
			op.Prior.Status, f.row.Status = "revoked", "revoked"
			op.Prior.RevokedAt, f.row.RevokedAt = &f.now, &f.now
			f.row.MonthlyWindowStart = nil
			f.row.MonthlyUsageUSD = new(float64)
		},
	} {
		t.Run(name, func(t *testing.T) {
			f, s, op := newNativePlanFixture(t)
			arrange(f, &op)
			if out, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || out.Current != nil || len(f.writes) != 0 {
				t.Fatalf("unexpected result %+v %v %v", out, err, f.writes)
			}
		})
	}
}

func TestPartnerNativeChecksGroupBeforeMutation(t *testing.T) {
	t.Run("exclusive half-rate composite", func(t *testing.T) {
		f, s, op := newNativePlanFixture(t)
		if err := s.checkPlanGroup(t.Context(), op.GroupID, op.LimitUSD); err != nil || len(f.writes) > 0 {
			t.Fatalf("unexpected result %v %v", err, f.writes)
		}
	})
	for name, change := range map[string]func(*group){
		"wrong id":           func(g *group) { g.ID++ },
		"inactive":           func(g *group) { g.Status = "disabled" },
		"wallet":             func(g *group) { g.SubscriptionType = "standard" },
		"amount":             func(g *group) { g.MonthlyLimitUSD = 5 },
		"rate":               func(g *group) { g.RateMultiplier = 0 },
		"fallback":           func(g *group) { other := int64(4); g.InvalidFallback = &other },
		"nonexclusive":       func(g *group) { g.IsExclusive = false },
		"images enabled":     func(g *group) { *g.AllowImage = true },
		"image policy unset": func(g *group) { g.AllowImage = nil },
		"disabled allowlist": func(g *group) { g.ModelAllowlist.Enabled = false },
		"empty allowlist":    func(g *group) { g.ModelAllowlist.Models = nil },
		"blank allowlist":    func(g *group) { g.ModelAllowlist.Models = []string{"", " \t\n"} },
	} {
		t.Run(name, func(t *testing.T) {
			f, s, op := newNativePlanFixture(t)
			change(&f.group)
			if _, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errPlanConfig) || len(f.writes) > 0 {
				t.Fatalf("unexpected result %v %v", err, f.writes)
			}
		})
	}
	_, s, _ := newNativePlanFixture(t)
	for _, id := range []int64{0, 4, 8, 9} {
		if err := s.checkPlanGroup(t.Context(), id, 5); !errors.Is(err, errPlanConfig) {
			t.Fatalf("reserved group %d: %v", id, err)
		}
	}
}

func TestPartnerNativeVerifiesReadback(t *testing.T) {
	for name, change := range map[string]func(*nativePlanFixture){
		"missing usage": func(f *nativePlanFixture) { f.row.MonthlyUsageUSD = nil },
		"wrong usage": func(f *nativePlanFixture) {
			used := 1.0
			f.row.MonthlyUsageUSD = &used
			f.row.MonthlyWindowStart = &f.now
		},
		"wrong scope":   func(f *nativePlanFixture) { f.row.UserID++ },
		"wrong expiry":  func(f *nativePlanFixture) { f.row.ExpiresAt = f.row.ExpiresAt.Add(time.Second) },
		"wrong receipt": func(f *nativePlanFixture) { f.notes = "other" },
	} {
		t.Run(name, func(t *testing.T) {
			f, s, op := newNativePlanFixture(t)
			f.afterWrite = func() { change(f) }
			if out, err := s.syncNativePlan(t.Context(), op); !errors.Is(err, errNativeReview) || out.Current != nil || len(f.writes) != 1 {
				t.Fatalf("unexpected result %+v %v %v", out, err, f.writes)
			}
		})
	}
}
