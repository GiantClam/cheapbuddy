package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MedrixAI/farivideo/gateway/internal/application/repository"
	"github.com/MedrixAI/farivideo/gateway/internal/testutil"
	"github.com/MedrixAI/farivideo/gateway/internal/types"
	"github.com/MedrixAI/farivideo/gateway/migrations"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type obj = map[string]any
type lab struct {
	t   *testing.T
	db  *gorm.DB
	r   *repository.SkillMarketplaceRepository
	app application
	api http.Handler
	ids map[int]uint64
	now time.Time
}

const creator, buyer, reviewer, approver, buyer2 = 101, 102, 103, 104, 105

func must(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}
func check(t *testing.T, v bool, msg string, args ...any) {
	t.Helper()
	if !v {
		t.Fatalf(msg, args...)
	}
}
func sandbox(t *testing.T) *lab {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db := testutil.MigratedPostgres(t, migrations.FS)
	must(t, install(db))
	app := application{queue: filepath.Join(t.TempDir(), "delivery"), db: db, secret: uuid.NewString(), admins: map[string]bool{"103": true, "104": true}, operators: map[string]bool{"103": true}, public: os.Getenv("MARKET_BUILD") + "/public"}
	must(t, app.ensureQueue())
	l := &lab{t, db, repository.NewSkillMarketplaceRepository(db), app, app.routes(), map[int]uint64{}, time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)}
	for _, id := range []int{creator, buyer, reviewer, approver, buyer2} {
		i, e := owner(db, int64(id))
		must(t, e)
		l.ids[id] = i
	}
	return l
}
func (l *lab) grant(person int, target int64) {
	for amount := int64(1500); target > 0; target -= amount {
		row := types.CreditPurchaseOrder{UserID: l.ids[person], RequestKey: uuid.NewString(), OriginPlatform: "web", CheckoutMethod: "automatic", PackID: "studio", Quantity: 1, Credits: amount, GrantedCredits: amount, TaxExclusive: true, Amount: 1899, Currency: "usd", PriceLookupKey: "farivideo_credits_1500_usd_1899_exclusive_v2", LiveMode: true, Status: "paid", GrantedAt: &l.now}
		must(l.t, l.db.Create(&row).Error)
		must(l.t, l.db.Model(&types.CreditAccount{}).Where("user_id=?", row.UserID).Update("balance", gorm.Expr("balance+?", amount)).Error)
	}
}
func (l *lab) call(id int, method, path string, body obj, expect int) obj {
	l.t.Helper()
	data, _ := json.Marshal(body)
	req := httptest.NewRequest(method, "/api/v1"+path, bytes.NewReader(data))
	req.Header.Set("Content-Type", "application/json")
	if strings.HasPrefix(path, "/admin/operations/models") && method != "GET" {
		rev, e := revision(context.Background(), l.db)
		must(l.t, e)
		req.Header.Set("X-Cheapbuddy-Model-Revision", strconv.FormatInt(rev, 10))
	}
	req.Header.Set("Authorization", "Bearer "+l.app.secret)
	if id > 0 {
		req.Header.Set("X-Cheapbuddy-User-Id", strconv.Itoa(id))
	}
	if id < 0 {
		req.Header.Set("X-Cheapbuddy-User-Id", strconv.Itoa(-id))
		req.Header.Set("X-Cheapbuddy-Caller", "studio")
	}
	w := httptest.NewRecorder()
	l.api.ServeHTTP(w, req)
	check(l.t, w.Code == expect || expect == 0 && w.Code >= 400, "%s %s got %d want %d: %.450s", method, path, w.Code, expect, w.Body.String())
	l.t.Logf("%d %s %s [%d]", id, method, path, w.Code)
	if strings.Contains(path, "format=csv") {
		check(l.t, strings.Contains(w.Body.String(), "masked_order") && !strings.Contains(w.Body.String(), "@market.invalid"), "CSV privacy")
		return nil
	}
	var result obj
	must(l.t, json.Unmarshal(w.Body.Bytes(), &result))
	if data, ok := result["data"].(obj); ok {
		return data
	}
	return result
}
func (l *lab) onboard(tax int, whenSold bool) {
	ctx := context.Background()
	_, err := l.r.UpsertCreatorProfile(ctx, l.ids[creator], "实验室导演", "", "室内分镜", "zh-CN", "HK", "individual", "v1.0", "127.0.0.1", l.now)
	must(l.t, err)
	_, err = l.r.UpsertPayoutProfile(ctx, l.ids[creator], "manual_verified", "mock_***8675", "HK", "W-8BEN", l.now)
	must(l.t, err)
	must(l.t, l.r.AdminVerifyCreatorTaxProfile(ctx, l.ids[reviewer], l.ids[creator], "verified", tax, whenSold, "local test", l.now))
}
func draft(title, price string) repository.SkillDraftInput {
	return repository.SkillDraftInput{Title: title, Summary: "本地三镜头分镜示例", Scenario: "产品创意", DeliverableStage: "media_proposal", PreviewVideoURL: "https://example.invalid/demo.mp4", Instructions: "1. 先确认用户输入\n2. 输出本地分镜草案", IsFree: price == "0", PriceUSD: price, SubmitNow: true, EstimatedRunCredits: 45}
}
func (l *lab) submit(d repository.SkillDraftInput, decision string) string {
	ctx := context.Background()
	listing, _, _, err := l.r.SaveAndOptionallySubmitSkill(ctx, l.ids[creator], d, l.now)
	must(l.t, err)
	if decision != "" {
		var rev types.SkillReview
		must(l.t, l.db.Where("listing_id=?", listing.ID).Last(&rev).Error)
		_, err = l.r.AdminReviewSkill(ctx, l.ids[reviewer], rev.ID, decision, "local review", l.now)
		must(l.t, err)
	}
	return listing.PublicID
}
func (l *lab) buy(id int, publicID string) *types.SkillOrder {
	ctx := context.Background()
	q, err := l.r.CreateQuote(ctx, l.ids[id], publicID, l.now)
	must(l.t, err)
	o, _, err := l.r.CommitOrder(ctx, l.ids[id], q.QuoteID, true, uuid.NewString(), "127.0.0.1", l.now)
	must(l.t, err)
	return o
}
func (l *lab) snap(now time.Time) types.CreatorEarningsSnapshot {
	s, err := l.r.GetCreatorEarnings(context.Background(), l.ids[creator], now)
	must(l.t, err)
	check(l.t, s.Reconciled, "ledger discrepancy: %+v", s)
	return s
}
func TestMarketRoutes(t *testing.T) {
	l := sandbox(t)
	h := l.call
	const s = "/studio/skills"
	const a = "/admin/skill-market"
	h(0, "GET", "/skills", nil, 401)
	h(buyer, "GET", a+"/overview", nil, 403)
	h(buyer, "POST", s+"/resolve", obj{}, 403)
	h(-buyer, "POST", s+"/resolve", obj{"listing_id": "mkt.unknown"}, 404)
	h(creator, "GET", "/creator/profile", nil, 200)
	h(creator, "PUT", "/creator/profile", obj{"display_name": "演示作者", "entity_type": "individual", "agreement_version": "v1.0"}, 200)
	h(creator, "PUT", "/creator/payout-profile", obj{"provider": "manual_verified", "tax_residency": "HK", "tax_form_type": "W-8BEN", "account_mask": "mock_***8282"}, 200)
	h(reviewer, "POST", fmt.Sprintf("%s/creators/%d/verify-tax", a, l.ids[creator]), obj{"tax_status": "verified", "withholding_bps": 1000, "reason": "local fixture"}, 200)
	var data obj
	encoded, _ := json.Marshal(draft("极地摄影构图", "25.00"))
	must(t, json.Unmarshal(encoded, &data))
	data["submit_now"] = false
	h(creator, "POST", "/creator/skill-drafts", data, 200)
	data["submit_now"] = true
	h(creator, "POST", s+"/publish", data, 200)
	var review types.SkillReview
	must(t, l.db.Last(&review).Error)
	var skill types.SkillListing
	must(t, l.db.First(&skill, review.ListingID).Error)
	id := skill.PublicID
	h(reviewer, "POST", fmt.Sprintf("%s/reviews/%d", a, review.ID), obj{"decision": "approved", "feedback": "local review"}, 200)
	h(reviewer, "GET", a+"/overview", nil, 200)
	h(buyer, "GET", "/skills", nil, 200)
	card := h(buyer, "GET", "/skills/"+id, nil, 200)
	check(t, card["instructions"] == nil, "private instructions in public detail")
	h(buyer, "GET", s+"/catalog", nil, 200)
	q := h(buyer, "POST", s+"/"+id+"/quotes", obj{}, 200)
	purchase := obj{"quote_id": q["quote_id"], "idempotency_key": "studio-request-market-1", "accept_license": true}
	h(buyer, "POST", s+"/orders", purchase, 402)
	l.grant(buyer, 5000)
	h(buyer, "POST", s+"/orders", purchase, 200)
	h(buyer, "POST", s+"/orders", purchase, 200)
	h(buyer, "GET", "/me/skills", nil, 200)
	h(buyer, "PATCH", "/me/skills/"+id+"/visibility", obj{"hidden": true}, 200)
	h(buyer, "GET", "/me/skill-orders", nil, 200)
	h(-buyer2, "POST", s+"/resolve", obj{"listing_id": id}, 403)
	h(-buyer, "POST", s+"/resolve", obj{"listing_id": id}, 200)
	h(-buyer, "POST", s+"/delivered", obj{"listing_id": id}, 200)
	h(-buyer, "POST", s+"/delivered", obj{"listing_id": id}, 200)
	l.grant(buyer2, 3000)
	q = h(buyer2, "POST", "/skills/"+id+"/quotes", obj{}, 200)
	h(buyer2, "POST", "/skill-orders", obj{"quote_id": q["quote_id"], "idempotency_key": "buyer-request-2", "accept_license": true}, 200)
	var order types.SkillOrder
	must(t, l.db.Last(&order).Error)
	refund := h(buyer2, "POST", fmt.Sprintf("/skill-orders/%d/refund-requests", order.ID), obj{"reason_code": "broken_dependency", "evidence": "broken in demo"}, 200)
	h(reviewer, "POST", fmt.Sprintf("%s/refunds/%.0f/resolve", a, refund["id"]), obj{"decision": "approve", "note": "simulated refund"}, 200)
	must(t, l.db.Exec("UPDATE skill_orders SET matures_at=now()-interval '1 second' WHERE status='committed'").Error)
	h(creator, "GET", "/creator/listings", nil, 200)
	h(creator, "GET", "/creator/earnings", nil, 200)
	h(creator, "GET", "/creator/entries", nil, 200)
	h(creator, "GET", "/creator/entries?format=csv", nil, 200)
	h(creator, "GET", "/creator/payouts", nil, 200)
	h(creator, "POST", "/creator/payout-quotes", obj{}, 200)
	payout := h(creator, "POST", "/creator/payouts", obj{"idempotency_key": "payout-market-1"}, 200)
	path := fmt.Sprintf("%s/payouts/%.0f/advance", a, payout["id"])
	h(reviewer, "POST", path, obj{"action": "prepare", "reason": "test"}, 200)
	pay := obj{"action": "approve_and_settle", "reason": "test evidence", "provider_ref": "mock-473"}
	h(approver, "POST", path, pay, 503)
	h(approver, "PUT", a+"/flags/payout_disbursement_enabled", obj{"enabled": true, "reason": "isolated test"}, 200)
	h(reviewer, "POST", path, pay, 403)
	h(approver, "POST", path, pay, 0)
	must(t, l.db.Exec("INSERT INTO cb_market_mock_receipts VALUES ('mock-473',?,?)", int(payout["id"].(float64)), int(payout["net_payout_minor"].(float64))).Error)
	h(approver, "POST", path, pay, 200)
	h(approver, "POST", path, pay, 0)
	h(creator, "POST", "/creator/listings/"+id+"/stop-sales", obj{}, 200)
	h(-buyer, "POST", s+"/resolve", obj{"listing_id": id}, 200)
	must(t, l.db.Exec("UPDATE skill_listings SET execution_enabled=false WHERE public_id=?", id).Error)
	h(-buyer, "POST", s+"/resolve", obj{"listing_id": id}, 503)
	check(t, l.snap(time.Now()).PaidNetMinor == 2250, "incorrect payout")
}

func TestScreens(t *testing.T) {
	if os.Getenv("MARKET_SCREENSHOTS") != "1" {
		t.Skip("separate screenshots run")
	}
	l := sandbox(t)
	l.onboard(1000, false)
	l.grant(buyer, 20000)
	l.grant(buyer2, 8000)
	// A distinct prepared request exercises both preparer and approver views.
	l.buy(buyer, l.submit(draft("独立核对分镜", "25.00"), "approved"))
	l.snap(l.now.Add(maturity))
	prep, e := l.r.RequestPayout(context.Background(), l.ids[creator], "screen-prepared", l.now.Add(maturity))
	must(t, e)
	_, e = l.r.AdminAdvancePayout(context.Background(), l.ids[approver], prep.ID, "prepare", "", "sample", l.now.Add(maturity))
	must(t, e)
	must(t, l.db.Exec("UPDATE skill_market_feature_flags SET enabled=true WHERE key='payout_disbursement_enabled'").Error)
	if os.Getenv("MARKET_A16_EXTRA") == "admin" {
		// Only disposable browser fixtures have this independently seeded receipt.
		must(t, l.db.Exec("INSERT INTO cb_market_mock_receipts SELECT 'ui-fixture-2250',id,net_payout_minor FROM creator_payout_requests WHERE id=?", prep.ID).Error)
	}
	l.buy(buyer, l.submit(draft("冬日广告分镜", "25.00"), "approved"))
	l.buy(buyer, l.submit(draft("摄影机位规划", "25.00"), "approved"))
	l.buy(buyer, l.submit(draft("光影视觉编排", "25.00"), "approved"))
	l.snap(l.now.Add(15 * 24 * time.Hour))
	_, err := l.r.RequestPayout(context.Background(), l.ids[creator], "mock-screen-payout", l.now.Add(15*24*time.Hour))
	must(t, err)
	l.buy(buyer, l.submit(draft("收益明细演示", "25.00"), "approved"))
	l.snap(l.now.Add(maturity))
	l.now = time.Now()
	l.submit(draft("待审核的新版本", "4.99"), "")
	l.submit(draft("绿色创作指南", "0"), "approved")
	l.submit(draft("社区配音工作流", "9.99"), "approved")
	l.buy(buyer, l.submit(draft("产品口播草案", "4.99"), "approved"))
	other := l.buy(buyer2, l.submit(draft("角色场景构图", "4.99"), "approved"))
	_, err = l.r.RequestBuyerRefund(context.Background(), l.ids[buyer2], other.ID, "broken_dependency", "样例和交付不一致", l.now)
	must(t, err)
	if os.Getenv("MARKET_PRETHEME") == "1" {
		l.app.public = os.Getenv("MARKET_BUILD") + "/pretheme"
	}
	if os.Getenv("MARKET_OPS") == "1" {
		l.newPolicy()
		must(t, l.db.Create(&types.StudioUsageEvent{EventID: "isolated-demo", UserID: l.ids[buyer], StudioMode: "chat", EventType: "chat_turn_completed", ModelID: "cb-local-demo", Modality: "text", ProviderID: "mock", Outcome: "success", DurationMs: 150, CostMicros: 24, CreatedAt: time.Now()}).Error)
		l.call(creator, "PUT", "/creator/profile", obj{"display_name": "演示作者", "entity_type": "individual", "agreement_version": "v1.0"}, 200)
	}
	root := os.Getenv("MARKET_BUILD")
	// A browser may commit real test orders. Give each before/after capture
	// its own outer transaction so the seed, balances and install counts match.
	tx := l.db.Begin()
	must(t, tx.Error)
	defer func() { tx.Rollback() }()
	var lock sync.Mutex
	l.app.db = tx
	view := l.app.routes()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lock.Lock()
		defer lock.Unlock()
		if r.URL.Path == "/__reset_capture" && r.Method == "POST" && r.Header.Get("Authorization") == "Bearer "+l.app.secret {
			if tx.Rollback().Error != nil {
				w.WriteHeader(500)
				return
			}
			tx = l.db.Begin()
			if tx.Error != nil {
				w.WriteHeader(500)
				return
			}
			l.app.db = tx
			view = l.app.routes()
			w.WriteHeader(204)
			return
		}
		view.ServeHTTP(w, r)
	}))
	defer srv.Close()
	screen := "screens.py"
	if os.Getenv("MARKET_V09") == "1" {
		screen = "skills-screens.py"
	}
	if os.Getenv("MARKET_A16_EXTRA") != "" {
		screen = "extra-screens.py"
	}
	cmd := exec.Command("python3", filepath.Join(root, "../../studio/market/"+screen))
	if os.Getenv("MARKET_OPS") == "1" {
		cmd = exec.Command("node", filepath.Join(root, "../../studio/market/verify-ops.mjs"))
	}
	cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "MKT_TEST_SECRET="+l.app.secret)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	must(t, cmd.Run())
}
func TestDeliveryRecovery(t *testing.T) {
	l := sandbox(t)
	l.onboard(0, false)
	l.grant(buyer, 4000)
	skill := l.submit(draft("交付演示", "4.99"), "approved")
	order := l.buy(buyer, skill)
	ctx := context.Background()
	must(t, l.db.Exec("ALTER TABLE skill_orders ADD CONSTRAINT injected_failure CHECK(first_delivered_at IS NULL)").Error)
	l.call(-buyer, "POST", "/studio/skills/delivered", obj{"listing_id": skill}, 503)
	_, e := l.r.RequestBuyerRefund(ctx, l.ids[buyer], order.ID, "unused_14d", "", l.now)
	check(t, errors.Is(e, repository.ErrRefundNotEligible), "unresolved self-refund: %v", e)
	must(t, l.db.Exec("ALTER TABLE skill_orders DROP CONSTRAINT injected_failure").Error)
	must(t, recordDelivery(l.db, int64(order.ID)))
	var after types.SkillOrder
	must(t, l.db.First(&after, order.ID).Error)
	check(t, after.FirstDeliveredAt != nil, "did not recover")
}

func TestStudioNodeBridge(t *testing.T) {
	l := sandbox(t)
	l.onboard(0, false)
	srv := httptest.NewServer(l.api)
	defer srv.Close()
	cmd := exec.Command("node", filepath.Join(os.Getenv("MARKET_BUILD"), "../../studio/market/verify-bridge.mjs"))
	cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "CB_MARKET_SECRET="+l.app.secret, "MKT_TEST_SPOOL="+l.app.queue)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	must(t, cmd.Run())
}
func TestWorkspaceRoutes(t *testing.T) {
	l := sandbox(t)
	l.onboard(0, false)
	srv := httptest.NewServer(l.api)
	defer srv.Close()
	root := os.Getenv("MARKET_BUILD")
	cmd := exec.Command(filepath.Join(root, "../bin/bun"), filepath.Join(root, "../../studio/market/verify-routes.mjs"))
	cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "CB_MARKET_SECRET="+l.app.secret, "MKT_TEST_SPOOL="+l.app.queue)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	must(t, cmd.Run())
}

func TestMain(m *testing.M) {
	result := m.Run()
	testutil.CleanupMigratedTemplates()
	os.Exit(result)
}
