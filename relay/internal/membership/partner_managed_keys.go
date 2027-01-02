package membership

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
)

var managedKeyFormat = regexp.MustCompile(`^cbk_[A-Za-z0-9_-]{43}$`)

type managedKeyCandidates struct {
	subscription, wallet string
}

func (c managedKeyCandidates) valid() bool {
	return c.subscription != c.wallet && managedKeyFormat.MatchString(c.subscription) && managedKeyFormat.MatchString(c.wallet)
}

type managedKeyIDs struct {
	Subscription int64 `json:"subscription"`
	Wallet       int64 `json:"wallet"`
}

type managedKeyOperation struct {
	UserID    int64  `json:"user_id"`
	BindingID string `json:"binding_id"`
	Purpose   string `json:"purpose"`
	GroupID   int64  `json:"group_id"`
	Candidate string `json:"candidate,omitempty"`
	KeyID     int64  `json:"key_id,omitempty"`
}

func (s *server) checkManagedOwner(ctx context.Context, j *journal) error {
	var u partnerNativeUser
	if err := s.partnerIdentityAdmin(ctx, "GET", fmt.Sprintf("/users/%d", j.data.Expected), "", nil, &u); err != nil {
		return err
	}
	if !u.active() || u.ID != j.data.Expected || u.Notes != "cb-"+j.id {
		return errPartnerIdentity
	}
	return nil
}

func (s *server) privateKeyOperation(ctx context.Context, method string, op managedKeyOperation) (int64, error) {
	if s.cfg.ManagedKeysURL == "" || s.cfg.ManagedKeysToken == "" {
		return 0, errPlanConfig
	}
	raw, status, err := s.request(ctx, method, s.cfg.ManagedKeysURL+"/v1/managed-partner-key",
		"Authorization", "Bearer "+s.cfg.ManagedKeysToken, "", op)
	if err != nil || status >= 500 {
		return 0, errPartnerNativeUnavailable
	}
	if method == http.MethodDelete && status == http.StatusNoContent {
		return op.KeyID, nil
	}
	var out struct {
		ID int64 `json:"key_id"`
	}
	if method != http.MethodPut || status != http.StatusOK || json.Unmarshal(raw, &out) != nil ||
		out.ID <= 0 || out.ID > partnerMaxMCPID {
		return 0, errPartnerIdentity
	}
	return out.ID, nil
}

func (s *server) issueManagedPair(ctx context.Context, j *journal, group int64) (partnerKeyPair, error) {
	c := j.in.candidates
	if !j.data.Managed || !j.in.partner.ManagedKeys || !c.valid() {
		return partnerKeyPair{}, errPartnerIdentity
	}
	sub, err := s.privateKeyOperation(ctx, http.MethodPut, managedKeyOperation{
		UserID: j.uid, BindingID: j.id, Purpose: "subscription", GroupID: group, Candidate: c.subscription,
	})
	if err != nil {
		return partnerKeyPair{}, err
	}
	wallet, err := s.privateKeyOperation(ctx, http.MethodPut, managedKeyOperation{
		UserID: j.uid, BindingID: j.id, Purpose: "wallet", GroupID: partnerWalletGroupID, Candidate: c.wallet,
	})
	if err != nil {
		return partnerKeyPair{}, err
	}
	if sub == wallet {
		return partnerKeyPair{}, errPartnerIdentity
	}
	return partnerKeyPair{UserID: j.uid, AccountID: j.id, SubscriptionID: sub, WalletID: wallet,
		SubscriptionGroup: group, WalletGroup: partnerWalletGroupID}, nil
}

func (s *server) revokeManagedPair(ctx context.Context, j *journal) error {
	k := j.data.Keys
	if !j.in.partner.ManagedKeys || k.UserID != j.uid || k.AccountID != j.id || k.SubscriptionID <= 0 || k.WalletID <= 0 {
		return errPartnerIdentity
	}
	for _, op := range []managedKeyOperation{
		{UserID: j.uid, BindingID: j.id, Purpose: "subscription", GroupID: k.SubscriptionGroup, KeyID: k.SubscriptionID},
		{UserID: j.uid, BindingID: j.id, Purpose: "wallet", GroupID: k.WalletGroup, KeyID: k.WalletID},
	} {
		if _, err := s.privateKeyOperation(ctx, http.MethodDelete, op); err != nil {
			return err
		}
	}
	return nil
}
