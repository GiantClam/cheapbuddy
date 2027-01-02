package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/cheapbuddy/relay/internal/membership"
	"github.com/cheapbuddy/relay/internal/store"
)

func configuration() (membership.Config, error) {
	cfg := membership.Config{
		Environment:      os.Getenv("MEMBERSHIP_ENVIRONMENT"),
		Railway:          os.Getenv("RAILWAY_ENVIRONMENT_ID") != "",
		Sub2APIURL:       os.Getenv("SUB2API_INTERNAL_URL"),
		MediaToken:       os.Getenv("MEMBERSHIP_MEDIA_TOKEN"),
		MediaAdminKey:    os.Getenv("MEMBERSHIP_MEDIA_ADMIN_KEY"),
		ManagedKeysURL:   os.Getenv("MEMBERSHIP_MANAGED_KEYS_INTERNAL_URL"),
		ManagedKeysToken: os.Getenv("MEMBERSHIP_MANAGED_KEYS_TOKEN"),
	}
	cfg.StandardGroupID, _ = strconv.ParseInt(os.Getenv("MEMBERSHIP_STANDARD_GROUP_ID"), 10, 64)
	cfg.ProGroupID, _ = strconv.ParseInt(os.Getenv("MEMBERSHIP_PRO_GROUP_ID"), 10, 64)
	if raw := os.Getenv("MEMBERSHIP_SUBSCRIPTION_IMAGE_GROUP_ID"); raw != "" {
		groupID, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || groupID <= 0 {
			return membership.Config{}, errors.New("invalid subscription image group")
		}
		cfg.SubscriptionImageGroupID = groupID
	}
	if raw := os.Getenv("MEMBERSHIP_SUBSCRIPTION_NEWAPI_MEDIA_ENABLED"); raw != "" {
		if raw != "true" && raw != "false" {
			return membership.Config{}, errors.New("invalid subscription NewAPI media setting")
		}
		cfg.SubscriptionNewAPIMedia = raw == "true"
	}
	if raw := os.Getenv("MEMBERSHIP_SUBSCRIPTION_NEWAPI_GROUP_IDS"); raw != "" {
		for _, entry := range strings.Split(raw, ",") {
			id, err := strconv.ParseInt(strings.TrimSpace(entry), 10, 64)
			if err != nil || id <= 0 {
				return membership.Config{}, errors.New("invalid subscription NewAPI group")
			}
			cfg.SubscriptionNewAPIGroupIDs = append(cfg.SubscriptionNewAPIGroupIDs, id)
		}
	}
	if os.Getenv("MEMBERSHIP_MEDIA_USE_PROVISION_KEY") == "true" {
		if cfg.MediaAdminKey != "" || cfg.MediaToken == "" || os.Getenv("MEMBERSHIP_PROVISION_ADMIN_KEY") == "" {
			return membership.Config{}, errors.New("invalid media key selection")
		}
		cfg.MediaAdminKey = os.Getenv("MEMBERSHIP_PROVISION_ADMIN_KEY")
		cfg.MediaUsesProvisionKey = true
	}
	raw := os.Getenv("MEMBERSHIP_PARTNERS_JSON")
	if raw != "" {
		d := json.NewDecoder(strings.NewReader(raw))
		d.DisallowUnknownFields()
		if d.Decode(&cfg.Partners) != nil || d.Decode(new(any)) != io.EOF || len(cfg.Partners) == 0 || cfg.Environment == "" || cfg.Railway && cfg.Environment != os.Getenv("RAILWAY_ENVIRONMENT_NAME") {
			return membership.Config{}, errors.New("invalid partner configuration or deployment environment")
		}
		cfg.AdminKey = os.Getenv("MEMBERSHIP_PROVISION_ADMIN_KEY")
	}
	if override, set := os.LookupEnv("MEMBERSHIP_ONESAGENT_ALLOW_ALL_ACCOUNTS"); set {
		if override != "true" && override != "false" {
			return membership.Config{}, errors.New("invalid Onesagent full admission override")
		}
		for i := range cfg.Partners {
			if cfg.Partners[i].Name == "onesagent" {
				cfg.Partners[i].AllowAllAccounts = override == "true"
				return cfg, nil
			}
		}
		if override == "true" {
			return membership.Config{}, errors.New("Onesagent full admission requires an Onesagent partner configuration")
		}
	}
	return cfg, nil
}
func main() {
	cfg, err := configuration()
	if err != nil {
		log.Fatal(err)
	}
	var db *store.Store
	if len(cfg.Partners) > 0 {
		uri := os.Getenv("DATABASE_URL")
		if uri == "" {
			log.Fatal("partner integration requires DATABASE_URL")
		}
		db, err = store.Open(context.Background(), uri)
		if err != nil {
			log.Fatal("invalid partner database configuration")
		}
		defer db.Close()
		cfg.Pool = db.Pool
	}
	handler, err := membership.New(cfg)
	if err != nil {
		log.Fatal(err)
	}
	if db != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		err = db.Migrate(ctx)
		cancel()
		if err != nil {
			log.Fatal("partner database migration failed")
		}
		go handler.RunPartnerJobs(context.Background())
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	if p, err := strconv.ParseUint(port, 10, 16); err != nil || p == 0 {
		log.Fatal("invalid PORT")
	}
	srv := &http.Server{Addr: ":" + port, Handler: http.TimeoutHandler(handler, 28*time.Second, `{"code":"UPSTREAM_TIMEOUT","request_id":"timeout"}`),
		ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 24 << 10}
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
