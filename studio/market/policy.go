package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/MedrixAI/farivideo/gateway/internal/application/repository"
	"github.com/MedrixAI/farivideo/gateway/internal/handler"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// The single local writer serializes revision checks with the original
// handlers, including sync, routing, emergency switches and rollback.
func revision(ctx context.Context, db *gorm.DB) (int64, error) {
	var rev int64
	err := db.WithContext(ctx).Raw("SELECT COALESCE(MAX(revision),0) FROM admin_model_config_revisions").Scan(&rev).Error
	return rev, err
}
func (a application) localControls(r *gin.Engine, gate *handler.ImageSafetyGate) {
	var mutex sync.RWMutex
	// The same guard covers the original routes; stale consoles must refresh.
	r.Use(func(c *gin.Context) {
		path := c.FullPath()
		modelRoute := strings.HasPrefix(path, "/api/v1/admin/operations/models")
		if modelRoute {
			if c.Request.Method == http.MethodGet {
				mutex.RLock()
				defer mutex.RUnlock()
			} else {
				mutex.Lock()
				defer mutex.Unlock()
			}
			rev, err := revision(c.Request.Context(), a.db)
			if err != nil {
				reject(c, 503, "MODEL_VERSION_UNKNOWN")
				return
			}
			tag := strconv.FormatInt(rev, 10)
			c.Header("X-Cheapbuddy-Model-Revision", tag)
			if c.Request.Method != http.MethodGet && c.GetHeader("X-Cheapbuddy-Model-Revision") != tag {
				reject(c, 409, "MODEL_REVISION_CONFLICT")
				return
			}
		}
		c.Next()
	})
	r.POST("/api/v1/internal/studio/models", func(c *gin.Context) {
		mutex.RLock()
		defer mutex.RUnlock()
		a.modelAccess(c)
	})
	r.POST("/api/v1/internal/studio/review", gate.ReviewStudio(nil, repository.NewStudioCreditRepository(a.db)))
	r.GET("/api/v1/admin/operations/controls", a.listControls)
	r.POST("/api/v1/admin/operations/controls", a.applyControl)
}
func (a application) modelAccess(c *gin.Context) {
	var input struct {
		Models []string `json:"models"`
		Group  int64    `json:"group"`
	}
	if c.ShouldBindJSON(&input) != nil || input.Group <= 0 || len(input.Models) > 4096 {
		reject(c, 400, "INVALID_MODEL_FILTER")
		return
	}
	db := a.db.WithContext(c.Request.Context())
	var denied bool
	if err := db.Raw(`SELECT COALESCE((SELECT action='revoke' FROM cb_studio_changes WHERE subject=? AND group_id=? AND action IN ('restore','revoke') ORDER BY revision DESC LIMIT 1),false)
 OR COALESCE((SELECT action='drain' FROM cb_studio_changes WHERE action IN ('drain','resume') ORDER BY revision DESC LIMIT 1),false)`, c.GetHeader("X-Cheapbuddy-User-Id"), input.Group).Scan(&denied).Error; err != nil {
		reject(c, 503, "ACCESS_UNKNOWN")
		return
	}
	if denied {
		reject(c, 403, "MODEL_ACCESS_REVOKED")
		return
	}
	var forbidden []string
	if len(input.Models) > 0 {
		if err := db.Raw(`SELECT model_key FROM admin_model_policies WHERE model_key IN ? AND (status NOT IN ('ga','beta') OR kill_switched OR min_tier<>'free' OR (surfaces->>'chat')::boolean=false)`, input.Models).Scan(&forbidden).Error; err != nil {
			reject(c, 503, "MODEL_FILTER_UNKNOWN")
			return
		}
	}
	rev, err := revision(c.Request.Context(), db)
	if err != nil {
		reject(c, 503, "MODEL_VERSION_UNKNOWN")
		return
	}
	hidden := map[string]bool{}
	for _, key := range forbidden {
		hidden[key] = true
	}
	active := make([]string, 0, len(input.Models))
	for _, key := range input.Models {
		if !hidden[key] {
			active = append(active, key)
		}
	}
	c.JSON(200, gin.H{"allowed": active, "revision": rev})
}

type control struct {
	Revision int64  `json:"revision"`
	Action   string `json:"action"`
	Subject  int64  `json:"subject"`
	GroupID  int64  `json:"group_id"`
	Reason   string `json:"reason"`
	Feedback string `json:"feedback"`
}

func (a application) listControls(c *gin.Context) {
	db := a.db.WithContext(c.Request.Context())
	var changes, feedback []map[string]any
	if err := db.Raw(`SELECT revision, action, subject, group_id, reason, actor, feedback, created_at FROM cb_studio_changes ORDER BY revision DESC LIMIT 100`).Scan(&changes).Error; err != nil {
		reject(c, 503, "CONTROL_AUDIT_UNAVAILABLE")
		return
	}
	// Return a pseudonymous case and audit metadata. No owner, raw content,
	// vendor request, upload reference, or matched words cross the boundary.
	if err := db.Raw(`SELECT s.image_hash AS feedback, s.stage, s.modality, s.decision, s.created_at, COALESCE((SELECT action FROM cb_studio_changes WHERE feedback=s.image_hash ORDER BY revision DESC LIMIT 1),'pending') AS result
 FROM image_safety_checks s WHERE s.surface='studio' AND s.decision IN ('blocked','unavailable') ORDER BY s.created_at DESC LIMIT 100`).Scan(&feedback).Error; err != nil {
		reject(c, 503, "CONTROL_FEEDBACK_UNAVAILABLE")
		return
	}
	var rev int64
	if len(changes) > 0 {
		rev = changes[0]["revision"].(int64)
	}
	// The active switch may be older than the 100 rows returned for display.
	var paused bool
	if err := db.Raw(`SELECT COALESCE((SELECT action='drain' FROM cb_studio_changes WHERE action IN ('drain','resume') AND revision <= ? ORDER BY revision DESC LIMIT 1),false)`, rev).Scan(&paused).Error; err != nil {
		reject(c, 503, "CONTROL_AUDIT_UNAVAILABLE")
		return
	}
	c.JSON(200, gin.H{"data": gin.H{"revision": rev, "changes": changes, "feedback": feedback, "paused": paused}})
}
func (a application) applyControl(c *gin.Context) {
	var cmd control
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&cmd) != nil || cmd.Revision < 0 {
		reject(c, 400, "INVALID_CONTROL")
		return
	}
	// No free-form audit fields that could contain the source prompt.
	switch cmd.Reason {
	case "authorization", "incident", "recovery", "content_policy", "false_positive":
	default:
		reject(c, 400, "CONTROL_REASON_REQUIRED")
		return
	}
	switch cmd.Action {
	case "revoke", "restore":
		if cmd.GroupID < 1 || cmd.Subject < 1 || cmd.Feedback != "" {
			reject(c, 400, "INVALID_SCOPE")
			return
		}
	case "drain", "resume":
		if cmd.GroupID != 0 || cmd.Subject != 0 || cmd.Feedback != "" {
			reject(c, 400, "INVALID_SCOPE")
			return
		}
	case "confirmed", "recheck":
		if cmd.GroupID != 0 || cmd.Subject != 0 || len(cmd.Feedback) != 36 {
			reject(c, 400, "INVALID_FEEDBACK")
			return
		}
	default:
		reject(c, 400, "INVALID_CONTROL")
		return
	}
	actor, _ := strconv.ParseInt(c.GetHeader("X-Cheapbuddy-User-Id"), 10, 64)
	var seq int64
	err := a.db.WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		if e := tx.Exec("LOCK TABLE cb_studio_changes IN SHARE ROW EXCLUSIVE MODE").Error; e != nil {
			return e
		}
		var rev int64
		if e := tx.Raw("SELECT COALESCE(MAX(revision),0) FROM cb_studio_changes").Scan(&rev).Error; e != nil {
			return e
		}
		if rev != cmd.Revision {
			return gorm.ErrInvalidTransaction
		}
		if cmd.Feedback != "" {
			var ok bool
			if e := tx.Raw("SELECT EXISTS(SELECT 1 FROM image_safety_checks WHERE image_hash=? AND surface='studio' AND decision IN ('blocked','unavailable'))", cmd.Feedback).Scan(&ok).Error; e != nil {
				return e
			}
			if !ok {
				return gorm.ErrRecordNotFound
			}
		}
		return tx.Raw("INSERT INTO cb_studio_changes(action,subject,group_id,reason,actor,feedback) VALUES(?,?,?,?,?,?) RETURNING revision", cmd.Action, cmd.Subject, cmd.GroupID, cmd.Reason, actor, cmd.Feedback).Scan(&seq).Error
	})
	if err == gorm.ErrInvalidTransaction {
		reject(c, 409, "CONTROL_VERSION_CONFLICT")
		return
	}
	if err == gorm.ErrRecordNotFound {
		reject(c, 404, "UNKNOWN_FEEDBACK")
		return
	}
	if err != nil {
		reject(c, 503, "CONTROL_WRITE_UNAVAILABLE")
		return
	}
	c.JSON(200, gin.H{"data": gin.H{"revision": seq}})
}
