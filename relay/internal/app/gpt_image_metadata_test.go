package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/cache"
	"github.com/cheapbuddy/relay/internal/config"
	"github.com/cheapbuddy/relay/internal/cryptobox"
	"github.com/cheapbuddy/relay/internal/store"
	"github.com/redis/go-redis/v9"
)

func TestGPTImageMetadataEnrichesLiveRowWithoutMutatingUpstream(t *testing.T) {
	for _, explicitType := range []string{"", "image_generation", "custom"} {
		t.Run("type="+explicitType, func(t *testing.T) {
			item := map[string]any{
				"id": "gpt-image-2.5", "object": "model", "owned_by": "openai",
				"supported_endpoint_types": []any{"openai"},
				"capabilities":             []any{"provider_capability"},
				"parameter_schema":         map[string]any{"quality": map[string]any{"default": "provider-default"}},
			}
			if explicitType != "" {
				item["type"] = explicitType
			}
			before, err := json.Marshal(item)
			if err != nil {
				t.Fatal(err)
			}
			got := normalizeModelMetadata(item)
			wantType := explicitType
			if wantType == "" {
				wantType = "image"
			}
			if got["type"] != wantType {
				t.Fatalf("type = %#v, want %q", got["type"], wantType)
			}
			for _, capability := range []string{"text_to_image", "image_edit", "provider_capability"} {
				if !hasStringValue(got["capabilities"], capability) {
					t.Errorf("missing capability %q: %#v", capability, got)
				}
			}
			if hasStringValue(got["capabilities"], "variation") {
				t.Error("unverified GPT variation was advertised")
			}
			for _, field := range []string{"owned_by", "object", "supported_endpoint_types", "parameter_schema"} {
				if !reflect.DeepEqual(got[field], item[field]) {
					t.Errorf("upstream %s changed: %#v", field, got[field])
				}
			}
			after, err := json.Marshal(item)
			if err != nil || string(before) != string(after) {
				t.Fatalf("input mutated: before=%s after=%s err=%v", before, after, err)
			}
		})
	}
	for _, id := range []string{"gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.50", "other-model"} {
		if hasKnownModelMetadata(map[string]any{"id": id}) {
			t.Errorf("metadata fallback matched unrelated ID %q", id)
		}
	}
	if !hasKnownModelMetadata(map[string]any{"id": "gpt-image-2.5"}) {
		t.Error("exact GPT model lacks the known-metadata detail fallback")
	}
}

func TestGPTImageMetadataHandleModelsListAndDetail(t *testing.T) {
	for _, test := range []struct {
		name       string
		textSource bool
		mediaRow   bool
		gate       string
		listed     bool
		detailCode int
	}{
		{"newapi_live_row", false, true, "", true, 200},
		{"duplicate_live_row", true, true, "", true, 200},
		{"known_detail_404", true, false, "", true, 200},
		{"hidden", true, true, "hidden", false, 200},
		{"unverified", true, true, "unverified", false, 404},
		{"unpriced", true, true, "unpriced", false, 404},
		{"unreserved", true, true, "unreserved", false, 404},
		{"source_only_unconfigured", true, false, "unverified", false, 404},
		{"disabled", true, true, "disabled", false, 404},
		{"allowlist_excluded", true, true, "allowlist", false, 404},
	} {
		t.Run(test.name, func(t *testing.T) {
			ciphertext, err := cryptobox.Encrypt("test-shadow-token", "test-encryption-key")
			if err != nil {
				t.Fatal(err)
			}
			mapping, err := json.Marshal(store.Mapping{CheapBuddyUserID: 1, NewAPIUserID: 2, NewAPITokenCiphertext: ciphertext})
			if err != nil {
				t.Fatal(err)
			}
			client := redis.NewClient(&redis.Options{Addr: "unused.invalid:6379"})
			t.Cleanup(func() { _ = client.Close() })
			client.AddHook(gptImageMetadataCacheHook{mapping: string(mapping)})
			cfg := config.Config{
				MediaEnabled: true, Sub2APIURL: "http://text.invalid", NewAPIURL: "http://media.invalid",
				Sub2APITimeout: time.Second, TokenEncryptionKey: "test-encryption-key",
				VerifiedMediaModels:     map[string]struct{}{"gpt-image-2.5": {}, "grok-imagine-image-2.0": {}},
				MediaMultiplierByModel:  map[string]float64{"gpt-image-2.5": 1, "grok-imagine-image-2.0": 1},
				ReservationQuotaByModel: map[string]int64{"gpt-image-2.5": 100, "grok-imagine-image-2.0": 100},
				CatalogModelAllowlist:   map[string]struct{}{"gpt-image-2.5": {}},
			}
			switch test.gate {
			case "hidden":
				cfg.VisibleMediaModels = map[string]struct{}{}
			case "unverified":
				delete(cfg.VerifiedMediaModels, "gpt-image-2.5")
			case "unpriced":
				delete(cfg.MediaMultiplierByModel, "gpt-image-2.5")
			case "unreserved":
				delete(cfg.ReservationQuotaByModel, "gpt-image-2.5")
			case "disabled":
				cfg.MediaBillingModeByModel = map[string]string{"gpt-image-2.5": "disabled"}
			case "allowlist":
				cfg.CatalogModelAllowlist = map[string]struct{}{"some-other-model": {}}
			}
			const liveRow = `{"id":"gpt-image-2.5","object":"model","owned_by":"openai","supported_endpoint_types":["openai"]}`
			transport := mediaResponseTransport(func(r *http.Request) (*http.Response, error) {
				body := `{"data":[]}`
				status := http.StatusOK
				if r.Method != http.MethodGet {
					t.Fatalf("unexpected write request: %s %s", r.Method, r.URL)
				}
				switch {
				case r.URL.Path == "/v1/models" && r.URL.Host == "text.invalid" && test.textSource:
					body = `{"data":[` + liveRow + `]}`
				case r.URL.Path == "/v1/models" && r.URL.Host == "media.invalid":
					body = `{"data":[{"id":"grok-imagine-image-2.0"}`
					if test.mediaRow {
						body += `,` + liveRow
					}
					body += `]}`
				case strings.HasPrefix(r.URL.Path, "/v1/models/"):
					status, body = http.StatusNotFound, `{}`
				}
				return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			server := &Server{Config: cfg, Cache: &cache.Cache{Client: client}, Transport: transport}
			for _, path := range []string{"/v1/models", "/v1/models/gpt-image-2.5"} {
				response := httptest.NewRecorder()
				server.handleModels(response, httptest.NewRequest(http.MethodGet, path, nil), "test-customer-key", "metadata-regression")
				wantStatus := http.StatusOK
				if path != "/v1/models" {
					wantStatus = test.detailCode
				}
				if response.Code != wantStatus {
					t.Fatalf("%s status = %d, want %d: %s", path, response.Code, wantStatus, response.Body.String())
				}
				if response.Code != http.StatusOK {
					continue
				}
				var payload map[string]any
				if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
					t.Fatal(err)
				}
				item := payload
				if path == "/v1/models" {
					rows := payload["data"].([]any)
					if (len(rows) == 1) != test.listed || len(rows) > 1 {
						t.Fatalf("listed=%v, response=%s", test.listed, response.Body.String())
					}
					if !test.listed {
						continue
					}
					item = rows[0].(map[string]any)
				}
				if item["id"] != "gpt-image-2.5" || item["type"] != "image" || item["owned_by"] != "openai" {
					t.Fatalf("%s metadata = %#v", path, item)
				}
				if !reflect.DeepEqual(item["capabilities"], []any{"text_to_image", "image_edit"}) {
					t.Errorf("%s capabilities = %#v", path, item["capabilities"])
				}
				if _, exists := item["parameter_schema"]; exists {
					t.Errorf("invented schema for bare live row: %#v", item["parameter_schema"])
				}
			}
		})
	}
}

type gptImageMetadataCacheHook struct{ mapping string }

func (h gptImageMetadataCacheHook) DialHook(next redis.DialHook) redis.DialHook {
	return func(context.Context, string, string) (net.Conn, error) {
		return nil, fmt.Errorf("metadata test must not dial Redis")
	}
}

func (h gptImageMetadataCacheHook) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		get, ok := cmd.(*redis.StringCmd)
		if !ok || cmd.Name() != "get" {
			return fmt.Errorf("unexpected cache command: %s", cmd.Name())
		}
		switch key := fmt.Sprint(cmd.Args()[1]); {
		case strings.HasPrefix(key, cache.Prefix+"identity:"):
			get.SetVal(`{"user_id":1,"api_key_id":1}`)
		case key == cache.Prefix+"mapping:1":
			get.SetVal(h.mapping)
		default:
			return fmt.Errorf("unexpected cache key: %s", key)
		}
		return nil
	}
}

func (h gptImageMetadataCacheHook) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}
