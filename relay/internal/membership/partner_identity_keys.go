package membership

import (
	"context"
	"fmt"
	"strings"
	"time"
)

type partnerKeyPair struct {
	AccountID                      string
	UserID                         int64
	WalletID, SubscriptionID       int64
	WalletGroup, SubscriptionGroup int64
}

func (p partnerKeyPair) valid() bool {
	return identifier.MatchString(p.AccountID) && p.UserID > 0 && p.UserID <= partnerMaxMCPID &&
		p.WalletID > 0 && p.WalletID <= partnerMaxMCPID && p.SubscriptionID > 0 &&
		p.SubscriptionID <= partnerMaxMCPID && p.WalletID != p.SubscriptionID &&
		p.WalletGroup == partnerWalletGroupID && p.SubscriptionGroup > 0 && p.SubscriptionGroup != p.WalletGroup
}

// Never decode the secret returned alongside the native admin metadata.
type partnerNativeKey struct {
	keyMetadata
	Name    string     `json:"name"`
	Status  string     `json:"status"`
	Expires *time.Time `json:"expires_at"`
	Quota   float64    `json:"quota"`
	Used    float64    `json:"quota_used"`
}

type partnerKeyState struct {
	wallet, subscription partnerNativeKey
}

func (k partnerNativeKey) matches(id, user int64, name string) bool {
	return k.ID == id && k.UserID == user && k.GroupID != nil &&
		k.Name == name && (k.Status == "active" || k.Status == "inactive")
}

func (keys partnerKeyState) active() bool {
	for _, k := range []partnerNativeKey{keys.wallet, keys.subscription} {
		if k.Status != "active" || k.Expires != nil && !k.Expires.After(time.Now()) || k.Quota < 0 || k.Used < 0 || k.Quota > 0 && k.Used >= k.Quota {
			return false
		}
	}
	return true
}

// Read all pages, including unrelated personal and other partners' keys.
// Only the two reserved names may identify this pair, and both IDs must
// agree. A second use of either name or ID makes the inventory ambiguous.
func (s *server) readPartnerKeys(ctx context.Context, pair partnerKeyPair, target int64) (partnerKeyState, error) {
	var keys partnerKeyState
	if !pair.valid() {
		return keys, errPartnerIdentity
	}
	wallet := "cb-" + pair.AccountID + "-wallet"
	sub := "cb-" + pair.AccountID + "-subscription"
	seen := make(map[int64]bool)
	var total, pages int
	for n := 1; n <= 20; n++ {
		var page partnerIdentityPage[partnerNativeKey]
		path := fmt.Sprintf("/users/%d/api-keys?page=%d&page_size=100", pair.UserID, n)
		if err := s.partnerIdentityAdmin(ctx, "GET", path, "", nil, &page); err != nil {
			return partnerKeyState{}, err
		}
		if !page.valid(n) || page.Pages > 20 || len(page.Items) == 0 {
			return partnerKeyState{}, errPartnerIdentity
		}
		if n == 1 {
			total, pages = *page.Total, page.Pages
		}
		if *page.Total != total || page.Pages != pages || len(seen)+len(page.Items) > total {
			return partnerKeyState{}, errPartnerIdentity
		}
		for _, k := range page.Items {
			if k.ID <= 0 || seen[k.ID] {
				return partnerKeyState{}, errPartnerIdentity
			}
			seen[k.ID] = true
			switch {
			case k.ID == pair.WalletID || k.Name == wallet:
				if !k.matches(pair.WalletID, pair.UserID, wallet) || *k.GroupID != pair.WalletGroup {
					return partnerKeyState{}, errPartnerIdentity
				}
				keys.wallet = k
			case k.ID == pair.SubscriptionID || k.Name == sub:
				if !k.matches(pair.SubscriptionID, pair.UserID, sub) ||
					(*k.GroupID != pair.SubscriptionGroup && *k.GroupID != target) {
					return partnerKeyState{}, errPartnerIdentity
				}
				keys.subscription = k
			}
		}
		if n == pages {
			break
		}
	}
	if len(seen) != total || keys.wallet.ID == 0 || keys.subscription.ID == 0 {
		return partnerKeyState{}, errPartnerIdentity
	}
	return keys, nil
}

func (s *server) verifyPartnerKeys(ctx context.Context, pair partnerKeyPair) error {
	keys, err := s.readPartnerKeys(ctx, pair, pair.SubscriptionGroup)
	if err != nil {
		return err
	}
	if !keys.active() {
		return errPartnerIdentity
	}
	return nil
}

func (s *server) movePartnerKey(ctx context.Context, pair partnerKeyPair, targetGroup int64, receipt string) error {
	if targetGroup <= 0 || targetGroup == pair.WalletGroup || receipt == "" || strings.ContainsAny(receipt, " \r\n\t") {
		return errPartnerIdentity
	}
	keys, err := s.readPartnerKeys(ctx, pair, targetGroup)
	if err != nil {
		return err
	}
	if !keys.active() {
		return errPartnerIdentity
	}
	if *keys.subscription.GroupID == targetGroup {
		return nil
	}
	path := fmt.Sprintf("/api-keys/%d", pair.SubscriptionID)
	writeErr := s.partnerIdentityAdmin(ctx, "PUT", path, receipt, map[string]int64{"group_id": targetGroup}, nil)
	// A transport error can hide a committed move. Only the native inventory
	// can confirm that the same two keys now point to the intended groups.
	keys, err = s.readPartnerKeys(ctx, pair, targetGroup)
	if err != nil {
		return err
	}
	if !keys.active() {
		return errPartnerIdentity
	}
	if *keys.subscription.GroupID == targetGroup {
		return nil
	}
	if writeErr != nil {
		return writeErr
	}
	return errPartnerIdentity
}

func (s *server) disablePartnerKeys(ctx context.Context, pair partnerKeyPair, token string) error {
	userID, err := s.partnerProfile(ctx, token)
	if err != nil {
		return err
	}
	if userID != pair.UserID {
		return errPartnerConsent
	}
	keys, err := s.readPartnerKeys(ctx, pair, pair.SubscriptionGroup)
	if err != nil {
		return err
	}
	// Recheck both keys after each write, including an uncertain response.
	// On replay an inactive key needs no further user mutation.
	for _, id := range []int64{pair.WalletID, pair.SubscriptionID} {
		if keys.inactive(id) {
			continue
		}
		args := map[string]any{"id": id, "body": map[string]string{"status": "inactive"}}
		_, writeErr := s.partnerUserTool(ctx, token, "user_update_api_key", args)
		keys, err = s.readPartnerKeys(ctx, pair, pair.SubscriptionGroup)
		if err != nil {
			return err
		}
		if !keys.inactive(id) {
			if writeErr != nil {
				return writeErr
			}
			return errPartnerIdentity
		}
	}
	if keys.wallet.Status != "inactive" || keys.subscription.Status != "inactive" {
		return errPartnerIdentity
	}
	return nil
}

func (keys partnerKeyState) inactive(id int64) bool {
	return (keys.wallet.ID == id && keys.wallet.Status == "inactive") ||
		(keys.subscription.ID == id && keys.subscription.Status == "inactive")
}
