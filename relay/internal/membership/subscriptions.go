package membership

import (
	"context"
	"fmt"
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
	IsExclusive      bool     `json:"is_exclusive"`
	AllowImage       *bool    `json:"allow_image_generation"`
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

// Re-check native ownership on every resumed key confirmation. The user's
// own plan and a different partner's groups are independent.
func (s *server) verifyActivePlan(ctx context.Context, p Partner, expected *subscription) error {
	var list []subscription
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/users/%d/subscriptions", expected.UserID), "", nil, &list); err != nil {
		return nativePlanError(err)
	}
	found := false
	for _, row := range list {
		if row.GroupID != p.Groups["free"] && row.GroupID != p.Groups["standard"] && row.GroupID != p.Groups["pro"] {
			continue
		}
		if !row.valid() || row.UserID != expected.UserID {
			return errNativeReview
		}
		if row.Status != "active" || !row.ExpiresAt.After(s.now()) {
			continue
		}
		if found || row.GroupID != expected.GroupID || !nativeSameTerm(expected, &row) {
			return errNativeReview
		}
		found = true
	}
	if !found {
		return errNativeReview
	}
	return nil
}

// currentSubscription first checks the non-deleted rows, including expired
// ones. A missing row alone is not proof that a new grant is safe.
func (s *server) currentSubscription(ctx context.Context, userID, groupID int64) (*subscription, error) {
	var list []subscription
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/users/%d/subscriptions", userID), "", nil, &list); err != nil {
		return nil, nativePlanError(err)
	}
	var current *subscription
	for _, row := range list {
		if row.GroupID != groupID {
			continue
		}
		if row.UserID != userID || current != nil || !row.valid() || row.Status == "revoked" {
			return nil, errNativeReview
		}
		current = &row
	}
	if current != nil {
		return current, nil
	}
	return s.revokedSubscription(ctx, userID, groupID)
}

// Only the newest revoked term can be a candidate. Never skip a conflicting
// record in order to restore an older one.
func (s *server) revokedSubscription(ctx context.Context, userID, groupID int64) (*subscription, error) {
	path := fmt.Sprintf("/subscriptions?status=revoked&user_id=%d&group_id=%d&sort_by=created_at&sort_order=desc&page=1&page_size=50", userID, groupID)
	var result pageResult[subscription]
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", path, "", nil, &result); err != nil {
		return nil, nativePlanError(err)
	}
	if result.Page != 1 || result.Total == nil || *result.Total < len(result.Items) {
		return nil, errNativeReview
	}
	if *result.Total == 0 && (result.Pages == 0 || result.Pages == 1) {
		return nil, nil
	}
	if result.Pages < 1 || len(result.Items) == 0 {
		return nil, errNativeReview
	}
	row := &result.Items[0]
	if row.UserID != userID || row.GroupID != groupID || row.Status != "revoked" || !row.valid() {
		return nil, errNativeReview
	}
	return row, nil
}

func (v subscription) valid() bool {
	if v.ID <= 0 || v.StartsAt.IsZero() || !v.ExpiresAt.After(v.StartsAt) {
		return false
	}
	switch v.Status {
	case "active", "expired", "suspended":
		return v.RevokedAt == nil
	case "revoked":
		return v.RevokedAt != nil && !v.RevokedAt.IsZero()
	default:
		return false
	}
}

// Unlike the list API, the detail API returns the stored window and usage.
// Keep private notes out of the snapshot persisted by the caller.
func (s *server) getSubscription(ctx context.Context, userID, groupID, id int64, receipt string) (*subscription, error) {
	var row struct {
		subscription
		Notes string `json:"notes"`
	}
	if err := s.admin(ctx, s.cfg.AdminKey, "GET", fmt.Sprintf("/subscriptions/%d", id), "", nil, &row); err != nil {
		return nil, nativePlanError(err)
	}
	if row.ID != id || row.UserID != userID || row.GroupID != groupID || !row.valid() || row.Status == "revoked" ||
		(receipt != "" && row.Notes != receipt) {
		return nil, errNativeReview
	}
	return &row.subscription, nil
}
