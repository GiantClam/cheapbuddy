package main

import (
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"log"
	"time"
)

func (a application) pages(r *gin.Engine) {
	for _, pair := range [][2]string{{"/creator/earnings", "creator"}, {"/admin/skill-market", "admin"}} {
		route, name := pair[0], pair[1]
		r.GET(route, func(c *gin.Context) {
			c.Header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; font-src 'self' data:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'")
			c.File(a.public + "/" + name + ".html")
		})
		for _, ext := range []string{"js", "css"} {
			asset := name + "." + ext
			r.GET("/assets/"+asset, func(c *gin.Context) { c.File(a.public + "/" + asset) })
		}
	}
}

func recordDelivery(db *gorm.DB, id int64) error {
	if err := db.Exec("UPDATE cb_market_delivery SET attempts=attempts+1 WHERE order_id=? AND recorded_at IS NULL", id).Error; err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec(`UPDATE skill_orders o SET first_delivered_at=d.accepted_at FROM cb_market_delivery d
    WHERE o.id=d.order_id AND o.id=? AND o.first_delivered_at IS NULL AND o.status IN ('committed','disputed')`, id).Error; err != nil {
			return err
		}
		return tx.Exec(`UPDATE cb_market_delivery d SET recorded_at=now() FROM skill_orders o
    WHERE o.id=d.order_id AND d.order_id=? AND d.recorded_at IS NULL AND o.first_delivered_at IS NOT NULL`, id).Error
	})
}

func (a application) reconcileDelivery() {
	db := a.db
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		if e := a.consumeReceipts(""); e != nil {
			log.Print("MARKET_DELIVERY_OUTBOX_PENDING")
		}
		var ids []int64
		if e := db.Raw("SELECT order_id FROM cb_market_delivery WHERE recorded_at IS NULL ORDER BY attempts, accepted_at LIMIT 50").Scan(&ids).Error; e != nil {
			log.Print("MARKET_DELIVERY_LOOKUP_FAILED")
		}
		for _, id := range ids {
			if e := recordDelivery(db, id); e != nil {
				log.Printf("MARKET_DELIVERY_PENDING order=%d", id)
			}
		}
		<-ticker.C
	}
}
