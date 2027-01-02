package membership

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
)

var (
	errPartnerConsent           = errors.New("native user authorization required")
	errPartnerIdentity          = errors.New("native partner identity unconfirmed")
	errPartnerNativeUnavailable = errors.New("native identity service unavailable")
)

const partnerWalletGroupID = 4

type partnerNativeUser struct {
	ID        int64   `json:"id"`
	Email     string  `json:"email"`
	Notes     string  `json:"notes"`
	Role      string  `json:"role"`
	Status    string  `json:"status"`
	DeletedAt *string `json:"deleted_at"`
}

func (u partnerNativeUser) active() bool {
	return u.ID > 0 && u.ID <= partnerMaxMCPID && u.Role == "user" && u.Status == "active" && u.DeletedAt == nil
}

type partnerIdentityPage[T any] struct {
	pageResult[T]
	LowerBound bool `json:"total_is_lower_bound"`
}

func (p partnerIdentityPage[T]) valid(page int) bool {
	return p.Page == page && p.Pages >= page && !p.LowerBound &&
		p.Total != nil && *p.Total >= len(p.Items) && p.Items != nil
}

func (s *server) partnerIdentityAdmin(ctx context.Context, method, path, receipt string, input, output any) error {
	err := s.admin(ctx, s.cfg.AdminKey, method, path, receipt, input, output)
	if err == nil {
		return nil
	}
	if method == "POST" && path == "/users" && err.status == http.StatusConflict {
		return errPartnerConsent
	}
	switch err.status {
	case http.StatusBadRequest, http.StatusNotFound, http.StatusConflict:
		return errPartnerIdentity
	default:
		return errPartnerNativeUnavailable
	}
}

// The caller verifies the email and persists the marker before dispatch.
// Native create is not idempotent. An uncertain write can only be recovered
// by reading the same marker and email, and still requires OAuth proof.
func (s *server) provisionPartner(ctx context.Context, email, marker string, dispatched bool) (int64, error) {
	address, err := mail.ParseAddress(email)
	if err != nil || address.Name != "" || address.Address != email || len(email) > 254 {
		return 0, errPartnerConsent
	}
	if marker == "" || marker != strings.TrimSpace(marker) {
		return 0, errPartnerIdentity
	}
	var page partnerIdentityPage[partnerNativeUser]
	path := "/users?page=1&page_size=2&include_subscriptions=false&search=" + url.QueryEscape(email)
	if err := s.partnerIdentityAdmin(ctx, "GET", path, "", nil, &page); err != nil {
		return 0, err
	}
	if !page.valid(1) || page.Pages != 1 || *page.Total != len(page.Items) || len(page.Items) > 1 {
		return 0, errPartnerIdentity
	}
	var u partnerNativeUser
	if len(page.Items) == 1 {
		u = page.Items[0]
		if strings.EqualFold(u.Email, email) && u.Notes != marker {
			return 0, errPartnerConsent
		}
	} else {
		if dispatched {
			return 0, errPartnerIdentity
		}
		u, err = s.createPartnerUser(ctx, email, marker)
		if err != nil {
			return 0, err
		}
	}
	if !u.active() || u.Email != email || u.Notes != marker {
		return 0, errPartnerIdentity
	}
	var confirmed partnerNativeUser
	if err := s.partnerIdentityAdmin(ctx, "GET", fmt.Sprintf("/users/%d", u.ID), "", nil, &confirmed); err != nil {
		return 0, err
	}
	if confirmed != u {
		return 0, errPartnerIdentity
	}
	return u.ID, nil
}

func (s *server) createPartnerUser(ctx context.Context, email, marker string) (partnerNativeUser, error) {
	var u partnerNativeUser
	var initialSecret [24]byte
	if _, err := rand.Read(initialSecret[:]); err != nil {
		return u, errPartnerNativeUnavailable
	}
	// Omitting balance would apply the native signup credit. No wallet write
	// or group restriction is needed for an ordinary partner user.
	input := map[string]any{
		"email": email, "notes": marker, "role": "user", "balance": 0, "concurrency": 1,
		"password": base64.RawURLEncoding.EncodeToString(initialSecret[:]),
	}
	err := s.partnerIdentityAdmin(ctx, "POST", "/users", "", input, &u)
	return u, err
}

func (s *server) checkWalletGroup(ctx context.Context, id int64) error {
	if id != partnerWalletGroupID {
		return errPartnerIdentity
	}
	var g group
	if err := s.partnerIdentityAdmin(ctx, "GET", fmt.Sprintf("/groups/%d", id), "", nil, &g); err != nil {
		return err
	}
	if g.ID != id || g.Status != "active" || g.SubscriptionType != "standard" {
		return errPartnerIdentity
	}
	return nil
}
