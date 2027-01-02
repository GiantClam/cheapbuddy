package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
)

func TestCustomerModelCatalogError(t *testing.T) {
	for _, test := range []struct {
		name     string
		upstream int
		body     string
		status   int
		kind     string
	}{
		{"invalid key", 401, `{"code":"INVALID_API_KEY"}`, 401, "authentication_error"},
		{"group denied", 403, `{"code":"GROUP_NOT_ALLOWED","message":"余额不足 private-key"}`, 403, "permission_error"},
		{"unknown forbidden", 403, `{"message":"private-key"}`, 403, "permission_error"},
		{"legacy insufficient balance", 403, `{"code":"INSUFFICIENT_BALANCE","message":"private-key"}`, 402, "billing_error"},
		{"payment required", 402, `{"error":{"code":"INSUFFICIENT_BALANCE","message":"private-key"}}`, 402, "billing_error"},
		{"unknown payment error", 402, `{"code":"UNEXPECTED","message":"private-key"}`, 502, "upstream_error"},
		{"unknown backend failure", 500, `{"code":"INSUFFICIENT_BALANCE","message":"private-key"}`, 502, "upstream_error"},
		{"rate limited", 429, `{"code":"RATE_LIMITED"}`, 429, "rate_limit_error"},
	} {
		t.Run(test.name, func(t *testing.T) {
			backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Set-Cookie", "private-cookie")
				w.WriteHeader(test.upstream)
				_, _ = io.WriteString(w, test.body)
			}))
			defer backend.Close()
			for _, enforce := range []bool{false, true} {
				server := &Server{Config: config.Config{Sub2APIURL: backend.URL, Sub2APITimeout: time.Second, EnforceMediaModelPermissions: enforce}}
				response := httptest.NewRecorder()
				server.handleModels(response, httptest.NewRequest(http.MethodGet, "/v1/models", nil), "customer-key", "catalog-check")
				var payload struct {
					Error       map[string]string `json:"error"`
					RechargeURL string            `json:"recharge_url"`
				}
				if json.Unmarshal(response.Body.Bytes(), &payload) != nil || response.Code != test.status || payload.Error["type"] != test.kind {
					t.Errorf("media enforcement=%v: response = %d %s", enforce, response.Code, response.Body.String())
				}
				if strings.Contains(response.Body.String(), "private-") || response.Header().Get("Set-Cookie") != "" {
					t.Fatal("upstream error escaped the public boundary")
				}
				if test.status == http.StatusPaymentRequired && (payload.Error["code"] != "INSUFFICIENT_BALANCE" || payload.Error["recharge_url"] != rechargeURL || payload.RechargeURL != rechargeURL || response.Header().Get("Cache-Control") != "no-store") {
					t.Errorf("missing billing error details: %s", response.Body.String())
				}
				if test.status == http.StatusTooManyRequests && response.Header().Get("Retry-After") == "" {
					t.Fatal("rate-limited catalog omitted Retry-After")
				}
			}
		})
	}
}

func TestShadowCatalogAuthFailureIsNotCustomerAuthFailure(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer backend.Close()
	server := &Server{Config: config.Config{Sub2APIURL: "http://sub2api.invalid", NewAPIURL: backend.URL, Sub2APITimeout: time.Second}}
	_, status, err := server.fetchModelsPayload(httptest.NewRequest(http.MethodGet, "/v1/models", nil), backend.URL, "shadow-token", "catalog-check", false)
	if err == nil || status != http.StatusBadGateway {
		t.Fatalf("shadow catalog status = %d, err = %v", status, err)
	}
}

func TestShadowCatalogBalanceFailureIsNotCustomerBillingError(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Authorization") {
		case "Bearer customer-key":
			_, _ = io.WriteString(w, `{"data":[{"id":"native-text"}]}`)
		case "Bearer shadow-token":
			writeJSON(w, http.StatusForbidden, map[string]string{"code": "INSUFFICIENT_BALANCE", "message": "private-shadow-token"})
		default:
			t.Error("unexpected catalog credential")
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer backend.Close()
	cfg := mediaPermissionsConfig(backend.URL, backend.URL)
	cfg.EnforceMediaModelPermissions = false
	server := mediaPermissionsCachedServer(t, cfg)
	response := httptest.NewRecorder()
	server.handleModels(response, httptest.NewRequest(http.MethodGet, "/v1/models", nil), "customer-key", "catalog-check")
	if response.Code != http.StatusBadGateway || !strings.Contains(response.Body.String(), "upstream_error") || strings.Contains(response.Body.String(), "private-") {
		t.Fatalf("shadow catalog response = %d %s", response.Code, response.Body.String())
	}
}
