// Restricted operator UI. The policy repository operates on the isolated copy.
// None of these handlers owns production credentials or dispatches jobs.
package main

import (
	"github.com/MedrixAI/farivideo/gateway/internal/application/repository"
	"github.com/MedrixAI/farivideo/gateway/internal/handler"
	"github.com/gin-gonic/gin"
	"net/http"
	"os"
	"strings"
)

func (a application) operations(r *gin.Engine) {

	console := handler.NewAdminConsoleHandler(a.db)
	safety := handler.NewCheapbuddySafety(a.db)
	a.localControls(r, safety)
	api := r.Group("/api/v1/admin/operations")
	admin := handler.NewAdminHandler(repository.NewTemplateRepository(a.db), repository.NewTaskRepository(a.db), nil, repository.NewSystemSettingRepository(a.db), nil, nil, nil)
	api.GET("/models", console.GetModelCenter)
	api.POST("/models", console.CreateModelPolicy)
	api.POST("/models/sync", console.SyncModelPolicies)
	api.PUT("/models/:id", console.UpdateModelPolicy)
	api.PATCH("/models/:id/kill-switch", console.ToggleModelKillSwitch)
	api.PUT("/models/routing/:surface", console.UpdateModelRouting)
	api.GET("/models/revisions", console.ListModelRevisions)
	api.POST("/models/revisions/:rev/rollback", console.RollbackModelRevision)
	api.GET("/providers", admin.ListProviders)
	api.GET("/health", console.ProviderHealth)
	api.GET("/logs", console.UnifiedLogs)
	api.GET("/tasks", admin.ListTasks)
	api.GET("/tasks/:id", admin.GetTask)
	api.GET("/audit-logs", console.ListAuditLogs)
	api.GET("/usage", console.StudioAnalytics)
	api.GET("/image-safety", safety.AdminResults)
	// Suggest only active, synthetic market identities. Never enumerate the host`s account or payment tables.
	api.GET("/image-safety/users", func(c *gin.Context) {
		var users []struct {
			UserID   uint64 `json:"user_id"`
			Username string `json:"username"`
			Email    string `json:"email"`
		}
		q := strings.ToLower(strings.TrimSpace(c.Query("q")))
		if len(q) >= 2 && len(q) <= 128 {
			err := a.db.WithContext(c.Request.Context()).Raw("SELECT u.id AS user_id, u.username, u.email FROM cb_market_identities i JOIN users u ON u.id = i.owner_id WHERE u.is_active AND u.deleted_at IS NULL AND (strpos(lower(u.username), ?) > 0 OR strpos(lower(u.email), ?) > 0 OR CAST(u.id AS text) = ?) ORDER BY u.id LIMIT 6", q, q, q).Scan(&users).Error
			if err != nil {
				reject(c, 503, "MARKET_LOOKUP_FAILED")
				return
			}
		}
		c.JSON(http.StatusOK, gin.H{"data": gin.H{"users": users}})
	})
	api.GET("/image-safety/policy", safety.AdminGetPolicy)
	api.PUT("/image-safety/policy", safety.AdminUpdatePolicy)
	api.POST("/image-safety/whitelist", safety.AdminAddWhitelist)
	api.DELETE("/image-safety/whitelist/:user_id", safety.AdminRemoveWhitelist)
	api.GET("/reconciliation", a.reconciliation)
	r.GET("/admin/operations", func(c *gin.Context) {
		c.Header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; font-src 'self' data:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		c.File(a.public + "/operations.html")
	})
	for _, extension := range []string{"js", "css"} {
		asset := "operations." + extension
		r.GET("/assets/"+asset, func(c *gin.Context) { c.File(a.public + "/" + asset) })
	}
}
func (a application) reconciliation(c *gin.Context) {
	type delivery struct {
		OrderID  int64 `json:"order_id"`
		Attempts int   `json:"attempts"`
	}
	deliveries := make([]delivery, 0)
	db := a.db.WithContext(c.Request.Context())
	if err := db.Raw("SELECT order_id,attempts FROM cb_market_delivery WHERE recorded_at IS NULL ORDER BY accepted_at LIMIT 101").Scan(&deliveries).Error; err != nil {
		reject(c, 503, "MARKET_LOOKUP_FAILED")
		return
	}
	var disputes, settledMissing, requests int64
	for query, dest := range map[string]*int64{
		"SELECT count(*) FROM skill_refunds WHERE status='pending'":                             &disputes,
		"SELECT count(*) FROM creator_payout_requests WHERE status in ('requested','prepared')": &requests,
		"SELECT count(*) FROM creator_payout_requests p LEFT JOIN cb_market_mock_receipts r ON r.reference=p.provider_transfer_ref AND r.payout_id=p.id AND r.net_minor=p.net_payout_minor WHERE p.status='settled' AND r.reference IS NULL": &settledMissing,
	} {
		if err := db.Raw(query).Scan(dest).Error; err != nil {
			reject(c, 503, "MARKET_LOOKUP_FAILED")
			return
		}
	}
	files, readErr := os.ReadDir(a.queue)
	if readErr != nil {
		reject(c, 503, "MARKET_LOOKUP_FAILED")
		return
	}
	pending, held := 0, 0
	for _, file := range files {
		if strings.HasSuffix(file.Name(), ".json") {
			pending++
		}
		if strings.HasSuffix(file.Name(), ".json.held") {
			held++
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"unconfirmed_messages": pending, "unmatched_messages": held, "delivery_pending": deliveries, "open_disputes": disputes, "payouts_pending": requests, "missing_receipts": settledMissing}})
}
