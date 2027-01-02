package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

func TestPlanMediaCatalogUsesExactACLAndDecision(t *testing.T) {
	for _, tc := range []struct {
		name, imageMode, videoMode string
		acl, want                  []string
		catalogCalls               int32
	}{
		{"subscription NewAPI pair", "subscription_newapi", "subscription_newapi", []string{subscriptionImageModel, subscriptionVideoModel}, []string{subscriptionImageModel, subscriptionVideoModel}, 1},
		{"native image only", "native", "", []string{subscriptionImageModel, subscriptionVideoModel}, []string{subscriptionImageModel}, 0},
		{"ACL denies video", "subscription_newapi", "subscription_newapi", []string{subscriptionImageModel}, []string{subscriptionImageModel}, 1},
		{"wallet image decision denied", "wallet", "subscription_newapi", []string{subscriptionImageModel, subscriptionVideoModel}, []string{subscriptionVideoModel}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var catalogCalls atomic.Int32
			customer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/v1/models":
					_, _ = io.WriteString(w, `{"data":[{"id":"text-model"},{"id":"gpt-image-2.6","source":"native"},{"id":"MiniMax-H3"},{"id":"gemini-nano-banana-3"}]}`)
				case "/api/internal/cheapbuddy/identity":
					_, _ = io.WriteString(w, `{"user_id":1,"api_key_id":6}`)
				case "/api/internal/cheapbuddy/media-model-permissions":
					var body struct{ Models []string }
					err := json.NewDecoder(r.Body).Decode(&body)
					models := tc.acl
					if len(body.Models) == 1 && body.Models[0] == nanoBanana3Model {
						models = []string{nanoBanana3Model}
					} else if len(body.Models) == 1 && (body.Models[0] == subscriptionImageModel || body.Models[0] == subscriptionVideoModel) {
						models = body.Models
					} else if err != nil || !slices.Contains(body.Models, subscriptionImageModel) || !slices.Contains(body.Models, subscriptionVideoModel) {
						t.Errorf("unexpected ACL request: %+v, %v", body, err)
					}
					_ = json.NewEncoder(w).Encode(map[string][]string{"models": models})
				default:
					t.Errorf("unexpected Sub2API call: %s", r.URL)
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer customer.Close()
			decision := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/internal/membership/media-authorization" {
					w.WriteHeader(http.StatusAccepted)
					return
				}
				var input struct{ Model, Path string }
				if err := json.NewDecoder(r.Body).Decode(&input); r.URL.Path != "/internal/membership/media-decision" || err != nil {
					t.Errorf("unexpected decision request: %s %+v %v", r.URL, input, err)
				}
				var mode string
				switch input {
				case struct{ Model, Path string }{subscriptionImageModel, "/v1/images/generations"}:
					mode = tc.imageMode
				case struct{ Model, Path string }{subscriptionVideoModel, "/v1/videos"}:
					if len(tc.acl) == 1 {
						t.Error("decision queried for ACL-denied video")
					}
					mode = tc.videoMode
				default:
					t.Errorf("unexpected model/path decision: %+v", input)
				}
				if mode == "" {
					w.WriteHeader(http.StatusForbidden)
					return
				}
				_ = json.NewEncoder(w).Encode(map[string]string{"billing_mode": mode})
			}))
			defer decision.Close()
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet && r.URL.Path == "/api/pricing" {
					_, _ = io.WriteString(w, `{"data":[{"model_name":"gpt-image-2.6"},{"model_name":"MiniMax-H3"}]}`)
					return
				}
				catalogCalls.Add(1)
				if r.Method != http.MethodGet || r.URL.Path != "/v1/models" {
					t.Errorf("unexpected NewAPI call: %s %s", r.Method, r.URL)
				}
				_, _ = io.WriteString(w, `{"data":[{"id":"MiniMax-H3","type":"video","source":"newapi"},{"id":"gpt-image-2.6","type":"image","source":"newapi"},{"id":"gemini-nano-banana-3","type":"image"}]}`)
			}))
			defer provider.Close()
			cfg := membershipMediaTestConfig(customer.URL, decision.URL)
			cfg.EnforceMediaModelPermissions = true
			cfg.SubscriptionMediaBillingEnabled = true
			cfg.NewAPIURL = provider.URL
			cfg.QuotaPerUSD = 500000
			cfg.VerifiedMediaModels[subscriptionVideoModel] = struct{}{}
			cfg.ReservationQuotaByModel[subscriptionVideoModel] = 100
			cfg.MediaMultiplierByModel[subscriptionVideoModel] = 1
			cfg.MediaBillingModeByModel = map[string]string{subscriptionVideoModel: "paid"}
			s := mediaPermissionsCachedServer(t, cfg)
			s.Transport = http.DefaultTransport
			get := func(path string) *httptest.ResponseRecorder {
				r := httptest.NewRequest(http.MethodGet, path, nil)
				r.Header.Set("Authorization", "Bearer customer-key")
				w := httptest.NewRecorder()
				s.Router().ServeHTTP(w, r)
				return w
			}
			result := get("/v1/models")
			var catalog struct {
				Data []struct{ ID, Source string }
			}
			if err := json.Unmarshal(result.Body.Bytes(), &catalog); result.Code != http.StatusOK || err != nil {
				t.Fatalf("catalog status=%d body=%s err=%v", result.Code, result.Body, err)
			}
			models := make(map[string]string)
			for _, row := range catalog.Data {
				models[row.ID] = row.Source
			}
			if _, found := models["text-model"]; !found || len(models) != len(tc.want)+1 {
				t.Fatalf("catalog models = %v, want text and %v", models, tc.want)
			}
			for _, id := range tc.want {
				wantSource := "newapi"
				if id == subscriptionImageModel && tc.imageMode == "native" {
					wantSource = "native"
				}
				if models[id] != wantSource {
					t.Errorf("%s source=%q, want %q", id, models[id], wantSource)
				}
			}
			result = get("/v1/pricing?model=" + nanoBanana3Model)
			if result.Code != http.StatusNotFound || strings.Contains(result.Body.String(), "quota") || catalogCalls.Load() != tc.catalogCalls {
				t.Fatalf("pricing status=%d body=%s catalog calls=%d", result.Code, result.Body, catalogCalls.Load())
			}
			if tc.name == "subscription NewAPI pair" {
				for _, model := range []string{subscriptionImageModel, subscriptionVideoModel} {
					result = get("/v1/pricing?model=" + model)
					if result.Code != http.StatusOK || !strings.Contains(result.Body.String(), `"funding_source":"subscription"`) {
						t.Errorf("%s subscription quote: %d %s", model, result.Code, result.Body)
					}
				}
				s.Config.SubscriptionMediaBillingEnabled = false
				for _, model := range []string{subscriptionImageModel, subscriptionVideoModel} {
					if result = get("/v1/pricing?model=" + model); result.Code != http.StatusNotFound {
						t.Errorf("disabled %s subscription quote: %d %s", model, result.Code, result.Body)
					}
				}
			}
		})
	}
}
