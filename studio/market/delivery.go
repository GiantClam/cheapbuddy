package main

import (
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type acceptance struct {
	Event   string    `json:"event_id"`
	Order   string    `json:"order_id"`
	Owner   string    `json:"owner"`
	Listing string    `json:"listing_id"`
	At      time.Time `json:"accepted_at"`
}

var localEvent = regexp.MustCompile(`^[1-9][0-9]{0,18}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
var localListing = regexp.MustCompile(`^mkt\.[0-9a-f]{24}$`)
var localNumber = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)
var wrongReceipt = errors.New("invalid or obsolete local receipt")

func (a application) ensureQueue() error {
	if err := os.MkdirAll(a.queue, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(a.queue)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return errors.New("unsafe local delivery path")
	}
	return nil
}
func (a application) receiptLog(event, state string) {
	file, err := os.OpenFile(filepath.Join(a.queue, "events.ndjson"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		log.Print("MARKET_DELIVERY_LOG_UNAVAILABLE")
		return
	}
	defer file.Close()
	if err = json.NewEncoder(file).Encode(map[string]any{"event_id": event, "at": time.Now().UTC(), "state": state}); err != nil {
		log.Print("MARKET_DELIVERY_LOG_UNAVAILABLE")
	}
}
func (a application) applyReceipt(db *gorm.DB, r acceptance) error {
	if !localEvent.MatchString(r.Event) || !strings.HasPrefix(r.Event, r.Order+"-") ||
		!localNumber.MatchString(r.Order) || !localNumber.MatchString(r.Owner) || !localListing.MatchString(r.Listing) ||
		r.At.IsZero() || r.At.After(time.Now().Add(time.Minute)) {
		return wrongReceipt
	}
	var id int64
	// Use the immutable order and owner from the actual resolver. A later resale
	// of the same listing must never absorb an earlier order's delivery marker.
	err := db.Raw(`INSERT INTO cb_market_delivery(order_id,accepted_at)
   SELECT o.id,COALESCE(o.first_delivered_at,GREATEST(o.created_at,?::timestamptz))
   FROM skill_orders o JOIN skill_listings l ON l.id=o.listing_id
   JOIN cb_market_identities m ON m.owner_id=o.buyer_user_id
   WHERE o.id=? AND m.external_id=? AND l.public_id=? AND o.status IN ('committed','disputed')
   FOR UPDATE OF o
   ON CONFLICT(order_id) DO UPDATE SET accepted_at=LEAST(cb_market_delivery.accepted_at,EXCLUDED.accepted_at)
   RETURNING order_id`, r.At, r.Order, r.Owner, r.Listing).Scan(&id).Error
	if err != nil {
		return err
	}
	if id == 0 {
		return wrongReceipt
	}
	if e := recordDelivery(db, id); e != nil {
		return e
	}
	return nil
}
func (a application) consumeReceipts(order string) error {
	files, err := os.ReadDir(a.queue)
	if err != nil {
		return err
	}
	var pending error
	for _, entry := range files {
		name := entry.Name()
		if !strings.HasSuffix(name, ".json") || order != "" && !strings.HasPrefix(name, order+"-") {
			continue
		}
		event := strings.TrimSuffix(name, ".json")
		path := filepath.Join(a.queue, name)
		info, e := entry.Info()
		if os.IsNotExist(e) {
			continue
		}
		if e != nil || !info.Mode().IsRegular() || info.Size() > 2048 || !localEvent.MatchString(event) {
			pending = wrongReceipt
			continue
		}
		wire, e := os.ReadFile(path)
		if os.IsNotExist(e) {
			continue
		}
		var receipt acceptance
		if e != nil || json.Unmarshal(wire, &receipt) != nil || event != receipt.Event {
			pending = wrongReceipt
			continue
		}
		if e = a.applyReceipt(a.db, receipt); e != nil {
			if errors.Is(e, wrongReceipt) {
				// Never discard an unmatched event or retry it against a later sale.
				if os.Rename(path, path+".held") == nil {
					a.receiptLog(event, "unmatched_order")
				}
			} else {
				a.receiptLog(event, "retry_pending")
			}
			pending = e
			continue
		}
		if os.Remove(path) == nil {
			a.receiptLog(event, "recovered")
		}
	}
	return pending
}
func (a application) delivery(c *gin.Context) {
	var r acceptance
	if c.ShouldBindJSON(&r) != nil || !localListing.MatchString(r.Listing) {
		reject(c, 400, "LISTING_REQUIRED")
		return
	}
	db := a.db.WithContext(c.Request.Context())
	if r.Event != "" || r.Order != "" {
		r.Owner = c.GetHeader("X-Cheapbuddy-User-Id")
		if err := a.applyReceipt(db, r); err != nil {
			if errors.Is(err, wrongReceipt) {
				reject(c, 403, "ENTITLEMENT_REQUIRED")
			} else {
				reject(c, 503, "DELIVERY_RECONCILIATION_PENDING")
			}
			return
		}
		if os.Remove(filepath.Join(a.queue, r.Event+".json")) == nil {
			a.receiptLog(r.Event, "recorded")
		}
	} else {
		// Preserve the pinned K08 contract for private server callers.
		var id int64
		err := db.Raw(`INSERT INTO cb_market_delivery (order_id,accepted_at)
     SELECT o.id,COALESCE(o.first_delivered_at,now()) FROM skill_orders o JOIN skill_listings l ON l.id=o.listing_id
     WHERE l.public_id=? AND o.buyer_user_id=? AND o.status='committed' FOR UPDATE OF o
     ON CONFLICT(order_id) DO UPDATE SET order_id=EXCLUDED.order_id RETURNING order_id`, r.Listing, c.GetUint64("user_id")).Scan(&id).Error
		if err != nil {
			reject(c, 503, "ACCEPTANCE_WRITE_UNAVAILABLE")
			return
		}
		if id == 0 {
			reject(c, 403, "ENTITLEMENT_REQUIRED")
			return
		}
		if e := recordDelivery(db, id); e != nil {
			reject(c, 503, "DELIVERY_RECONCILIATION_PENDING")
			return
		}
	}
	c.JSON(200, gin.H{"success": true})
}
