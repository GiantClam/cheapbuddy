package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/MedrixAI/farivideo/gateway/internal/application/repository"
	"github.com/MedrixAI/farivideo/gateway/internal/types"
)

// One real Express/Bun agent event and a Node production operation against
// the very same isolated gateway and order. No external processor is enabled.
func TestMarketToMediaLifecycle(t *testing.T) {
	l := sandbox(t)
	ctx := context.Background()
	l.now = time.Now().UTC().Add(-72 * time.Hour)
	l.onboard(0, false)
	for _, id := range []int{1, 2, 3} {
		principal, err := owner(l.db, int64(id))
		must(t, err)
		l.ids[id] = principal
		if id < 3 {
			l.grant(id, 3000)
		}
	}
	l.now = time.Now().UTC()
	srv := httptest.NewServer(l.api)
	defer srv.Close()
	dir := t.TempDir()
	root := os.Getenv("MARKET_BUILD")
	output := filepath.Join(root, "../../test-results/market/next")
	if os.Getenv("MARKET_A16") == "1" {
		output = filepath.Join(root, "../../test-results/market/review")
	}
	run := func(bin, script string, env ...string) {
		cmd := exec.Command(bin, filepath.Join(root, "../../studio/market", script))
		cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "CB_MARKET_SECRET="+l.app.secret,
			"MKT_TEST_SPOOL="+l.app.queue, "CB_MARKET_LIFECYCLE=1", "LIFE_DIR="+dir, "MKT_OUTPUT="+output)
		cmd.Env = append(cmd.Env, env...)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		must(t, cmd.Run())
	}
	run(filepath.Join(root, "../bin/bun"), "verify-routes.mjs")
	var listing types.SkillListing
	must(t, l.db.First(&listing).Error)
	id := listing.PublicID
	var order types.SkillOrder
	must(t, l.db.Where("buyer_user_id=? AND listing_id=?", l.ids[1], listing.ID).First(&order).Error)
	check(t, order.USDMinor == 2000 && order.FirstDeliveredAt != nil, "missing delivery")
	balance := func(user int) int64 {
		var amount int64
		must(t, l.db.Raw("SELECT balance FROM credit_accounts WHERE user_id=?", l.ids[user]).Scan(&amount).Error)
		return amount
	}
	check(t, l.snap(time.Now()).PendingMinor == 4000 && balance(1) == 1000, "paid credits not isolated")
	invoke := func(stage string) {
		run("node", "lifecycle-media.mjs", "LIFE_LISTING="+id, "LIFE_ORDER="+strconv.FormatUint(order.ID, 10), "LIFE_PHASE="+stage)
	}
	invoke("settle")
	check(t, balance(1) == 1000, "media levied another unlock")
	_, err := l.r.RequestBuyerRefund(ctx, l.ids[1], order.ID, "unused_14d", "delivered", time.Now())
	check(t, errors.Is(err, repository.ErrRefundNotEligible), "delivered self refund")
	dispute, err := l.r.RequestBuyerRefund(ctx, l.ids[1], order.ID, "broken_dependency", "local review", time.Now())
	must(t, err)
	check(t, l.snap(time.Now()).FrozenMinor == 2000, "dispute did not freeze")
	invoke("frozen")
	_, err = l.r.AdminResolveRefund(ctx, l.ids[reviewer], dispute.ID, "approve", "synthetic confirmed", time.Now())
	must(t, err)
	check(t, balance(1) == 3000 && l.snap(time.Now()).PendingMinor == 2000, "incorrect refund allocation")
	invoke("refunded")
	l.now = time.Now().UTC().Add(maturity + time.Hour)
	check(t, l.snap(l.now).AvailableMinor == 2000, "maturity")
	payout, err := l.r.RequestPayout(ctx, l.ids[creator], "local-cycle", l.now)
	must(t, err)
	_, err = l.r.AdminAdvancePayout(ctx, l.ids[reviewer], payout.ID, "prepare", "", "simulation", l.now)
	must(t, err)
	must(t, l.db.Exec("UPDATE skill_market_feature_flags SET enabled=true WHERE key='payout_disbursement_enabled'").Error)
	must(t, l.db.Exec("INSERT INTO cb_market_mock_receipts VALUES ('local-cycle-receipt',?,2000)", payout.ID).Error)
	_, err = l.r.AdminAdvancePayout(ctx, l.ids[approver], payout.ID, "approve_and_settle", "local-cycle-receipt", "simulation", l.now)
	must(t, err)
	revision := draft("两段式本地分镜 · 免费版", "0")
	revision.ListingPublicID = id
	check(t, l.submit(revision, "approved") == id, "changed listing")
	free := l.buy(3, id)
	check(t, free.IsFree && free.VersionID != order.VersionID && balance(3) == 0, "free grant")
	snap := l.snap(l.now)
	check(t, snap.PaidNetMinor == 2000 && snap.FrozenMinor == 0 && snap.PendingMinor == 0 && snap.AvailableMinor == 0 && snap.Reconciled, "ending statement mismatch")
	b, err := json.MarshalIndent(obj{"listing": id, "paidVersion": order.VersionID, "freeVersion": free.VersionID, "paidOrder": order.ID, "firstDelivered": true,
		"paidOrders": 2, "grossMinor": 4000, "refundedMinor": 2000, "restoredEligible": balance(1), "freeOrder": free.ID, "paidNetMinor": snap.PaidNetMinor,
		"simulation": true, "reconciled": snap.Reconciled, "payout": payout.ID, "reviewer": reviewer, "approver": approver}, "", "  ")
	must(t, err)
	must(t, os.WriteFile(filepath.Join(output, "lifecycle.json"), b, 0600))
}
