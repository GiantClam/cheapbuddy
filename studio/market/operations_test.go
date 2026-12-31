package main

import (
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestOperatorRoutes(t *testing.T) {
	l := sandbox(t)
	const p = "/admin/operations/"
	for _, path := range []string{"models", "models/revisions", "providers", "health", "logs", "tasks", "audit-logs", "usage", "image-safety", "image-safety/policy", "reconciliation"} {
		l.call(buyer, "GET", p+path, nil, 403)
		l.call(approver, "GET", p+path, nil, 403)
		l.call(reviewer, "GET", p+path, nil, 200)
	}
	l.call(approver, "POST", p+"models", obj{}, 403)
	model := l.newPolicy()
	check(t, model["revision"].(float64) > 0, "no model revision")
	l.call(reviewer, "POST", p+"models", obj{"model_key": "invalid"}, 0)
	id := model["policy"].(obj)["id"].(float64)
	rev := model["revision"].(float64)
	path := fmt.Sprintf("%smodels/%.0f/kill-switch", p, id)
	l.call(approver, "PATCH", path, obj{"kill_switched": true, "reason": "unauthorized"}, 403)
	disabled := l.call(reviewer, "PATCH", path, obj{"kill_switched": true, "reason": "isolated interruption"}, 200)
	check(t, disabled["revision"].(float64) > rev && disabled["policy"].(obj)["kill_switched"] == true, "policy not paused")
	restored := l.call(reviewer, "POST", fmt.Sprintf("%smodels/revisions/%.0f/rollback", p, rev), obj{"reason": "isolated recovery"}, 200)
	check(t, restored["restored_from"].(float64) == rev && restored["revision"].(float64) > disabled["revision"].(float64), "revision not restored")
	l.call(reviewer, "PUT", p+"image-safety/policy", obj{"mode": "strict_underwriting", "reason": "local safety"}, 200)
	l.call(approver, "PUT", p+"image-safety/policy", obj{"mode": "balanced_growth", "reason": "unauthorized"}, 403)
	l.call(reviewer, "PUT", p+"image-safety/policy", obj{"mode": "balanced_growth", "reason": "local restore"}, 200)
	audit := l.call(reviewer, "GET", p+"audit-logs", nil, 200)
	check(t, audit["total"].(float64) >= 3, "missing admin audit records")
}
func (l *lab) newPolicy() obj {
	return l.call(reviewer, "POST", "/admin/operations/models", obj{"model_key": "cb-local-demo", "display_name": "Local Demo", "modality": "text", "vendor": "mock", "cost_unit": "per_1k_tokens", "unit_cost_micros": 1000, "reason": "isolated local simulation"}, 201)
}
func TestOperatorProxy(t *testing.T) {
	l := sandbox(t)
	srv := httptest.NewServer(l.api)
	defer srv.Close()
	root := os.Getenv("MARKET_BUILD")
	cmd := exec.Command("node", filepath.Join(root, "../../studio/market/verify-ops.mjs"))
	cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "MKT_TEST_SECRET="+l.app.secret)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	must(t, cmd.Run())
}

func TestControlsAndReview(t *testing.T) {
	l := sandbox(t)
	srv := httptest.NewServer(l.api)
	defer srv.Close()
	root := os.Getenv("MARKET_BUILD")
	out := filepath.Join(root, "../../test-results/market/next")
	if os.Getenv("MARKET_A16") == "1" {
		out = filepath.Join(root, "../../test-results/market/review")
	}
	cmd := exec.Command("node", filepath.Join(root, "../../studio/market/check-controls.mjs"))
	cmd.Env = append(os.Environ(), "MKT_TEST_SERVER="+srv.URL, "CB_MARKET_SECRET="+l.app.secret, "MKT_OUTPUT="+out)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	must(t, cmd.Run())
}

func TestPauseOutsideAuditWindow(t *testing.T) {
	l := sandbox(t)
	must(t, l.db.Exec("INSERT INTO cb_studio_changes(action,subject,group_id,reason,actor,feedback) VALUES('drain',0,0,'incident',103,'')").Error)
	must(t, l.db.Exec("INSERT INTO cb_studio_changes(action,subject,group_id,reason,actor,feedback) SELECT 'restore',n,1,'recovery',103,'' FROM generate_series(1,101) AS n").Error)
	data := l.call(reviewer, "GET", "/admin/operations/controls", nil, 200)
	check(t, data["paused"] == true && len(data["changes"].([]any)) == 100, "pagination lost active pause")
}
