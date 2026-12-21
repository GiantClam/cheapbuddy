package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
)

const nanoBanana3Model = "gemini-nano-banana-3"

var discountGPTModels = []string{"gpt-6-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra"}

func TestNanoBanana3CatalogMetadataIsImage(t *testing.T) {
	for _, row := range []map[string]any{
		{"id": nanoBanana3Model},
		{"id": nanoBanana3Model, "type": "model", "supported_endpoint_types": []any{"openai"}},
		{"id": nanoBanana3Model, "capabilities": []any{"image_edit"}, "parameter_schema": map[string]any{"size": "provider-value"}},
	} {
		before, _ := json.Marshal(row)
		for _, got := range []map[string]any{normalizeModelMetadata(row), classifySub2APITextModel(row, nil, nil, nil)} {
			if got["type"] != "image" || !hasStringValue(got["capabilities"], "text_to_image") {
				t.Errorf("Nano Banana 3 catalog metadata = %#v, want image/text_to_image", got)
			}
			if hasStringValue(got["capabilities"], "text_generation") {
				t.Error("image model received a synthetic text capability")
			}
			if row["parameter_schema"] != nil && !reflect.DeepEqual(got["parameter_schema"], row["parameter_schema"]) {
				t.Error("provider parameter schema was replaced")
			}
			if hasStringValue(row["capabilities"], "image_edit") && !hasStringValue(got["capabilities"], "image_edit") {
				t.Error("provider image-edit capability was removed")
			}
		}
		after, _ := json.Marshal(row)
		if string(before) != string(after) {
			t.Error("upstream catalog row was mutated")
		}
	}
}

func TestNanoBanana3MediaConfigurationRemainsExplicit(t *testing.T) {
	if !isKnownMediaModelID(nanoBanana3Model) {
		t.Fatal("Nano Banana 3 was not recognized as a media model")
	}
	for _, id := range append([]string{"gemini-text-model", "gemini-nano-banana-3-other"}, discountGPTModels...) {
		if isKnownMediaModelID(id) {
			t.Errorf("unrelated model %q was classified as media", id)
		}
	}
	for _, tc := range []struct {
		name        string
		verified    bool
		billing     string
		reservation bool
		multiplier  bool
		configured  bool
	}{
		{"unverified", false, "paid", true, true, false},
		{"disabled", true, "disabled", true, true, false},
		{"unreserved", true, "paid", false, true, false},
		{"unpriced", true, "paid", true, false, false},
		{"enabled", true, "paid", true, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := testConfig()
			if tc.verified {
				cfg.VerifiedMediaModels = map[string]struct{}{nanoBanana3Model: {}}
			}
			cfg.MediaBillingModeByModel = map[string]string{nanoBanana3Model: tc.billing}
			if tc.reservation {
				cfg.ReservationQuotaByModel = map[string]int64{nanoBanana3Model: 100000}
			}
			if tc.multiplier {
				cfg.MediaMultiplierByModel = map[string]float64{nanoBanana3Model: 1}
			}
			if got := mediaModelConfigured(cfg, nanoBanana3Model); got != tc.configured {
				t.Fatalf("configured = %v, want %v", got, tc.configured)
			}
			if tc.configured && classifyRoute("/v1/chat/completions", nanoBanana3Model, cfg) != routeMediaSubmission {
				t.Error("verified image model did not select NewAPI")
			}
		})
	}
}

func TestNanoBanana3UnconfiguredCatalogIsHidden(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"object": "list", "data": []any{
			map[string]any{"id": nanoBanana3Model}, map[string]any{"id": discountGPTModels[0]},
		}})
	}))
	defer backend.Close()
	server := &Server{Config: config.Config{Sub2APIURL: backend.URL, Sub2APITimeout: time.Second}}
	for _, endpoint := range []string{"/v1/models", "/v1/models/" + nanoBanana3Model} {
		response := httptest.NewRecorder()
		server.handleModels(response, httptest.NewRequest(http.MethodGet, endpoint, nil), "customer-key", "catalog-check")
		if endpoint != "/v1/models" {
			if response.Code != http.StatusNotFound {
				t.Fatalf("unverified image detail status = %d", response.Code)
			}
			continue
		}
		var payload struct{ Data []map[string]any }
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		if response.Code != http.StatusOK || len(payload.Data) != 1 || payload.Data[0]["id"] != discountGPTModels[0] {
			t.Fatalf("unconfigured image leaked into catalog: %d %s", response.Code, response.Body.String())
		}
	}
}

func TestDiscountGPTModelsUseExistingTextRoutes(t *testing.T) {
	for _, model := range discountGPTModels {
		for _, endpoint := range []string{"/v1/chat/completions", "/v1/responses"} {
			t.Run(model+endpoint, func(t *testing.T) {
				payload := `{"model":"` + model + `","messages":[],"input":"hello"}`
				calls := 0
				backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls++
					body, _ := io.ReadAll(r.Body)
					if r.URL.Path != endpoint || string(body) != payload || r.Header.Get("Authorization") != "Bearer customer-key" {
						t.Error("text request path, model, body, or customer credential changed")
					}
					writeJSON(w, http.StatusOK, map[string]any{"model": model})
				}))
				defer backend.Close()
				cfg := testConfig()
				cfg.Sub2APIURL, cfg.MaxBodyBytes = backend.URL, 1<<20
				cfg.VerifiedMediaModels = map[string]struct{}{nanoBanana3Model: {}}
				server := &Server{Config: cfg}
				request := httptest.NewRequest(http.MethodPost, endpoint, strings.NewReader(payload))
				request.Header.Set("Authorization", "Bearer customer-key")
				request.Header.Set("Content-Type", "application/json")
				response := httptest.NewRecorder()
				server.Router().ServeHTTP(response, request)
				if response.Code != http.StatusOK || calls != 1 {
					t.Fatalf("text status=%d upstream calls=%d body=%s", response.Code, calls, response.Body.String())
				}
				cfg.TextPaths = map[string]struct{}{}
				if isAllowedPath(endpoint, cfg) || classifyRoute(endpoint, model, cfg) != routeNone {
					t.Fatal("GPT release broadened the explicit path allowlist")
				}
			})
		}
	}
}

func TestReleaseModelsRespectExplicitCatalogAllowlist(t *testing.T) {
	rows := []any{map[string]any{"id": nanoBanana3Model}}
	for _, id := range discountGPTModels {
		rows = append(rows, map[string]any{"id": id})
	}
	cfg := config.Config{CatalogModelAllowlist: map[string]struct{}{discountGPTModels[0]: {}}}
	if got := filterCatalogRows(rows, cfg.CatalogModelAllowlist); len(got) != 1 || got[0].(map[string]any)["id"] != discountGPTModels[0] {
		t.Fatalf("catalog allowlist was broadened: %#v", got)
	}
	for _, id := range append([]string{nanoBanana3Model}, discountGPTModels[1:]...) {
		if catalogModelAllowed(cfg, id) {
			t.Errorf("unlisted model detail %q was allowed", id)
		}
	}
}
