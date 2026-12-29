package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
)

func TestMembershipMediaKeepsSubmissionPollingAndDownloads(t *testing.T) {
	databaseURL := os.Getenv("RELAY_STORE_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("isolated PostgreSQL not configured")
	}
	ctx := context.Background()
	durable, err := store.Open(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer durable.Close()
	if err := durable.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		mode, key  string
		legacy     bool
		quota      int64
		walletRPCs int32
	}{
		{"paid", "existing-media-key", true, 100, 1},
		{"free", "purchased-key", false, 0, 0},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			verifyMembershipMediaTask(t, durable, tc.mode, tc.key, tc.legacy, tc.quota, tc.walletRPCs)
		})
	}
}

func verifyMembershipMediaTask(t *testing.T, durable *store.Store, mode, key string, enforceLegacy bool, quota int64, walletRPCs int32) {
	t.Helper()
	ctx := context.Background()
	userID := time.Now().UnixMicro()
	keyID := userID + 1
	requestID, taskID := "membership-"+newRequestID(), "task-"+newRequestID()
	defer func() {
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.media_requests WHERE request_id=$1`, requestID)
		_, _ = durable.Pool.Exec(ctx, `DELETE FROM cheapbuddy_integration.user_mappings WHERE cheapbuddy_user_id=$1`, userID)
	}()

	var identities, legacyChecks, decisions, reserves, tasks atomic.Int32
	var denyLegacy, blockMembership atomic.Bool
	s := membershipSubmissionServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/identity":
			identities.Add(1)
			_, _ = fmt.Fprintf(w, `{"user_id":%d,"api_key_id":%d}`, userID, keyID)
		case "/api/internal/cheapbuddy/media-model-permissions":
			legacyChecks.Add(1)
			if denyLegacy.Load() {
				_, _ = io.WriteString(w, `{"models":[]}`)
				return
			}
			_, _ = io.WriteString(w, `{"models":["gemini-nano-banana-3"]}`)
		case "/api/internal/cheapbuddy/billing/reserve":
			if decisions.Load() != 1 {
				t.Error("wallet reservation ran before membership allowed the request")
			}
			reserves.Add(1)
			_, _ = io.WriteString(w, `{}`)
		default:
			t.Errorf("unexpected account request: %s", r.URL.Path)
			w.WriteHeader(http.StatusInternalServerError)
		}
	}, func(w http.ResponseWriter, r *http.Request) {
		decisions.Add(1)
		if blockMembership.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	s.Store = durable
	s.Config.EnforceMediaModelPermissions = enforceLegacy
	s.Config.MediaBillingModeByModel = map[string]string{nanoBanana3Model: mode}
	s.Config.TokenEncryptionKey = "shadow-encryption-fixture"
	ciphertext, err := cryptobox.Encrypt("shadow-token", s.Config.TokenEncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := durable.SaveMapping(ctx, store.Mapping{CheapBuddyUserID: userID, Sub2APIAPIKeyID: keyID, NewAPIUserID: userID, NewAPITokenCiphertext: ciphertext}); err != nil {
		t.Fatal(err)
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer shadow-token" || r.URL.Query().Has("download_token") {
			t.Error("request did not preserve shadow authorization or leaked the download token")
		}
		if r.Method == http.MethodPost {
			tasks.Add(1)
			w.Header().Set("X-Oneapi-Request-Id", "provider-request")
			writeJSON(w, http.StatusOK, map[string]string{"id": taskID, "status": "queued"})
			return
		}
		_, _ = io.WriteString(w, r.URL.Path)
	}))
	defer provider.Close()
	s.Config.NewAPIURL = provider.URL
	router := s.Router()
	call := func(method, target, key string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, target, strings.NewReader(membershipSubmissionBody))
		if key != "" {
			request.Header.Set("Authorization", "Bearer "+key)
		}
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-Request-ID", requestID)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		return response
	}

	wantLegacy := int32(0)
	if enforceLegacy {
		wantLegacy = 1
	}
	result := call(http.MethodPost, "/v1/videos", key)
	if result.Code != http.StatusOK || !strings.Contains(result.Body.String(), taskID) || identities.Load() != 1 || legacyChecks.Load() != wantLegacy || decisions.Load() != 1 || reserves.Load() != walletRPCs || tasks.Load() != 1 {
		t.Fatalf("submit status=%d, identities=%d legacy=%d decisions=%d reserves=%d tasks=%d: %s", result.Code, identities.Load(), legacyChecks.Load(), decisions.Load(), reserves.Load(), tasks.Load(), result.Body.String())
	}
	stored, found, err := durable.FindMediaRequest(ctx, requestID)
	if err != nil || !found || stored.CheapBuddyUserID != userID || stored.APIKeyID != keyID || stored.ReservationAmount != quota || stored.NativeTaskID != taskID {
		t.Fatalf("submission lost task or billing identity: %+v, found=%v, err=%v", stored, found, err)
	}
	if enforceLegacy {
		denyLegacy.Store(true)
		result = call(http.MethodPost, "/v1/videos", key)
		if result.Code != http.StatusForbidden || legacyChecks.Load() != 2 || decisions.Load() != 1 || reserves.Load() != walletRPCs || tasks.Load() != 1 {
			t.Fatalf("legacy denial was bypassed: status=%d body=%s", result.Code, result.Body.String())
		}
	}
	blockMembership.Store(true)
	base := "/v1/videos/" + taskID
	for _, endpoint := range []string{base, base + "/content"} {
		result = call(http.MethodGet, endpoint, key)
		if result.Code != http.StatusOK || result.Body.String() != endpoint {
			t.Fatalf("existing task request %s: status=%d body=%s", endpoint, result.Code, result.Body.String())
		}
	}
	issued := call(http.MethodGet, base+"/download-url", key)
	var download struct {
		URL string `json:"url"`
	}
	if issued.Code != http.StatusOK || json.Unmarshal(issued.Body.Bytes(), &download) != nil || download.URL == "" {
		t.Fatalf("download URL: status=%d body=%s", issued.Code, issued.Body.String())
	}
	result = call(http.MethodGet, download.URL, "")
	if result.Code != http.StatusOK || result.Body.String() != base+"/content" || decisions.Load() != 1 || reserves.Load() != walletRPCs || tasks.Load() != 1 {
		t.Fatalf("capability download: status=%d decisions=%d reserves=%d tasks=%d body=%s", result.Code, decisions.Load(), reserves.Load(), tasks.Load(), result.Body.String())
	}
}
