package main

import (
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/cheapbuddy/relay/internal/membership"
)

func main() {
	standardID, _ := strconv.ParseInt(os.Getenv("MEMBERSHIP_STANDARD_GROUP_ID"), 10, 64)
	proID, _ := strconv.ParseInt(os.Getenv("MEMBERSHIP_PRO_GROUP_ID"), 10, 64)
	handler, err := membership.New(membership.Config{
		Sub2APIURL:        os.Getenv("SUB2API_INTERNAL_URL"),
		BindingURL:        os.Getenv("MEMBERSHIP_BINDING_URL"),
		BindingToken:      os.Getenv("MEMBERSHIP_BINDING_TOKEN"),
		PartnerToken:      os.Getenv("MEMBERSHIP_PARTNER_TOKEN"),
		MediaToken:        os.Getenv("MEMBERSHIP_MEDIA_TOKEN"),
		OperationsToken:   os.Getenv("MEMBERSHIP_OPERATIONS_TOKEN"),
		AdminKey:          os.Getenv("MEMBERSHIP_SUBSCRIPTION_ADMIN_KEY"),
		MediaAdminKey:     os.Getenv("MEMBERSHIP_MEDIA_ADMIN_KEY"),
		ProvisionAdminKey: os.Getenv("MEMBERSHIP_PROVISION_ADMIN_KEY"),
		StandardGroupID:   standardID,
		ProGroupID:        proID,
	})
	if err != nil {
		log.Fatal(err)
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	p, err := strconv.ParseUint(port, 10, 16)
	if err != nil || p == 0 {
		log.Fatal("invalid PORT")
	}
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           http.TimeoutHandler(handler, 18*time.Second, "membership upstream timed out"),
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       8 * time.Second,
		WriteTimeout:      20 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
