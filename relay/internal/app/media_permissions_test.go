package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/cheapbuddy/relay/internal/upstream"
	"github.com/redis/go-redis/v9"
)

func TestAuthorizeMediaModelUsesCustomerGroupPermissions(t *testing.T) {
	for _, tc := range []struct {
		name    string
		status  int
		body    string
		want    int
		allowed bool
	}{
		{"allowed", 200, `{"models":["gemini-nano-banana-3"]}`, 200, true},
		{"denied", 200, `{"models":[]}`, 403, false},
		{"exact ID required", 200, `{"models":["gemini-nano-banana-3-8k"]}`, 502, false},
		{"empty permissions", 200, `{"models":[]}`, 403, false},
		{"unauthorized", 401, `{"error":"private-upstream-secret"}`, 401, false},
		{"forbidden", 403, `{"error":"private-upstream-secret"}`, 403, false},
		{"rate limited", 429, `{"error":"private-upstream-secret"}`, 429, false},
		{"upstream failure", 500, `{"error":"private-upstream-secret"}`, 502, false},
		{"upstream missing", 404, `{}`, 502, false},
		{"invalid JSON", 200, `private-upstream-secret`, 502, false},
		{"invalid permissions", 200, `{"models":null}`, 502, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				if r.Method != http.MethodPost || r.URL.Path != "/api/internal/cheapbuddy/media-model-permissions" || r.Header.Get("Authorization") != "Bearer service-token" || r.Header.Get("X-Request-ID") != "permission-check" {
					t.Error("permission lookup changed the service credential, private path, or trace ID")
				}
				var payload struct {
					APIKey string   `json:"api_key"`
					Models []string `json:"models"`
				}
				if json.NewDecoder(r.Body).Decode(&payload) != nil || payload.APIKey != "customer-key" || len(payload.Models) != 1 || payload.Models[0] != nanoBanana3Model {
					t.Error("permission lookup omitted the customer key or exact requested model")
				}
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer backend.Close()
			s := &Server{Config: config.Config{EnforceMediaModelPermissions: true, Sub2APIURL: backend.URL, Sub2APITimeout: time.Second, RelayServiceToken: "service-token"}}
			response := httptest.NewRecorder()
			if got := s.authorizeMediaModel(response, httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil), nanoBanana3Model, "customer-key", "permission-check"); got != tc.allowed || response.Code != tc.want || calls != 1 {
				t.Fatalf("allowed=%v status=%d calls=%d body=%s", got, response.Code, calls, response.Body.String())
			}
			if strings.Contains(response.Body.String(), "private-") {
				t.Fatal("upstream error leaked")
			}
			if tc.want == 429 && response.Header().Get("Retry-After") == "" {
				t.Fatal("catalog rate limit omitted Retry-After")
			}
		})
	}
}

func TestAuthorizeMediaModelDisabledSkipsCatalog(t *testing.T) {
	s := &Server{}
	response := httptest.NewRecorder()
	if !s.authorizeMediaModel(response, httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil), nanoBanana3Model, "customer-key", "disabled") || response.Body.Len() != 0 {
		t.Fatal("disabled enforcement changed legacy authorization")
	}
}

func TestAuthorizeMediaModelTransportFailureIsClosed(t *testing.T) {
	for _, endpoint := range []string{"://invalid-url", "http://127.0.0.1:1"} {
		s := &Server{Config: config.Config{EnforceMediaModelPermissions: true, Sub2APIURL: endpoint, Sub2APITimeout: time.Second}}
		response := httptest.NewRecorder()
		if s.authorizeMediaModel(response, httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil), nanoBanana3Model, "customer-key", "unavailable") || response.Code != http.StatusBadGateway {
			t.Fatalf("failed lookup authorized media: %d %s", response.Code, response.Body.String())
		}
	}
}

func TestMediaPermissionsDenySubmissionBeforeMappingOrWallet(t *testing.T) {
	for _, endpoint := range []string{"/v1/chat/completions", "/v1/images/generations"} {
		t.Run(endpoint, func(t *testing.T) {
			catalogCalls, providerCalls, walletCalls := 0, 0, 0
			backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/internal/cheapbuddy/media-model-permissions" {
					catalogCalls++
					_, _ = io.WriteString(w, `{"models":[]}`)
					return
				}
				walletCalls++
				w.WriteHeader(http.StatusInternalServerError)
			}))
			defer backend.Close()
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				providerCalls++
				w.WriteHeader(http.StatusInternalServerError)
			}))
			defer provider.Close()
			s := &Server{Config: mediaPermissionsConfig(backend.URL, provider.URL)}
			request := httptest.NewRequest(http.MethodPost, endpoint, strings.NewReader(`{"model":"gemini-nano-banana-3","prompt":"test"}`))
			request.Header.Set("Authorization", "Bearer customer-key")
			request.Header.Set("Content-Type", "application/json")
			response := httptest.NewRecorder()
			// Nil identity/mapping dependencies make any premature side effect fail.
			s.Router().ServeHTTP(response, request)
			if response.Code != http.StatusForbidden || catalogCalls != 1 || providerCalls != 0 || walletCalls != 0 {
				t.Fatalf("status=%d catalog=%d provider=%d wallet=%d body=%s", response.Code, catalogCalls, providerCalls, walletCalls, response.Body.String())
			}
		})
	}
}

func TestMediaPermissionsDenyPricingBeforeShadowMapping(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/internal/cheapbuddy/media-model-permissions" {
			t.Errorf("unexpected side effect before permission check: %s", r.URL.Path)
		}
		_, _ = io.WriteString(w, `{"models":[]}`)
	}))
	defer backend.Close()
	s := &Server{Config: mediaPermissionsConfig(backend.URL, "http://newapi.invalid")}
	response := httptest.NewRecorder()
	s.handlePricing(response, httptest.NewRequest(http.MethodGet, "/v1/pricing?model="+nanoBanana3Model, nil), "customer-key", "pricing-check")
	if response.Code != http.StatusForbidden {
		t.Fatalf("pricing permission status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestZeroWalletCanQuoteButCannotGeneratePaidImage(t *testing.T) {
	var reservations, dispatches atomic.Int32
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/internal/cheapbuddy/media-model-permissions":
			_, _ = io.WriteString(w, `{"models":["gpt-image-2.6"]}`)
		case "/api/internal/cheapbuddy/billing/reserve":
			reservations.Add(1)
			var hold struct {
				KeyID  int64 `json:"api_key_id"`
				Amount int64 `json:"amount"`
			}
			if json.NewDecoder(r.Body).Decode(&hold) != nil || hold.KeyID != 6 || hold.Amount != 200 {
				t.Errorf("wrong paid image hold: %+v", hold)
			}
			writeJSON(w, http.StatusPaymentRequired, map[string]string{"code": "INSUFFICIENT_BALANCE"})
		default:
			t.Errorf("unexpected Sub2API request: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer native.Close()
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/api/pricing" && r.Header.Get("Authorization") == "Bearer shadow-token" {
			_, _ = io.WriteString(w, `{"data":[{"model_name":"gpt-image-2.6"}]}`)
			return
		}
		dispatches.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer provider.Close()
	cfg := mediaPermissionsConfig(native.URL, provider.URL)
	cfg.QuotaPerUSD = 10000
	s := mediaPermissionsCachedServer(t, cfg)
	s.Transport = http.DefaultTransport
	router := s.Router()

	quote := httptest.NewRequest(http.MethodGet, "/v1/pricing?model=gpt-image-2.6&n=2", nil)
	quote.Header.Set("Authorization", "Bearer customer-key")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, quote)
	var price struct {
		CheapBuddy struct {
			Reservation struct {
				Quota int64   `json:"estimated_quota"`
				USD   float64 `json:"estimated_amount_usd"`
			} `json:"reservation"`
		} `json:"cheapbuddy"`
	}
	if json.Unmarshal(response.Body.Bytes(), &price) != nil || response.Code != http.StatusOK || price.CheapBuddy.Reservation.Quota != 200 || price.CheapBuddy.Reservation.USD != 0.02 || reservations.Load() != 0 {
		t.Fatalf("quote: status=%d reserve calls=%d body=%s", response.Code, reservations.Load(), response.Body.String())
	}

	generate := httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"gpt-image-2.6","prompt":"test","n":2}`))
	generate.Header.Set("Authorization", "Bearer customer-key")
	generate.Header.Set("Content-Type", "application/json")
	response = httptest.NewRecorder()
	router.ServeHTTP(response, generate)
	if response.Code != http.StatusPaymentRequired || reservations.Load() != 1 || dispatches.Load() != 0 {
		t.Fatalf("generate: status=%d reserve calls=%d dispatches=%d body=%s", response.Code, reservations.Load(), dispatches.Load(), response.Body.String())
	}
}

func TestMediaPermissionsKeepPromoCatalogExactWithoutShadowAccess(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/internal/cheapbuddy/media-model-permissions" {
			_, _ = io.WriteString(w, `{"models":[]}`)
			return
		}
		if r.URL.Path != "/v1/models" {
			t.Errorf("unexpected non-catalog request: %s", r.URL.Path)
		}
		models := make([]map[string]string, 0, len(discountGPTModels))
		for _, id := range discountGPTModels {
			models = append(models, map[string]string{"id": id})
		}
		writeJSON(w, http.StatusOK, map[string]any{"object": "list", "data": models})
	}))
	defer backend.Close()
	s := &Server{Config: mediaPermissionsConfig(backend.URL, "http://newapi.invalid")}
	for _, endpoint := range []string{"/v1/models", "/v1/models/" + nanoBanana3Model} {
		response := httptest.NewRecorder()
		s.handleModels(response, httptest.NewRequest(http.MethodGet, endpoint, nil), "customer-key", "promo-catalog")
		if endpoint != "/v1/models" {
			if response.Code != http.StatusForbidden {
				t.Fatalf("unauthorized media detail status=%d body=%s", response.Code, response.Body.String())
			}
			continue
		}
		var payload struct{ Data []map[string]any }
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		if response.Code != 200 || len(payload.Data) != len(discountGPTModels) {
			t.Fatalf("promo catalog changed: %d %s", response.Code, response.Body.String())
		}
		for i, row := range payload.Data {
			if row["id"] != discountGPTModels[i] || row["type"] != "text" {
				t.Fatalf("text model changed: %#v", row)
			}
		}
	}
}

func TestMediaPermissionsFilterMergedCatalogAndDetails(t *testing.T) {
	for _, enforce := range []bool{true, false} {
		t.Run(map[bool]string{true: "enforced", false: "legacy"}[enforce], func(t *testing.T) {
			customer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/internal/cheapbuddy/media-model-permissions" {
					_, _ = io.WriteString(w, `{"models":["gemini-nano-banana-3"]}`)
					return
				}
				// Text discovery excludes a media model that the group permits.
				_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"gpt-6-astra"}]}`)
			}))
			defer customer.Close()
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer shadow-token" {
					t.Error("provider request did not use shadow token")
				}
				if r.URL.Path == "/v1/models" {
					_, _ = io.WriteString(w, `{"data":[{"id":"gemini-nano-banana-3","type":"image"},{"id":"gpt-image-2.6","type":"image"}]}`)
					return
				}
				if enforce && r.URL.Path == "/v1/models/gpt-image-2.6" {
					t.Error("unauthorized provider detail fetched")
				}
				writeJSON(w, http.StatusOK, map[string]any{"id": strings.TrimPrefix(r.URL.Path, "/v1/models/"), "type": "image"})
			}))
			defer provider.Close()
			cfg := mediaPermissionsConfig(customer.URL, provider.URL)
			cfg.EnforceMediaModelPermissions = enforce
			s := mediaPermissionsCachedServer(t, cfg)
			for _, endpoint := range []string{"/v1/models", "/v1/models/" + nanoBanana3Model, "/v1/models/gpt-image-2.6"} {
				response := httptest.NewRecorder()
				s.handleModels(response, httptest.NewRequest(http.MethodGet, endpoint, nil), "customer-key", "merged-catalog")
				want := http.StatusOK
				if enforce && strings.HasSuffix(endpoint, "gpt-image-2.6") {
					want = http.StatusForbidden
				}
				if response.Code != want {
					t.Fatalf("%s status=%d want=%d body=%s", endpoint, response.Code, want, response.Body.String())
				}
				if endpoint == "/v1/models" {
					var payload struct{ Data []map[string]any }
					if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
						t.Fatal(err)
					}
					expected := 3
					if enforce {
						expected = 2
					}
					if len(payload.Data) != expected || payload.Data[0]["id"] != "gpt-6-astra" || payload.Data[0]["type"] != "text" || payload.Data[1]["id"] != nanoBanana3Model || payload.Data[1]["type"] != "image" {
						t.Fatalf("merged catalog changed: %s", response.Body.String())
					}
				}
			}
		})
	}
}

func TestMediaPermissionsHiddenDetailStillRequiresCustomerID(t *testing.T) {
	customer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/internal/cheapbuddy/media-model-permissions" {
			_, _ = io.WriteString(w, `{"models":["gemini-nano-banana-3"]}`)
			return
		}
		_, _ = io.WriteString(w, `{"data":[{"id":"gpt-6-astra"},{"id":"gemini-nano-banana-3"}]}`)
	}))
	defer customer.Close()
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/models" {
			_, _ = io.WriteString(w, `{"data":[{"id":"gemini-nano-banana-3","type":"image"},{"id":"gpt-image-2.6","type":"image"}]}`)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"id": nanoBanana3Model, "type": "image"})
	}))
	defer provider.Close()
	cfg := mediaPermissionsConfig(customer.URL, provider.URL)
	cfg.VisibleMediaModels = map[string]struct{}{}
	s := mediaPermissionsCachedServer(t, cfg)
	for _, tc := range []struct {
		endpoint string
		want     int
	}{
		{"/v1/models", http.StatusOK},
		{"/v1/models/" + nanoBanana3Model, http.StatusOK},
		{"/v1/models/gpt-image-2.6", http.StatusForbidden},
	} {
		response := httptest.NewRecorder()
		s.handleModels(response, httptest.NewRequest(http.MethodGet, tc.endpoint, nil), "customer-key", "hidden-media")
		if response.Code != tc.want {
			t.Fatalf("%s status=%d want=%d body=%s", tc.endpoint, response.Code, tc.want, response.Body.String())
		}
		if tc.endpoint == "/v1/models" {
			var payload struct{ Data []map[string]any }
			if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
				t.Fatal(err)
			}
			if len(payload.Data) != 1 || payload.Data[0]["id"] != "gpt-6-astra" {
				t.Fatalf("hidden media leaked: %s", response.Body.String())
			}
		}
	}
}

func TestMediaPermissionsAliasesCannotBroadenMediaAccess(t *testing.T) {
	cfg := mediaPermissionsConfig("http://sub2api.invalid", "http://newapi.invalid")
	s := &Server{Config: cfg}
	rows := []any{
		map[string]any{"id": "gpt-6-astra", "type": "text"},
		map[string]any{"id": nanoBanana3Model, "type": "image"},
		map[string]any{"id": "gpt-image-2.6"},
		map[string]any{"id": "custom-video-alias", "capabilities": []any{"text_to_video"}},
		map[string]any{"id": "text-alias", "type": "text"},
	}
	before, _ := json.Marshal(rows)
	filtered := s.filterUnauthorizedMediaModels(rows, map[string]struct{}{"gpt-6-astra": {}, nanoBanana3Model: {}})
	if len(filtered) != 3 || filtered[0].(map[string]any)["id"] != "gpt-6-astra" || filtered[1].(map[string]any)["id"] != nanoBanana3Model || filtered[2].(map[string]any)["id"] != "text-alias" {
		t.Fatalf("media aliases leaked or text rows changed: %#v", filtered)
	}
	after, _ := json.Marshal(rows)
	if string(before) != string(after) {
		t.Fatal("source rows mutated")
	}
}

func mediaPermissionsConfig(customerURL, providerURL string) config.Config {
	cfg := testConfig()
	cfg.EnforceMediaModelPermissions = true
	cfg.Sub2APIURL, cfg.NewAPIURL = customerURL, providerURL
	cfg.Sub2APITimeout, cfg.NewAPITimeout = time.Second, time.Second
	cfg.MaxBodyBytes = 1 << 20
	cfg.VerifiedMediaModels = map[string]struct{}{nanoBanana3Model: {}, "gpt-image-2.6": {}}
	cfg.ReservationQuotaByModel = map[string]int64{nanoBanana3Model: 100, "gpt-image-2.6": 100}
	cfg.MediaMultiplierByModel = map[string]float64{nanoBanana3Model: 1, "gpt-image-2.6": 1}
	return cfg
}

type mediaPermissionsCacheHook struct{ mapping string }

func (h mediaPermissionsCacheHook) DialHook(next redis.DialHook) redis.DialHook { return next }
func (h mediaPermissionsCacheHook) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}
func (h mediaPermissionsCacheHook) ProcessHook(_ redis.ProcessHook) redis.ProcessHook {
	return func(_ context.Context, cmd redis.Cmder) error {
		if cmd.Name() == "set" {
			return nil
		}
		value := `{"user_id":1,"api_key_id":6}`
		if strings.HasPrefix(cmd.Args()[1].(string), "relay:mapping:") {
			value = h.mapping
		}
		cmd.(*redis.StringCmd).SetVal(value)
		return nil
	}
}

func mediaPermissionsCachedServer(t *testing.T, cfg config.Config) *Server {
	t.Helper()
	ciphertext, err := cryptobox.Encrypt("shadow-token", cfg.TokenEncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	mapping, err := json.Marshal(store.Mapping{CheapBuddyUserID: 1, Sub2APIAPIKeyID: 6, NewAPIUserID: 10, NewAPITokenCiphertext: ciphertext})
	if err != nil {
		t.Fatal(err)
	}
	client := redis.NewClient(&redis.Options{})
	client.AddHook(mediaPermissionsCacheHook{mapping: string(mapping)})
	t.Cleanup(func() { _ = client.Close() })
	return &Server{Config: cfg, Cache: &cache.Cache{Client: client}, Upstream: upstream.New(time.Second)}
}
