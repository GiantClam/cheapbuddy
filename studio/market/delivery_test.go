package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/MedrixAI/farivideo/gateway/internal/types"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func (l *lab) interruptAtAcceptance(listing string, crash bool) (acceptance, []byte) {
	t := l.t
	t.Helper()
	srv := httptest.NewServer(l.api)
	defer srv.Close()
	root := os.Getenv("MARKET_BUILD")
	cmd := exec.Command(filepath.Join(root, "../bin/bun"), filepath.Join(root, "../../studio/market/verify-delivery.mjs"))
	cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "CB_MARKET_SECRET="+l.app.secret, "MKT_TEST_SPOOL="+l.app.queue, "MKT_TEST_LISTING="+listing)
	if crash {
		cmd.Env = append(cmd.Env, "MKT_TEST_CRASH=1")
	}
	out, e := cmd.CombinedOutput()
	check(t, e == nil, "spool process: %v %.450s", e, out)
	check(t, !strings.Contains(string(out), "SPOOL_FAILED"), "acceptance not synced")
	t.Log(strings.TrimSpace(string(out)))
	matches, e := filepath.Glob(filepath.Join(l.app.queue, "*.json"))
	must(t, e)
	check(t, len(matches) == 1, "expected one durable receipt, received %d", len(matches))
	wire, e := os.ReadFile(matches[0])
	must(t, e)
	var r acceptance
	must(t, json.Unmarshal(wire, &r))
	check(t, localEvent.MatchString(r.Event) && r.Owner == "102", "wrong original actor")
	return r, wire
}
func TestDeliveryAcrossProcesses(t *testing.T) {
	if name := os.Getenv("MKT_TEST_CHILD_DB"); name != "" {
		if !regexp.MustCompile(`^fari_mt_[a-f0-9]{32}$`).MatchString(name) {
			t.Fatal("not a test database")
		}
		root := os.Getenv("MARKET_BUILD")
		socket := filepath.Join(root, "s")
		if !strings.HasSuffix(root, "/.local/market") || socket != os.Getenv("PGSOCK") {
			t.Fatal("not local")
		}
		db, e := gorm.Open(postgres.Open(fmt.Sprintf("host='%s' port=4727 user=market dbname=%s sslmode=disable", strings.ReplaceAll(socket, "'", "\\'"), name)), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
		must(t, e)
		app := application{db: db, queue: os.Getenv("MKT_TEST_SPOOL")}
		must(t, app.ensureQueue())
		must(t, app.consumeReceipts(""))
		return
	}
	l := sandbox(t)
	l.now = time.Now().UTC().Add(-time.Minute)
	l.onboard(0, false)
	l.grant(buyer, 3000)
	var database string
	must(t, l.db.Raw("select current_database()").Scan(&database).Error)
	id := l.submit(draft("跨进程受理", "4.99"), "approved")
	o := l.buy(buyer, id)
	r, wire := l.interruptAtAcceptance(id, true)
	check(t, r.Order == fmt.Sprint(o.ID), "order binding lost")
	var original types.SkillOrder
	must(t, l.db.First(&original, o.ID).Error)
	check(t, original.FirstDeliveredAt == nil, "premature delivery")
	// A separate Go process starts after the Bun worker has exited.
	child := exec.Command(os.Args[0], "-test.run=^TestDeliveryAcrossProcesses$")
	child.Env = append(os.Environ(), "MKT_TEST_CHILD_DB="+database, "MKT_TEST_SPOOL="+l.app.queue)
	out, e := child.CombinedOutput()
	check(t, e == nil, "recovery child: %v %.300s", e, out)
	must(t, l.db.First(&original, o.ID).Error)
	check(t, original.FirstDeliveredAt != nil && original.FirstDeliveredAt.Equal(r.At), "acceptance time changed")
	t.Log("FRESH_GO_PROCESS_RESTORED_ORIGINAL_ACCEPTANCE")
	// Replay a lost acknowledgement, then a generated result failure. Neither
	// may advance the timestamp, initiate billing or authorize an unused refund.
	must(t, os.WriteFile(filepath.Join(l.app.queue, r.Event+".json"), wire, 0600))
	must(t, l.app.consumeReceipts(""))
	var count int64
	must(t, l.db.Table("cb_market_delivery").Where("order_id=?", o.ID).Count(&count).Error)
	check(t, count == 1, "duplicate delivery")
	var replay types.SkillOrder
	must(t, l.db.First(&replay, o.ID).Error)
	check(t, replay.FirstDeliveredAt.Equal(r.At), "duplicate changed time")
	l.call(buyer, "POST", fmt.Sprintf("/skill-orders/%d/refund-requests", o.ID), obj{"reason_code": "unused_14d"}, 409)
	l.call(buyer2, "POST", fmt.Sprintf("/skill-orders/%d/refund-requests", o.ID), obj{"reason_code": "unused_14d"}, 404)
	t.Log("DUPLICATE_REPLAY_IDEMPOTENT_WRONG_OWNER_DENIED")
}
func TestDeliveryOutageAndRefundGuard(t *testing.T) {
	l := sandbox(t)
	l.now = time.Now().UTC().Add(-time.Minute)
	l.onboard(0, false)
	l.grant(buyer, 3000)
	id := l.submit(draft("断线受理", "4.99"), "approved")
	o := l.buy(buyer, id)
	r, _ := l.interruptAtAcceptance(id, false)
	report := l.call(reviewer, "GET", "/admin/operations/reconciliation", nil, 200)
	check(t, report["unconfirmed_messages"].(float64) == 1, "missing unresolved handoff")
	route := fmt.Sprintf("/skill-orders/%d/refund-requests", o.ID)
	must(t, l.db.Exec("ALTER TABLE skill_orders ADD CONSTRAINT delivery_failure CHECK(first_delivered_at IS NULL)").Error)
	l.call(buyer, "POST", route, obj{"reason_code": "unused_14d"}, 503)
	must(t, l.db.Exec("ALTER TABLE skill_orders DROP CONSTRAINT delivery_failure").Error)
	l.call(buyer, "POST", route, obj{"reason_code": "unused_14d"}, 409)
	var after types.SkillOrder
	must(t, l.db.First(&after, o.ID).Error)
	check(t, after.Status == "committed" && after.FirstDeliveredAt != nil && after.FirstDeliveredAt.Equal(r.At), "refund won during an outage")
	r.Owner = "105"
	wire, e := json.Marshal(r)
	must(t, e)
	file := filepath.Join(l.app.queue, r.Event+".json")
	must(t, os.WriteFile(file, wire, 0600))
	check(t, l.app.consumeReceipts("") != nil, "owner mismatch accepted")
	_, e = os.Stat(file + ".held")
	must(t, e)
	log, e := os.ReadFile(filepath.Join(l.app.queue, "events.ndjson"))
	must(t, e)
	for _, label := range []string{"accepted", "handoff_pending", "retry_pending", "recovered", "unmatched_order"} {
		check(t, strings.Contains(string(log), label), "missing log stage %s", label)
	}
	check(t, !strings.Contains(string(log), l.app.secret), "private authentication leaked")
	report = l.call(reviewer, "GET", "/admin/operations/reconciliation", nil, 200)
	check(t, report["unconfirmed_messages"].(float64) == 0 && report["unmatched_messages"].(float64) == 1, "missing held event")
	t.Log("OFFLINE_DENIED_UNTIL_RECONCILED_MISMATCH_HELD_FOR_REVIEW")
}
