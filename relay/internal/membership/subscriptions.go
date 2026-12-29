package membership

import (
	"context"
	"fmt"
	"net/http"
	"time"
)

type group struct {
	ID               int64    `json:"id"`
	Platform         string   `json:"platform"`
	SubscriptionType string   `json:"subscription_type"`
	Status           string   `json:"status"`
	MonthlyLimitUSD  float64  `json:"monthly_limit_usd"`
	WeeklyLimitUSD   *float64 `json:"weekly_limit_usd"`
	DailyLimitUSD    *float64 `json:"daily_limit_usd"`
	RateMultiplier   float64  `json:"rate_multiplier"`
	AllowImage       bool     `json:"allow_image_generation"`
	FallbackGroupID  *int64   `json:"fallback_group_id"`
	InvalidFallback  *int64   `json:"fallback_group_id_on_invalid_request"`
	ModelAllowlist   struct {
		Enabled bool     `json:"enabled"`
		Models  []string `json:"models"`
	} `json:"model_allowlist"`
}

type subscription struct {
	ID                 int64      `json:"id"`
	UserID             int64      `json:"user_id"`
	GroupID            int64      `json:"group_id"`
	Status             string     `json:"status"`
	StartsAt           time.Time  `json:"starts_at"`
	ExpiresAt          time.Time  `json:"expires_at"`
	UpdatedAt          *time.Time `json:"updated_at"`
	RevokedAt          *time.Time `json:"revoked_at,omitempty"`
	DailyUsageUSD      *float64   `json:"daily_usage_usd"`
	WeeklyUsageUSD     *float64   `json:"weekly_usage_usd"`
	MonthlyUsageUSD    *float64   `json:"monthly_usage_usd"`
	DailyWindowStart   *time.Time `json:"daily_window_start"`
	WeeklyWindowStart  *time.Time `json:"weekly_window_start"`
	MonthlyWindowStart *time.Time `json:"monthly_window_start"`
}

type window struct {
	LimitUSD     *float64   `json:"limit_usd"`
	UsedUSD      *float64   `json:"used_usd"`
	RemainingUSD *float64   `json:"remaining_usd"`
	WindowStart  *time.Time `json:"window_start"`
	ResetsAt     *time.Time `json:"resets_at"`
}

type progress struct {
	ID      int64   `json:"id"`
	Daily   *window `json:"daily"`
	Weekly  *window `json:"weekly"`
	Monthly *window `json:"monthly"`
}

type snapshot struct {
	Tier            string        `json:"tier"`
	GroupID         int64         `json:"group_id"`
	MonthlyLimitUSD float64       `json:"monthly_limit_usd"`
	DailyLimitUSD   *float64      `json:"daily_limit_usd"`
	WeeklyLimitUSD  *float64      `json:"weekly_limit_usd"`
	RateMultiplier  float64       `json:"rate_multiplier"`
	ObservedAt      time.Time     `json:"observed_at"`
	Subscription    *subscription `json:"subscription"`
	Progress        *progress     `json:"progress"`
}

func (s *server) tierGroup(tier string) (int64, float64) {
	switch tier {
	case "standard":
		return s.cfg.StandardGroupID, 5
	case "pro":
		return s.cfg.ProGroupID, 10
	default:
		return 0, 0
	}
}

func (s *server) readGroup(ctx context.Context, id int64, limit float64) (group, *upstreamError) {
	var g group
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/groups/%d", id), "", nil, &g); err != nil {
		return g, err
	}
	if g.ID != id || g.Platform != "composite" || g.SubscriptionType != "subscription" || g.Status != "active" ||
		g.MonthlyLimitUSD != limit || g.RateMultiplier <= 0 || g.AllowImage || g.FallbackGroupID != nil || g.InvalidFallback != nil ||
		!g.ModelAllowlist.Enabled || len(g.ModelAllowlist.Models) == 0 {
		return g, &upstreamError{http.StatusServiceUnavailable, "MEMBERSHIP_GROUP_MISCONFIGURED"}
	}
	return g, nil
}

func (s *server) subject(w http.ResponseWriter, r *http.Request, writing bool) (binding, string, int64, float64, bool) {
	tier := r.PathValue("tier")
	groupID, limit := s.tierGroup(tier)
	if groupID == 0 {
		writeError(w, http.StatusNotFound, "MEMBERSHIP_TIER_UNKNOWN")
		return binding{}, "", 0, 0, false
	}
	b, ok := s.accountBinding(w, r)
	if !ok {
		return binding{}, "", 0, 0, false
	}
	if b.UserID <= 0 {
		writeError(w, http.StatusForbidden, "MEMBERSHIP_BINDING_UNVERIFIED")
		return binding{}, "", 0, 0, false
	}
	if writing && r.Header.Get("X-Membership-Binding-Version") != b.Version {
		writeError(w, http.StatusConflict, "MEMBERSHIP_BINDING_CHANGED")
		return binding{}, "", 0, 0, false
	}
	return b, tier, groupID, limit, true
}

func (s *server) currentSubscription(ctx context.Context, userID, groupID int64) (*subscription, *upstreamError) {
	var list []subscription
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/users/%d/subscriptions", userID), "", nil, &list); err != nil {
		return nil, err
	}
	var current *subscription
	for _, row := range list {
		if row.GroupID != groupID {
			continue
		}
		if row.UserID != userID || current != nil || !row.valid() || row.Status == "revoked" {
			return nil, unavailable()
		}
		current = &row
	}
	if current != nil {
		return current, nil
	}
	return s.revokedSubscription(ctx, userID, groupID, 0)
}

func (s *server) revokedSubscription(ctx context.Context, userID, groupID, id int64) (*subscription, *upstreamError) {
	for page := 1; page <= 20; page++ {
		path := fmt.Sprintf("/subscriptions?status=revoked&user_id=%d&group_id=%d&sort_by=created_at&sort_order=desc&page=%d&page_size=50", userID, groupID, page)
		var result pageResult[subscription]
		if err := s.admin(ctx, s.cfg.AdminKey, "GET", path, "", nil, &result); err != nil {
			return nil, err
		}
		if page == 1 && result.Page == 1 && result.Pages == 0 && result.Total != nil && *result.Total == 0 && len(result.Items) == 0 {
			return nil, nil
		}
		if result.Page != page || result.Pages < page {
			return nil, unavailable()
		}
		for _, row := range result.Items {
			if row.UserID != userID || row.GroupID != groupID || row.Status != "revoked" || !row.valid() {
				return nil, unavailable()
			}
			if id == 0 || row.ID == id {
				return &row, nil
			}
		}
		if page == result.Pages {
			return nil, nil
		}
	}
	return nil, unavailable()
}

func (v subscription) valid() bool {
	switch v.Status {
	case "active", "expired", "suspended", "revoked":
		return v.ID > 0 && !v.StartsAt.IsZero() && v.ExpiresAt.After(v.StartsAt)
	default:
		return false
	}
}

func (s *server) getSubscription(ctx context.Context, userID, groupID, id int64) (*subscription, *upstreamError) {
	var row subscription
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/subscriptions/%d", id), "", nil, &row); err != nil {
		return nil, err
	}
	if row.ID != id || !row.valid() {
		return nil, unavailable()
	}
	if row.UserID != userID || row.GroupID != groupID {
		return nil, &upstreamError{http.StatusForbidden, "MEMBERSHIP_SUBSCRIPTION_SCOPE"}
	}
	return &row, nil
}

func (s *server) snapshot(w http.ResponseWriter, r *http.Request) {
	b, tier, id, limit, ok := s.subject(w, r, false)
	if !ok {
		return
	}
	g, err := s.readGroup(r.Context(), id, limit)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	sub, err := s.currentSubscription(r.Context(), b.UserID, g.ID)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	s.respondSnapshot(w, r, tier, g, sub, false)
}

func (s *server) respondSnapshot(w http.ResponseWriter, r *http.Request, tier string, g group, sub *subscription, written bool) {
	result := snapshot{Tier: tier, GroupID: g.ID, MonthlyLimitUSD: g.MonthlyLimitUSD, DailyLimitUSD: g.DailyLimitUSD,
		WeeklyLimitUSD: g.WeeklyLimitUSD, RateMultiplier: g.RateMultiplier, ObservedAt: time.Now().UTC(), Subscription: sub}
	if sub != nil && sub.Status != "revoked" {
		var p progress
		err := s.admin(r.Context(), s.cfg.AdminKey, "GET", fmt.Sprintf("/subscriptions/%d/progress", sub.ID), "", nil, &p)
		if err == nil && p.ID == sub.ID {
			result.Progress = &p
		} else if written {
			writeError(w, http.StatusBadGateway, "MEMBERSHIP_WRITE_RESULT_UNKNOWN")
			return
		}
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *server) writeSubscription(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b, tier, id, limit, ok := s.subject(w, r, true)
		if !ok {
			return
		}
		var input struct {
			Days           *int  `json:"days"`
			SubscriptionID int64 `json:"subscription_id"`
		}
		if !decodeInput(w, r, &input) {
			return
		}
		durationWrite := action == "assign" || action == "extend"
		if (durationWrite && (input.Days == nil || *input.Days <= 0 || *input.Days > maxDays)) ||
			(!durationWrite && input.Days != nil) || (action == "assign" && input.SubscriptionID != 0) || (action != "assign" && input.SubscriptionID <= 0) {
			writeError(w, http.StatusBadRequest, "MEMBERSHIP_INVALID_INPUT")
			return
		}
		key := r.Header.Get("Idempotency-Key")
		if action == "extend" && !visibleToken.MatchString(key) {
			writeError(w, http.StatusBadRequest, "MEMBERSHIP_IDEMPOTENCY_KEY_REQUIRED")
			return
		}
		ctx := r.Context()
		g, err := s.readGroup(ctx, id, limit)
		if err != nil {
			writeUpstreamError(w, err)
			return
		}
		nativePath := "/subscriptions/assign"
		var body any
		if action == "assign" {
			current, err := s.currentSubscription(ctx, b.UserID, g.ID)
			if err != nil {
				writeUpstreamError(w, err)
				return
			}
			if current != nil && ((current.Status != "active" && current.Status != "expired") || current.ExpiresAt.After(time.Now())) {
				writeError(w, http.StatusConflict, "MEMBERSHIP_ASSIGN_REQUIRES_NEW_OR_EXPIRED_CARD")
				return
			}
			body = map[string]any{"user_id": b.UserID, "group_id": g.ID, "validity_days": *input.Days}
		} else {
			if err := s.checkSubscriptionAction(ctx, b.UserID, g.ID, input.SubscriptionID, action); err != nil {
				writeUpstreamError(w, err)
				return
			}
			nativePath = fmt.Sprintf("/subscriptions/%d/%s", input.SubscriptionID, action)
			if action == "extend" {
				body = map[string]int{"days": *input.Days}
			}
		}
		var response struct {
			ID int64 `json:"id"`
		}
		var output any = &response
		if action == "revoke" {
			output = nil
		}
		if err := s.admin(ctx, s.cfg.AdminKey, "POST", nativePath, key, body, output); err != nil {
			writeUpstreamError(w, err)
			return
		}
		var sub *subscription
		if action == "revoke" {
			sub, err = s.revokedSubscription(ctx, b.UserID, g.ID, input.SubscriptionID)
		} else if response.ID > 0 && (input.SubscriptionID == 0 || input.SubscriptionID == response.ID) {
			sub, err = s.getSubscription(ctx, b.UserID, g.ID, response.ID)
		}
		if err != nil || sub == nil {
			writeError(w, http.StatusBadGateway, "MEMBERSHIP_WRITE_RESULT_UNKNOWN")
			return
		}
		s.respondSnapshot(w, r, tier, g, sub, true)
	}
}

func (s *server) checkSubscriptionAction(ctx context.Context, userID, groupID, id int64, action string) *upstreamError {
	if action == "restore" {
		row, err := s.revokedSubscription(ctx, userID, groupID, id)
		if err != nil {
			return err
		}
		if row == nil {
			return &upstreamError{http.StatusForbidden, "MEMBERSHIP_SUBSCRIPTION_SCOPE"}
		}
		return nil
	}
	row, err := s.getSubscription(ctx, userID, groupID, id)
	if err != nil {
		return err
	}
	if action == "extend" && (row.Status != "active" || !row.ExpiresAt.After(time.Now())) {
		return &upstreamError{http.StatusConflict, "MEMBERSHIP_SUBSCRIPTION_INACTIVE"}
	}
	return nil
}
