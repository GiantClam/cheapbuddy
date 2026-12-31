// Local-only bridge to the pinned Fari marketplace. No generation, recharge,
// payment provider or generic gateway routes are mounted here.
package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/MedrixAI/farivideo/gateway/internal/application/repository"
	"github.com/MedrixAI/farivideo/gateway/internal/handler"
	"github.com/MedrixAI/farivideo/gateway/internal/types"
	"github.com/MedrixAI/farivideo/gateway/migrations"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type application struct {
	queue     string
	db        *gorm.DB
	secret    string
	admins    map[string]bool
	operators map[string]bool
	public    string
}

func localDB() (*gorm.DB, error) {
	dir, err := os.Getwd()
	if err != nil || !strings.HasSuffix(dir, "/.local/market") {
		return nil, errors.New("run in .local/market")
	}
	sock := filepath.Join(dir, "s")
	if resolved, e := filepath.EvalSymlinks(sock); e != nil || resolved != sock {
		return nil, errors.New("invalid market socket directory")
	}
	// Ignore PGHOST and external service credentials. Use only the sandbox socket.
	connect := func(name string) (*gorm.DB, error) {
		db, e := gorm.Open(postgres.Open(fmt.Sprintf("host='%s' port=4727 user=market dbname=%s sslmode=disable", strings.ReplaceAll(sock, "'", "\\'"), name)), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
		if e == nil {
			sql, _ := db.DB()
			sql.SetMaxOpenConns(6)
		}
		return db, e
	}
	master, err := connect("postgres")
	if err != nil {
		return nil, err
	}
	sql, _ := master.DB()
	defer sql.Close()
	var exists bool
	if err = master.Raw("select exists(select 1 from pg_database where datname='cb_market_local')").Scan(&exists).Error; err != nil {
		return nil, err
	}
	if !exists {
		if err = master.Exec("CREATE DATABASE cb_market_local").Error; err != nil {
			return nil, err
		}
	}
	db, err := connect("cb_market_local")
	if err != nil {
		return nil, err
	}
	if err = db.Exec("CREATE TABLE IF NOT EXISTS cb_market_migrations (name text primary key)").Error; err != nil {
		return nil, err
	}
	files, err := fs.ReadDir(migrations.FS, ".")
	if err != nil {
		return nil, err
	}
	for _, file := range files {
		name := file.Name()
		if !strings.HasSuffix(name, ".up.sql") {
			continue
		}
		var ran bool
		if err = db.Raw("select exists(select 1 from cb_market_migrations where name=?)", name).Scan(&ran).Error; err != nil {
			return nil, err
		}
		if ran {
			continue
		}
		content, err := fs.ReadFile(migrations.FS, name)
		if err != nil {
			return nil, err
		}
		if err = db.Exec(string(content)).Error; err != nil {
			return nil, fmt.Errorf("local migration %s: %w", name, err)
		}
		if err = db.Exec("INSERT INTO cb_market_migrations VALUES (?)", name).Error; err != nil {
			return nil, err
		}
	}
	return db, install(db)
}

func install(db *gorm.DB) error {
	return db.Exec(`
 CREATE TABLE IF NOT EXISTS cb_studio_changes(
   revision bigserial PRIMARY KEY, action text NOT NULL, subject bigint NOT NULL,
   group_id bigint NOT NULL, reason text NOT NULL, actor bigint NOT NULL,
   feedback text NOT NULL, created_at timestamptz NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS cb_market_identities(external_id bigint primary key CHECK(external_id>0), owner_id bigint UNIQUE NOT NULL REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS cb_market_delivery(order_id bigint primary key REFERENCES skill_orders(id), accepted_at timestamptz not null, recorded_at timestamptz, attempts int NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS cb_market_mock_receipts(reference text PRIMARY KEY, payout_id bigint UNIQUE NOT NULL REFERENCES creator_payout_requests(id), net_minor bigint NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS cb_market_receipt_once ON creator_payout_requests(provider_transfer_ref) WHERE status='settled' AND provider_transfer_ref<>'';
 `).Error
}

// Map the authenticated site's numeric ID into an isolated namespace. Never
// infer an administrator or spendable balance from existing vendor seed rows.
func owner(db *gorm.DB, ext int64) (uint64, error) {
	var id uint64
	err := db.Transaction(func(tx *gorm.DB) error {
		if e := tx.Exec("SELECT pg_advisory_xact_lock(?)", ext).Error; e != nil {
			return e
		}
		if e := tx.Raw("SELECT owner_id FROM cb_market_identities WHERE external_id=?", ext).Scan(&id).Error; e != nil {
			return e
		}
		if id != 0 {
			var ok bool
			if e := tx.Raw("SELECT EXISTS (SELECT 1 FROM users WHERE id=? AND is_active AND deleted_at IS NULL)", id).Scan(&ok).Error; e != nil {
				return e
			}
			if !ok {
				return errors.New("inactive")
			}
			return nil
		}
		u := types.User{Username: fmt.Sprintf("cb_%d", ext), Email: fmt.Sprintf("cb_%d@market.invalid", ext), Role: "user", IsActive: true}
		if e := tx.Create(&u).Error; e != nil {
			return e
		}
		id = u.ID
		if e := tx.Create(&types.CreditAccount{UserID: id}).Error; e != nil {
			return e
		}
		return tx.Exec("INSERT INTO cb_market_identities VALUES (?,?)", ext, id).Error
	})
	return id, err
}
func reject(c *gin.Context, code int, msg string) {
	c.AbortWithStatusJSON(code, gin.H{"success": false, "error": gin.H{"code": msg, "message": msg}})
}
func (a application) authenticate(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Cheapbuddy-Market", "local-simulation")
	c.Header("X-Content-Type-Options", "nosniff")
	raw := c.GetHeader("X-Cheapbuddy-User-Id")
	ext, e := strconv.ParseInt(raw, 10, 64)
	if a.secret == "" || subtle.ConstantTimeCompare([]byte(c.GetHeader("Authorization")), []byte("Bearer "+a.secret)) != 1 ||
		e != nil || ext < 1 || strconv.FormatInt(ext, 10) != raw || len(c.Request.Header.Values("X-Cheapbuddy-User-Id")) != 1 {
		reject(c, 401, "MARKET_AUTH_REQUIRED")
		return
	}
	p := c.FullPath()
	isOps := strings.HasPrefix(p, "/api/v1/admin/operations/") || p == "/admin/operations" || strings.HasPrefix(p, "/assets/operations.")
	if isOps && !a.operators[raw] {
		reject(c, 403, "OPERATOR_REQUIRED")
		return
	}
	if (strings.HasPrefix(p, "/api/v1/admin/skill-market/") || p == "/admin/skill-market") && !a.admins[raw] {
		reject(c, 403, "MARKET_ADMIN_REQUIRED")
		return
	}
	if (p == "/api/v1/studio/skills/resolve" || p == "/api/v1/studio/skills/delivered") && c.GetHeader("X-Cheapbuddy-Caller") != "studio" {
		reject(c, 403, "STUDIO_SERVER_ONLY")
		return
	}
	internal := strings.HasPrefix(p, "/api/v1/internal/studio/")
	if internal && c.GetHeader("X-Cheapbuddy-Caller") != "studio" {
		reject(c, 403, "STUDIO_SERVER_ONLY")
		return
	}
	limit := int64(512 * 1024)
	if p == "/api/v1/internal/studio/review" {
		limit = 140 * 1024 * 1024
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
	ctx := c.Request.Context()
	id, err := owner(a.db.WithContext(ctx), ext)
	if err != nil {
		reject(c, 403, "MARKET_ACCOUNT_UNAVAILABLE")
		return
	}
	if expected := c.GetHeader("X-Cheapbuddy-Screen-Owner"); expected != "" && expected != strconv.FormatUint(id, 10) {
		reject(c, 409, "MARKET_SESSION_CHANGED")
		return
	}
	if c.Param("key") != "" && strings.HasPrefix(p, "/api/v1/admin/skill-market/flags/") {
		var found bool
		if err := a.db.Raw("SELECT EXISTS(SELECT 1 FROM skill_market_feature_flags WHERE key=?)", c.Param("key")).Scan(&found).Error; err != nil || !found {
			reject(c, 404, "UNKNOWN_MARKET_FLAG")
			return
		}
	}
	if p == "/api/v1/skills" || p == "/api/v1/skills/:id" || p == "/api/v1/studio/skills/catalog" {
		if !repository.NewSkillMarketplaceRepository(a.db).IsFeatureEnabled(a.db, "public_catalog_enabled") {
			reject(c, 503, "CATALOG_DISABLED")
			return
		}
	}
	if isOps {
		// The pinned admin console also validates the database role. Only an
		// explicitly listed local operator can reach these handlers.
		if e := a.db.WithContext(ctx).Exec("UPDATE users SET role='admin' WHERE id=? AND is_active AND role='user' AND username=?", id, "cb_"+raw).Error; e != nil {
			reject(c, 403, "OPERATOR_REQUIRED")
			return
		}
	}
	if p == "/api/v1/skill-orders/:id/refund-requests" {
		order, parseErr := strconv.ParseUint(c.Param("id"), 10, 64)
		if parseErr != nil || order == 0 {
			reject(c, 400, "INVALID_ORDER")
			return
		}
		if err := a.consumeReceipts(strconv.FormatUint(order, 10)); err != nil {
			reject(c, 503, "DELIVERY_RECONCILIATION_PENDING")
			return
		}
	}
	c.Set("user_id", id)
	c.Set("is_admin", a.admins[raw] || isOps)
	c.Request.Header.Del("Authorization")
	if strings.HasPrefix(p, "/api/v1/studio/skills/") || p == "/api/v1/internal/studio/review" {
		grantRepo := repository.NewStudioCreditRepository(a.db)
		grant, e := grantRepo.Grant(ctx, id, time.Now())
		if e != nil {
			reject(c, 403, "MARKET_GRANT_UNAVAILABLE")
			return
		}
		defer grantRepo.RevokeGrant(context.Background(), grant)
		c.Request.Header.Set("Authorization", "Bearer "+grant)
	}
	c.Next()
}
func (a application) routes() *gin.Engine {
	r := gin.New()
	r.SetTrustedProxies(nil)
	r.RedirectTrailingSlash = false
	r.Use(gin.Recovery(), a.authenticate)
	v := r.Group("/api/v1")
	h := handler.NewCheapbuddyLocalMarket(a.db)
	v.GET("/session", func(c *gin.Context) {
		c.JSON(200, gin.H{"user": gin.H{"id": c.GetUint64("user_id"), "role": map[bool]string{false: "user", true: "admin"}[c.GetBool("is_admin")]}, "operator": a.operators[c.GetHeader("X-Cheapbuddy-User-Id")], "simulation": true, "execution_wallet": "not_connected"})
	})
	public, api := v, v
	studioSkills := v.Group("/studio/skills")
	adminSkills := v.Group("/admin/skill-market")
	// Generated from the 31 pinned upstream routes. No unrelated gateway routes.
	register(public, api, studioSkills, adminSkills, h, a)
	a.pages(r)
	a.operations(r)
	return r
}
func main() {
	gin.SetMode(gin.ReleaseMode)
	a := application{secret: os.Getenv("CB_MARKET_SECRET"), admins: map[string]bool{}, public: "public"}
	if a.secret == "" {
		log.Fatal("CB_MARKET_SECRET required")
	}
	for _, s := range strings.Split(os.Getenv("CB_MARKET_ADMINS"), ",") {
		a.admins[strings.TrimSpace(s)] = true
	}
	a.operators = map[string]bool{}
	for _, s := range strings.Split(os.Getenv("CB_OPERATIONS_ADMINS"), ",") {
		a.operators[strings.TrimSpace(s)] = true
	}
	db, e := localDB()
	if e != nil {
		log.Fatal(e)
	}
	a.db = db
	a.queue = "delivery"
	if err := a.ensureQueue(); err != nil {
		log.Fatal(err)
	}
	if e := a.consumeReceipts(""); e != nil {
		log.Print("MARKET_DELIVERY_STARTUP_PENDING")
	}
	go a.reconcileDelivery()
	server := http.Server{Addr: "127.0.0.1:4726", Handler: a.routes(), ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 30 * time.Second}
	log.Printf("local market ready at %s", server.Addr)
	log.Fatal(server.ListenAndServe())
}
