package app

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRouteHashAndAliasBoundaries(t *testing.T) {
	cfg := testConfig()
	cfg.MaxBodyBytes = 4096
	cfg.ModelAliases = map[string]string{"alias": "canonical"}
	s := &Server{Config: cfg}
	for _, tc := range []struct {
		path, model string
		media       bool
	}{
		{"/v1/chat/completions", "text", false}, {"/v1/responses", "alias", false},
		{"/v1/chat/completions", "gpt-image-2", true}, {"/v1/images/generations", "other", true},
	} {
		t.Run(tc.path+"/"+tc.model, func(t *testing.T) {
			raw := `{ "model": "` + tc.model + `", "input": "hello" }`
			request := httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(raw))
			request.Header.Set("Content-Type", "application/json")
			prepared, err := s.readRouteBody(request, tc.path)
			if err != nil {
				t.Fatal(err)
			}
			defer prepared.body.Close()
			body, err := io.ReadAll(prepared.body)
			if err != nil {
				t.Fatal(err)
			}
			if prepared.model != tc.model || prepared.length != int64(len(body)) {
				t.Fatal("route metadata changed")
			}
			if tc.model == "alias" {
				if extractModel(body, "application/json") != "canonical" {
					t.Fatal("alias was not mapped")
				}
			} else if string(body) != raw {
				t.Fatal("unmapped request bytes changed")
			}
			if tc.media && prepared.hash != hashRequestBody(body) {
				t.Error("media lost its canonical hash")
			}
			if !tc.media && prepared.hash != "" {
				t.Error("text paid for an unused media hash")
			}
		})
	}
}

func BenchmarkTextRouteBody(b *testing.B) {
	cfg := testConfig()
	cfg.MaxBodyBytes = 12 << 20
	cfg.ModelAliases = map[string]string{"alias": "canonical"}
	s := &Server{Config: cfg}
	for _, size := range []int{4096, 100 << 10, 1 << 20, 5 << 20, 10 << 20} {
		b.Run(fmt.Sprintf("%dKiB", size>>10), func(b *testing.B) {
			raw := `{"model":"text","input":"` + strings.Repeat("x", size) + `"}`
			r := httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
			r.Header.Set("Content-Type", "application/json")
			b.ReportAllocs()
			b.SetBytes(int64(len(raw)))
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				r.Body = io.NopCloser(strings.NewReader(raw))
				out, err := s.readRouteBody(r, r.URL.Path)
				if err != nil {
					b.Fatal(err)
				}
				out.body.Close()
			}
		})
	}
}
