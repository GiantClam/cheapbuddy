package main

import (
	"context"
	"errors"
	"fmt"
	"github.com/MedrixAI/farivideo/gateway/internal/application/repository"
	"github.com/MedrixAI/farivideo/gateway/internal/types"
	"testing"
	"time"
)

const maturity = 14 * 24 * time.Hour

func TestSelfRefundClock(t *testing.T) {
	ctx := context.Background()
	l := sandbox(t)
	l.onboard(0, false)
	l.grant(buyer, 6000)
	for i, delta := range []time.Duration{-time.Microsecond, 0, time.Microsecond} {
		id := l.submit(draft(fmt.Sprintf("分镜计划 %d", i), "4.99"), "approved")
		o := l.buy(buyer, id)
		_, err := l.r.RequestBuyerRefund(ctx, l.ids[buyer], o.ID, "unused_14d", "", o.CreatedAt.Add(maturity+delta))
		if delta <= 0 {
			must(t, err)
		} else {
			check(t, errors.Is(err, repository.ErrRefundNotEligible), "refund allowed at +1us: %v", err)
		}
		_, err = l.r.RequestBuyerRefund(ctx, l.ids[buyer], o.ID, "unused_14d", "", o.CreatedAt.Add(maturity+delta))
		check(t, errors.Is(err, repository.ErrRefundNotEligible), "repeated refund: %v", err)
	}
	check(t, l.snap(l.now).PendingMinor == 499, "wrong refund ledger")
}

func TestRevisionAndExpiry(t *testing.T) {
	ctx := context.Background()
	l := sandbox(t)
	l.onboard(0, false)
	l.grant(buyer, 5000)
	d := draft("实拍分镜初版", "4.99")
	id := l.submit(d, "approved")
	q, e := l.r.CreateQuote(ctx, l.ids[buyer], id, l.now)
	must(t, e)
	_, _, e = l.r.CommitOrder(ctx, l.ids[buyer], q.QuoteID, true, "test-expiry", "127.0.0.1", l.now.Add(5*time.Minute))
	check(t, errors.Is(e, repository.ErrSkillQuoteExpired), "expiry: %v", e)
	d.ListingPublicID = id
	d.Title = "实拍分镜再版"
	d.PriceUSD = "9.99"
	for _, decision := range []string{"needs_changes", "rejected"} {
		l.submit(d, decision)
		c, e := l.r.GetPublicSkillDetail(ctx, id)
		must(t, e)
		check(t, c.Title == "实拍分镜初版", "old approved version lost")
	}
	l.submit(d, "approved")
	_, _, e = l.r.CommitOrder(ctx, l.ids[buyer], q.QuoteID, true, "changed-price", "127.0.0.1", l.now.Add(time.Minute))
	check(t, errors.Is(e, repository.ErrSkillQuoteExpired), "stale quote accepted: %v", e)
	must(t, l.db.Exec("UPDATE creator_profiles SET daily_sales_cap_minor=998").Error)
	q, e = l.r.CreateQuote(ctx, l.ids[buyer], id, l.now)
	must(t, e)
	_, _, e = l.r.CommitOrder(ctx, l.ids[buyer], q.QuoteID, true, "daily-limit", "127.0.0.1", l.now)
	check(t, errors.Is(e, repository.ErrCreatorDailyCapExceeded), "daily limit: %v", e)
	must(t, l.db.Exec("UPDATE creator_profiles SET daily_sales_cap_minor=999").Error)
	o := l.buy(buyer, id)
	must(t, l.r.MarkOrderFirstDelivered(ctx, l.ids[buyer], id, l.now))
	d.IsFree = true
	d.PriceUSD = "0"
	l.now = l.now.Add(maturity)
	l.submit(d, "approved")
	var after types.SkillOrder
	must(t, l.db.First(&after, o.ID).Error)
	check(t, after.Status == "refunded" && after.FirstDeliveredAt != nil, "paid-to-free lost delivered refund")
	free := l.buy(buyer2, id)
	check(t, free.IsFree && free.USDMinor == 0 && l.snap(l.now).NetValidSalesMinor == 0, "free order reduced balance")
}

func TestWithdrawGuard(t *testing.T) {
	ctx := context.Background()
	l := sandbox(t)
	l.onboard(1000, true)
	l.grant(buyer, 12000)
	id := l.submit(draft("一镜到底测试", "22.21"), "approved")
	l.buy(buyer, id)
	before := l.snap(l.now.Add(maturity - time.Microsecond))
	check(t, before.PendingMinor == 1999 && before.TaxWithheldMinor == 222 && before.AvailableMinor == 0, "credit tax %+v", before)
	now := l.now.Add(maturity)
	s := l.snap(now)
	check(t, s.AvailableMinor == 1999 && l.snap(now).AvailableMinor == 1999, "maturity at boundary")
	_, e := l.r.RequestPayout(ctx, l.ids[creator], "below-threshold", now)
	check(t, errors.Is(e, repository.ErrPayoutThresholdNotMet), "1999 accepted")
	_, e = l.r.UpsertPayoutProfile(ctx, l.ids[creator], "manual_verified", "mock_***1000", "HK", "W-8BEN", l.now)
	must(t, e)
	l.buy(buyer, l.submit(draft("两镜衔接测试", "1.00"), "approved"))
	l.snap(now)
	_, e = l.r.UpsertPayoutProfile(ctx, l.ids[creator], "manual_verified", "mock_***1035", "HK", "W-8BEN", now)
	must(t, e)
	_, e = l.r.RequestPayout(ctx, l.ids[creator], "cooling", now.Add(48*time.Hour-time.Microsecond))
	check(t, errors.Is(e, repository.ErrPayoutCooldownActive), "early request allowed")
	now = now.Add(48 * time.Hour)
	must(t, l.db.Exec("UPDATE creator_profiles SET payout_frozen=true").Error)
	_, e = l.r.RequestPayout(ctx, l.ids[creator], "frozen", now)
	check(t, errors.Is(e, repository.ErrSkillForbidden), "frozen account")
	must(t, l.db.Exec("UPDATE creator_profiles SET payout_frozen=false").Error)
	_, e = l.r.RequestPayout(ctx, l.ids[creator], "expired", now.AddDate(4, 0, 0))
	check(t, errors.Is(e, repository.ErrPayoutTaxUnverified), "expired tax")
	must(t, l.db.Exec("UPDATE creator_entries SET delta_minor=delta_minor+1 WHERE id=(SELECT min(id) FROM creator_entries)").Error)
	q, e := l.r.QuotePayout(ctx, l.ids[creator], now)
	must(t, e)
	check(t, !q.CanRequest && q.BlockerReason == "LEDGER_RECONCILIATION_HOLD", "discrepancy not detected")
	_, e = l.r.RequestPayout(ctx, l.ids[creator], "imbalance", now)
	check(t, e != nil, "unbalanced ledger")
	must(t, l.db.Exec("UPDATE creator_entries SET delta_minor=delta_minor-1 WHERE id=(SELECT min(id) FROM creator_entries)").Error)
	payout, e := l.r.RequestPayout(ctx, l.ids[creator], "withdraw", now)
	must(t, e)
	replay, e := l.r.RequestPayout(ctx, l.ids[creator], "withdraw", now)
	must(t, e)
	check(t, replay.ID == payout.ID && payout.NetPayoutMinor == 2089 && payout.CurrentTaxWithheldMinor == 0, "double tax")
	_, e = l.r.AdminAdvancePayout(ctx, l.ids[reviewer], payout.ID, "reject", "", "local rejection", now)
	must(t, e)
	check(t, l.snap(now).AvailableMinor == 2089, "rejection failed to restore")
}

func TestPostPayoutRecovery(t *testing.T) {
	ctx := context.Background()
	l := sandbox(t)
	l.onboard(0, false)
	l.grant(buyer, 5500)
	id := l.submit(draft("退款追偿演示", "20.00"), "approved")
	o := l.buy(buyer, id)
	now := l.now.Add(maturity)
	l.snap(now)
	p, e := l.r.RequestPayout(ctx, l.ids[creator], "minimum-2000", now)
	must(t, e)
	_, e = l.r.AdminAdvancePayout(ctx, l.ids[reviewer], p.ID, "prepare", "", "simulation", now)
	must(t, e)
	must(t, l.db.Exec("UPDATE skill_market_feature_flags SET enabled=true WHERE key='payout_disbursement_enabled'").Error)
	must(t, l.db.Exec("INSERT INTO cb_market_mock_receipts VALUES ('fixture-ref',?,2000)", p.ID).Error)
	_, e = l.r.AdminAdvancePayout(ctx, l.ids[approver], p.ID, "approve_and_settle", "fixture-ref", "simulation", now)
	must(t, e)
	dispute, e := l.r.RequestBuyerRefund(ctx, l.ids[buyer], o.ID, "broken_dependency", "simulation", now)
	must(t, e)
	_, e = l.r.AdminResolveRefund(ctx, l.ids[reviewer], dispute.ID, "approve", "simulation", now)
	must(t, e)
	s := l.snap(now)
	check(t, s.RecoverableOffsetMinor == 2000 && s.AvailableMinor == 0 && s.PaidNetMinor == 2000, "post-payment recovery %+v", s)
	l.now = now
	l.buy(buyer, l.submit(draft("追偿后续订单", "25.00"), "approved"))
	s = l.snap(now.Add(maturity))
	check(t, s.RecoverableOffsetMinor == 0 && s.AvailableMinor == 500, "offset deduction %+v", s)
}

func TestFeatureFlagsAndAudit(t *testing.T) {
	l := sandbox(t)
	ctx := context.Background()
	l.onboard(0, false)
	l.grant(buyer, 4500)
	const flags = "/admin/skill-market/flags/"
	toggle := func(key string, value bool) {
		l.call(reviewer, "PUT", flags+key, obj{"enabled": value, "reason": "isolated switch " + key}, 200)
		check(t, l.r.IsFeatureEnabled(l.db, key) == value, "flag %s not persisted", key)
	}
	l.call(buyer, "PUT", flags+"public_catalog_enabled", obj{"reason": "visitor"}, 403)
	l.call(reviewer, "PUT", flags+"public_catalog_enabled", obj{}, 400)
	l.call(reviewer, "PUT", flags+"unknown_flag", obj{"reason": "unknown"}, 404)
	toggle("submission_enabled", false)
	_, _, _, e := l.r.SaveAndOptionallySubmitSkill(ctx, l.ids[creator], draft("暂停提交测试", "20.00"), l.now)
	check(t, errors.Is(e, repository.ErrSkillFeatureDisabled), "submission pause %v", e)
	toggle("submission_enabled", true)
	paid := l.submit(draft("模拟开关示例", "20.00"), "approved")
	free := l.submit(draft("免费开关示例", "0"), "approved")
	toggle("public_catalog_enabled", false)
	l.call(buyer, "GET", "/skills", nil, 503)
	l.call(buyer, "GET", "/skills/"+paid, nil, 503)
	l.call(buyer, "GET", "/studio/skills/catalog", nil, 503)
	l.call(buyer, "GET", "/me/skills", nil, 200)
	toggle("public_catalog_enabled", true)
	for _, test := range []struct{ key, id string }{{"free_add_enabled", free}, {"paid_unlock_enabled", paid}} {
		q, e := l.r.CreateQuote(ctx, l.ids[buyer], test.id, l.now)
		must(t, e)
		toggle(test.key, false)
		_, e = l.r.CreateQuote(ctx, l.ids[buyer], test.id, l.now)
		check(t, errors.Is(e, repository.ErrSkillFeatureDisabled), "%s did not block quote: %v", test.key, e)
		_, _, e = l.r.CommitOrder(ctx, l.ids[buyer], q.QuoteID, true, "paused-"+test.key, "127.0.0.1", l.now)
		check(t, errors.Is(e, repository.ErrSkillFeatureDisabled), "%s did not block existing quote: %v", test.key, e)
		toggle(test.key, true)
		l.buy(buyer, test.id)
	}
	now := l.now.Add(maturity)
	toggle("settlement_release_enabled", false)
	check(t, l.snap(now).PendingMinor == 2000, "settlement released while paused")
	toggle("settlement_release_enabled", true)
	check(t, l.snap(now).AvailableMinor == 2000, "settlement not resumed")
	toggle("payout_request_enabled", false)
	q, e := l.r.QuotePayout(ctx, l.ids[creator], now)
	must(t, e)
	check(t, !q.CanRequest && q.BlockerReason == "PAYOUT_REQUEST_DISABLED", "missing payout pause warning")
	_, e = l.r.RequestPayout(ctx, l.ids[creator], "paused-payout", now)
	check(t, errors.Is(e, repository.ErrSkillFeatureDisabled), "request not disabled")
	toggle("payout_request_enabled", true)
	p, e := l.r.RequestPayout(ctx, l.ids[creator], "enabled-payout", now)
	must(t, e)
	_, e = l.r.AdminAdvancePayout(ctx, l.ids[reviewer], p.ID, "prepare", "", "mock", now)
	must(t, e)
	toggle("payout_disbursement_enabled", false)
	_, e = l.r.AdminAdvancePayout(ctx, l.ids[approver], p.ID, "approve_and_settle", "fake", "mock", now)
	check(t, errors.Is(e, repository.ErrSkillFeatureDisabled), "disbursement not disabled")
	toggle("payout_disbursement_enabled", true)
	var count int64
	must(t, l.db.Model(&types.SkillMarketAuditEvent{}).Where("actor_user_id=? AND target_type='feature_flag' AND reason LIKE 'isolated switch %'", l.ids[reviewer]).Count(&count).Error)
	check(t, count == 14, "wrong switch audit count: %d", count)
	must(t, l.db.Exec("DELETE FROM skill_market_feature_flags WHERE key='paid_unlock_enabled'").Error)
	check(t, !l.r.IsFeatureEnabled(l.db, "paid_unlock_enabled"), "missing flag defaulted open")
}

func TestDisputeRejectionAndRetry(t *testing.T) {
	l := sandbox(t)
	ctx := context.Background()
	l.onboard(0, false)
	l.grant(buyer, 1500)
	id := l.submit(draft("争议重审", "4.99"), "approved")
	o := l.buy(buyer, id)
	now := l.now
	for _, decision := range []string{"reject", "approve"} {
		now = now.Add(time.Second)
		d, e := l.r.RequestBuyerRefund(ctx, l.ids[buyer], o.ID, "broken_dependency", "mock", now)
		must(t, e)
		check(t, l.snap(now).FrozenMinor == 499, "disputed earnings not frozen")
		l.call(-buyer, "POST", "/studio/skills/resolve", obj{"listing_id": id}, 403)
		_, e = l.r.RequestBuyerRefund(ctx, l.ids[buyer], o.ID, "broken_dependency", "replay", now)
		check(t, errors.Is(e, repository.ErrRefundNotEligible), "duplicate dispute")
		_, e = l.r.AdminResolveRefund(ctx, l.ids[reviewer], d.ID, decision, "mock review", now)
		must(t, e)
		_, e = l.r.AdminResolveRefund(ctx, l.ids[reviewer], d.ID, decision, "replay", now)
		check(t, e != nil, "duplicate resolution")
		s := l.snap(now)
		check(t, s.FrozenMinor == 0, "frozen after resolution")
		if decision == "reject" {
			check(t, s.PendingMinor == 499, "rejection did not restore earnings")
			l.call(-buyer, "POST", "/studio/skills/resolve", obj{"listing_id": id}, 200)
		} else {
			check(t, s.PendingMinor == 0, "approved refund did not reverse earnings")
			l.call(-buyer, "POST", "/studio/skills/resolve", obj{"listing_id": id}, 403)
		}
	}
	var credits types.CreditAccount
	must(t, l.db.Where("user_id=?", l.ids[buyer]).Take(&credits).Error)
	check(t, credits.Balance == 1500, "credits not restored")
}

// A15.1. The only HTTP covers allowed in the local harness are exact bundled
// presets. A buyer can still use the approved edition while a revision waits.
func TestPresetReviewAndVersionAccess(t *testing.T) {
	l := sandbox(t)
	l.onboard(0, false)
	ctx := context.Background()
	const base = "http://127.0.0.1:4780/fari/studio/skills/"
	const cover = base + "cover-drama.webp"
	body := obj{"title": "本机预设封面演示", "scenario": "分镜草案", "summary": "三个样例镜头", "instructions": "只使用私有分镜初版", "cover_url": cover, "is_free": true, "price_usd": "0", "submit_now": true, "deliverable_stage": "script_only"}
	for _, invalid := range []string{cover + "?v=1", base + "cover-unknown.webp", "http://example.invalid/cover-drama.webp"} {
		body["cover_url"] = invalid
		l.call(-creator, "POST", "/studio/skills/publish", body, 422)
	}
	body["cover_url"] = cover
	body["preview_video_url"] = cover
	l.call(-creator, "POST", "/studio/skills/publish", body, 422)
	delete(body, "preview_video_url")
	l.call(-creator, "POST", "/studio/skills/publish", body, 200)
	var rev types.SkillReview
	must(t, l.db.Last(&rev).Error)
	var row types.SkillListing
	must(t, l.db.First(&row, rev.ListingID).Error)
	_, err := l.r.AdminReviewSkill(ctx, l.ids[reviewer], rev.ID, "approved", "local review", l.now)
	must(t, err)
	id := row.PublicID
	card := l.call(buyer, "GET", "/skills/"+id, nil, 200)
	check(t, card["cover_url"] == cover && card["instructions"] == nil, "wrong cover or exposed instructions")
	order := l.buy(buyer, id)
	revise := draft("本机预设封面二版", "0")
	revise.Instructions = "仅使用通过审核的第二版"
	revise.ListingPublicID = id
	l.submit(revise, "")
	resolved, err := l.r.ResolveForStudioTurn(ctx, l.ids[buyer], id)
	must(t, err)
	check(t, resolved.Instructions == body["instructions"] && resolved.ReceiptOrder == order.ID, "revision replaced the approved edition too soon")
	var next types.SkillReview
	must(t, l.db.Order("id DESC").First(&next).Error)
	_, err = l.r.AdminReviewSkill(ctx, l.ids[reviewer], next.ID, "approved", "local review", l.now)
	must(t, err)
	resolved, err = l.r.ResolveForStudioTurn(ctx, l.ids[buyer], id)
	must(t, err)
	check(t, resolved.Instructions == revise.Instructions && resolved.ReceiptOrder == order.ID, "entitlement missing after revision")
	must(t, l.r.StopListingSales(ctx, l.ids[creator], id, l.now))
	_, err = l.r.CreateQuote(ctx, l.ids[buyer2], id, l.now)
	check(t, errors.Is(err, repository.ErrSkillNotFound), "quoted a stopped listing")
	_, err = l.r.ResolveForStudioTurn(ctx, l.ids[buyer], id)
	must(t, err)
	must(t, l.db.Exec("UPDATE skill_listings SET execution_enabled=false WHERE public_id=?", id).Error)
	_, err = l.r.ResolveForStudioTurn(ctx, l.ids[buyer], id)
	check(t, errors.Is(err, repository.ErrSkillExecutionDisabled), "ran a disabled skill")
}

// A15.1. Separately verify the local wallet's permanent lots and the UTC day
// boundary. Credits without a qualifying source never fund an unlock.
func TestMarketOriginAndUTC(t *testing.T) {
	l := sandbox(t)
	ctx := context.Background()
	l.onboard(0, false)
	l.now = time.Date(2026, 12, 15, 23, 59, 59, 0, time.UTC)
	id := l.submit(draft("分批扣款演练", "19.99"), "approved")
	var cp types.CreatorProfile
	must(t, l.db.Where("user_id=?", l.ids[creator]).First(&cp).Error)
	check(t, cp.DailySalesCapMinor == 50000, "unexpected default daily sales limit")
	must(t, l.db.Exec("UPDATE credit_accounts SET balance=5000 WHERE user_id=?", l.ids[buyer2]).Error)
	q, err := l.r.CreateQuote(ctx, l.ids[buyer2], id, l.now)
	must(t, err)
	check(t, q.WalletTotalCredits == 5000 && q.WalletEligibleCredits == 0, "unattributed funds counted as eligible")
	_, _, err = l.r.CommitOrder(ctx, l.ids[buyer2], q.QuoteID, true, "ineligible", "127.0.0.1", l.now)
	check(t, err != nil, "spent unattributed funds")
	var count int64
	must(t, l.db.Model(&types.SkillOrder{}).Count(&count).Error)
	check(t, count == 0, "failed purchase persisted an order")
	l.grant(buyer, 3000)
	l.grant(buyer2, 3000)
	must(t, l.db.Exec("UPDATE creator_profiles SET daily_sales_cap_minor=1999, sales_paused=true").Error)
	q, err = l.r.CreateQuote(ctx, l.ids[buyer], id, l.now)
	must(t, err)
	_, _, err = l.r.CommitOrder(ctx, l.ids[buyer], q.QuoteID, true, "paused-sale", "127.0.0.1", l.now)
	check(t, errors.Is(err, repository.ErrSkillForbidden), "paused sale allowed: %v", err)
	must(t, l.db.Exec("UPDATE creator_profiles SET sales_paused=false").Error)
	first := l.buy(buyer, id)
	again := l.buy(buyer, id)
	check(t, again.ID == first.ID, "repeat full checkout debited twice")
	var lots []types.CreditSourceLot
	must(t, l.db.Where("user_id=? AND source_kind='web_v2_pack'", l.ids[buyer]).Order("id").Find(&lots).Error)
	check(t, len(lots) == 2 && lots[0].SkillSpent == 1500 && lots[1].SkillSpent == 499, "permanent lots spent out of order")
	q, err = l.r.CreateQuote(ctx, l.ids[buyer2], id, l.now)
	must(t, err)
	_, _, err = l.r.CommitOrder(ctx, l.ids[buyer2], q.QuoteID, true, "cap-before-utc", "127.0.0.1", l.now)
	check(t, errors.Is(err, repository.ErrCreatorDailyCapExceeded), "allowed over cap before midnight: %v", err)
	l.now = l.now.Add(time.Second)
	second := l.buy(buyer2, id)
	check(t, second.ID != first.ID && second.USDMinor == 1999, "new UTC sales day failed")
}
