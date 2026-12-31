"""Guarded changes to the *build copy* of the pinned marketplace.

Each hunk must match once. A new upstream revision must be reconciled first.
"""
def adapt(dst):
    repo = dst/'internal/application/repository/skill_marketplace_repository.go'
    source = repo.read_text()
    def patch(old, new):
        nonlocal source
        if source.count(old) != 1:
            raise ValueError("Upstream market code changed at " + old[:75])
        source = source.replace(old,new)

    # Bind the private resolver to the entitlement order used by this turn.
    # Never attach a creator's unpurchased preview to an arbitrary buyer.
    patch('type ResolvedMarketSkill struct {', 'type ResolvedMarketSkill struct {\n    ReceiptOrder uint64 `json:"receipt_order,string"`')
    patch('var versionID uint64', 'var versionID, receiptOrder uint64')
    patch('versionID = ent.GrantedVersionID\n\t\t}', 'versionID = ent.GrantedVersionID\n\t\t}\n        receiptOrder = ent.OrderID')
    patch('return &ResolvedMarketSkill{', 'return &ResolvedMarketSkill{ReceiptOrder:receiptOrder,')
    # Never accept a missing feature row or a DB read error as consent.
    patch('return key != "payout_disbursement_enabled"', 'return false')
    patch('if ord.IsFree || ord.Status == "refunded" || ord.Status == "revoked_chargeback" {',
          'if ord.IsFree || ord.Status != "committed" {')
    patch('if reasonCode == "unused_14d" {','''if reasonCode == "unused_14d" {
          var accepted bool
          if err:=tx.Raw("SELECT EXISTS(SELECT 1 FROM cb_market_delivery WHERE order_id=?)",ord.ID).Scan(&accepted).Error;err!=nil{return err}
          if accepted{return ErrRefundNotEligible}''')
    # UI and original review repository use two spellings for this decision.
    patch('if decision != "approved" && decision != "needs_changes"', '''if decision == "changes_requested" {decision = "needs_changes"}
        if decision != "approved" && decision != "needs_changes"''')
    # When a dispute is approved after withdrawal, the freeze temporarily
    # debited 'available'. Reclassify its shortfall as recoverable instead of
    # leaving a negative amount eligible for the next payout.
    patch('deltas["frozen"] = -netPayable','''deltas["frozen"] = -netPayable
          if short := min(netPayable, -snap.AvailableMinor); short > 0 {
            deltas["available"] = short
            deltas["recoverable_offset"] = short
          }''')
    # Re-lock financial state at approval. A reference entered by an admin is
    # never itself a payment receipt. Only pre-registered mock evidence works.
    patch('req.ApprovedBy = &adminID', '''var matched bool
            if err:=tx.Raw("SELECT EXISTS(SELECT 1 FROM cb_market_mock_receipts WHERE reference=? AND payout_id=? AND net_minor=?)",strings.TrimSpace(providerRef),req.ID,req.NetPayoutMinor).Scan(&matched).Error;err!=nil{return err}
            if !matched || strings.TrimSpace(reason)=="" {return &SkillValidationError{Field:"provider_ref", Message:"No matching isolated payout receipt"}}
            var profile types.CreatorProfile
            if e:=tx.Clauses(clause.Locking{Strength:"UPDATE"}).Where("user_id=?",req.CreatorUserID).First(&profile).Error;e!=nil||profile.PayoutFrozen{return ErrSkillForbidden}
            snapshot,e:=r.computeCreatorSnapshotTx(tx,req.CreatorUserID,now)
            if e!=nil{return e}
            if !snapshot.Reconciled || snapshot.InTransitMinor<req.GrossMinor || snapshot.AvailableMinor<0 || req.NetPayoutMinor+req.CurrentTaxWithheldMinor!=req.GrossMinor {return ErrSkillForbidden}
            req.ApprovedBy = &adminID''')
    patch('if !snap.Reconciled {\n\t\tblocker = "LEDGER_RECONCILIATION_HOLD"', '''var profile types.CreatorProfile
        if err:=r.db.WithContext(ctx).Where("user_id=?",creatorID).First(&profile).Error;err!=nil || profile.PayoutFrozen {
          blocker="PAYOUT_FROZEN"
        } else if !r.IsFeatureEnabled(r.db.WithContext(ctx),"payout_request_enabled") {
          blocker="PAYOUT_REQUEST_DISABLED"
        } else if !snap.Reconciled {
          blocker = "LEDGER_RECONCILIATION_HOLD"''')
    # Repeating a rejected dispute must not reuse the same journal event key.
    patch('fmt.Sprintf("order_freeze:%d", ord.ID)', 'fmt.Sprintf("order_freeze:%d:%d",ord.ID,now.UnixNano())')
    repo.write_text(source)
