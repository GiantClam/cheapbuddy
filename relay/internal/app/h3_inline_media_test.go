package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cheapbuddy/relay/internal/config"
)

func TestPrepareH3InlineMediaPreservesBytesAndClientIdentity(t *testing.T) {
	data := bytes.Repeat([]byte{0x89, 'P', 'N', 'G', 0, 0xff, '\r', '\n'}, 718*1024/8)
	inline := "data:image/png;base64," + base64.StdEncoding.EncodeToString(data)
	body := `{"model":"MiniMax-H3","first_frame":"` + inline + `","prompt":"keep this text","seconds":8,"context_ir_enabled":false,"aigc_watermark":true,"metadata":{"id":9007199254740993}}`
	s := &Server{Config: config.Config{PublicURL: "https://media.example.test/", MaxBodyBytes: 2 << 20}, media: newMediaStore(2 << 20)}
	r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json; charset=utf-8")
	r.Header.Set("Content-Length", strconv.Itoa(len(body)))
	r.Header.Set("Idempotency-Key", "client-idempotency")
	r.Header.Set("Transfer-Encoding", "chunked")
	r.TransferEncoding = []string{"chunked"}
	prepared, err := s.readRouteBody(r, r.URL.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.body.Close()
	r.Body = prepared.body
	r = r.WithContext(context.WithValue(r.Context(), requestHashKey{}, prepared.hash))
	r = r.WithContext(context.WithValue(r.Context(), h3SecondsKey{}, prepared.h3Seconds))
	ctx := r.Context()
	if err := s.prepareH3InlineMedia(r); err != nil {
		t.Fatal(err)
	}
	rewritten, err := io.ReadAll(r.Body)
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(rewritten, &payload); err != nil {
		t.Fatal(err)
	}
	var reference string
	if err := json.Unmarshal(payload["first_frame"], &reference); err != nil {
		t.Fatal(err)
	}
	assertH3InlineAsset(t, s, reference, "image/png", data)
	delete(payload, "first_frame")
	var original map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &original); err != nil {
		t.Fatal(err)
	}
	delete(original, "first_frame")
	got, _ := json.Marshal(payload)
	want, _ := json.Marshal(original)
	if !bytes.Equal(got, want) {
		t.Fatalf("non-media fields changed: got %s, want %s", got, want)
	}
	if r.Context() != ctx || requestHashFromContext(r.Context()) != prepared.hash || prepared.hash != hashRequestBody([]byte(body)) || h3SecondsFromContext(r.Context()) != 8 || mediaIdempotencyKey(r.Header) != "client-idempotency" {
		t.Fatal("original request context, hash, duration, or idempotency changed")
	}
	if r.ContentLength != int64(len(rewritten)) || r.Header.Get("Content-Length") != strconv.Itoa(len(rewritten)) {
		t.Fatal("rewritten body length is stale")
	}
	if len(r.TransferEncoding) != 0 || r.Header.Get("Transfer-Encoding") != "" {
		t.Fatal("normalized body still has chunked transfer metadata")
	}
	if r.GetBody != nil {
		t.Fatal("rewritten provider submission must not be replayable")
	}
}

func TestPrepareH3InlineMediaDoesNotRetryPostOnClosedReusedConnection(t *testing.T) {
	var posts atomic.Int32
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_, _ = io.WriteString(w, "warm")
			return
		}
		_, _ = io.Copy(io.Discard, r.Body)
		if posts.Add(1) == 1 {
			connection, _, err := w.(http.Hijacker).Hijack()
			if err == nil {
				_ = connection.Close()
			}
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer native.Close()
	transport := &http.Transport{MaxConnsPerHost: 1}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, Timeout: 5 * time.Second}
	warmup, err := client.Get(native.URL + "/warmup")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, warmup.Body)
	_ = warmup.Body.Close()
	s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
	r, err := http.NewRequest(http.MethodPost, native.URL+"/v1/videos", strings.NewReader(`{"model":"MiniMax-H3","first_frame":"data:image/png;base64,AAEC/w=="}`))
	if err != nil {
		t.Fatal(err)
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Idempotency-Key", "native-does-not-deduplicate-this")
	var reused atomic.Bool
	r = r.WithContext(httptrace.WithClientTrace(r.Context(), &httptrace.ClientTrace{GotConn: func(info httptrace.GotConnInfo) {
		if info.Reused {
			reused.Store(true)
		}
	}}))
	if err := s.prepareH3InlineMedia(r); err != nil {
		t.Fatal(err)
	}
	response, err := client.Do(r)
	if response != nil {
		_ = response.Body.Close()
	}
	if !reused.Load() {
		t.Fatal("POST did not use the warmed connection")
	}
	if posts.Load() != 1 || err == nil {
		t.Fatalf("closed reused connection must fail without replay: posts=%d error=%v", posts.Load(), err)
	}
}

func assertH3InlineAsset(t *testing.T, s *Server, reference, contentType string, data []byte) {
	t.Helper()
	prefix := strings.TrimRight(s.Config.PublicURL, "/") + "/v1/media/"
	if !strings.HasPrefix(reference, prefix) || !mediaAssetPath.MatchString(strings.TrimPrefix(reference, strings.TrimRight(s.Config.PublicURL, "/"))) {
		t.Fatal("media was not replaced with an opaque configured HTTPS capability")
	}
	r := httptest.NewRequest(http.MethodGet, reference, nil)
	w := httptest.NewRecorder()
	s.handleMediaDownload(w, r, r.URL.Path)
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != contentType || !bytes.Equal(w.Body.Bytes(), data) {
		t.Fatal("temporary URL does not serve the original bytes and MIME")
	}
	blob, ok := s.media.get(strings.TrimPrefix(reference, prefix))
	if !ok || time.Until(blob.expiresAt) < 29*time.Minute || time.Until(blob.expiresAt) > 30*time.Minute {
		t.Fatal("temporary URL does not use the media store expiry")
	}
}

func TestPrepareH3InlineMediaVideoFields(t *testing.T) {
	for _, field := range []string{"first_frame", "last_frame", "input_reference", "reference_image", "image", "images", "reference_video", "reference_audio"} {
		t.Run(field, func(t *testing.T) {
			contentType := "image/png"
			if field == "reference_video" {
				contentType = "video/mp4"
			} else if field == "reference_audio" {
				contentType = "audio/wav"
			}
			inline := "data:" + contentType + ";base64,AAEC/w=="
			var value any = inline
			path := field
			if field == "images" {
				value = []any{inline, "https://images.example.test/unchanged.png"}
				path += "/0"
			}
			body, err := json.Marshal(map[string]any{"model": "MiniMax-H3", field: value, "prompt": inline, "metadata": map[string]any{"url": inline, "data": inline}, "context_ir_enabled": true, "aigc_watermark": false})
			if err != nil {
				t.Fatal(err)
			}
			assertH3InlineRewrite(t, "/v1/videos", string(body), map[string]string{path: contentType})
		})
	}
}

func TestPrepareH3InlineMediaVideoContent(t *testing.T) {
	for _, path := range []string{"/v1/videos", "/v1/video/generations"} {
		t.Run(path, func(t *testing.T) {
			body := `{"model":"MiniMax-H3","content":[{"type":"text","text":"data:image/png;base64,AAEC/w==","url":"data:image/png;base64,AAEC/w=="},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAEC/w==","detail":"high"},"role":"last_frame"},{"type":"video_url","url":"data:video/mp4;base64,AAEC/w==","role":"reference_video"},{"type":"audio_url","audio_url":{"url":"data:audio/wav;base64,AAEC/w=="},"role":"reference_audio"},{"type":"unknown","url":"data:image/png;base64,AAEC/w=="}],"prompt":"keep text","context_ir_enabled":false,"aigc_watermark":true}`
			assertH3InlineRewrite(t, path, body, map[string]string{"content/1/image_url/url": "image/png", "content/2/url": "video/mp4", "content/3/audio_url/url": "audio/wav"})
		})
	}
}

func TestPrepareH3InlineMediaResponsesTypedPartsOnly(t *testing.T) {
	body := `{"model":"MiniMax-H3","input":["data:image/png;base64,AAEC/w==",{"role":"user","content":[{"type":"input_text","text":"data:image/png;base64,AAEC/w==","image_url":"data:image/png;base64,AAEC/w=="},{"type":"input_image","image_url":"data:image/png;base64,AAEC/w==","role":"last_frame","detail":"high"},{"type":"input_video","video_url":{"url":"data:video/mp4;base64,AAEC/w=="},"role":"reference_video"},{"type":"input_audio","audio_url":"data:audio/wav;base64,AAEC/w==","role":"reference_audio"},{"type":"unknown","image_url":"data:image/png;base64,AAEC/w=="}]},{"type":"image_url","image_url":{"url":"data:image/png;base64,AAEC/w=="},"role":"reference_image"},{"role":"user","content":{"type":"video_url","video_url":"data:video/mp4;base64,AAEC/w=="}},{"type":"audio_url","audio_url":{"url":"data:audio/wav;base64,AAEC/w=="}}],"image":"data:image/png;base64,AAEC/w==","first_frame":"data:image/png;base64,AAEC/w==","content":[{"type":"image_url","image_url":{"url":"data:image/png;base64,AAEC/w=="}}],"metadata":{"type":"input_image","image_url":"data:image/png;base64,AAEC/w=="},"context_ir_enabled":true,"aigc_watermark":false}`
	assertH3InlineRewrite(t, "/v1/responses", body, map[string]string{
		"input/1/content/1/image_url":     "image/png",
		"input/1/content/2/video_url/url": "video/mp4",
		"input/1/content/3/audio_url":     "audio/wav",
		"input/2/image_url/url":           "image/png",
		"input/3/content/video_url":       "video/mp4",
		"input/4/audio_url/url":           "audio/wav",
	})
}

func assertH3InlineRewrite(t *testing.T, pathName, body string, mediaPaths map[string]string) {
	t.Helper()
	s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
	r := httptest.NewRequest(http.MethodPost, pathName, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if err := s.prepareH3InlineMedia(r); err != nil {
		t.Fatal(err)
	}
	var actual, expected map[string]any
	if err := json.NewDecoder(r.Body).Decode(&actual); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(body), &expected); err != nil {
		t.Fatal(err)
	}
	for pathName, contentType := range mediaPaths {
		value, reset := h3InlineTestSlot(t, actual, pathName)
		reference, ok := value.(string)
		if !ok {
			t.Fatalf("media at %s is not a URL", pathName)
		}
		assertH3InlineAsset(t, s, reference, contentType, []byte{0, 1, 2, 255})
		original, _ := h3InlineTestSlot(t, expected, pathName)
		reset(original)
	}
	if !reflect.DeepEqual(actual, expected) {
		t.Fatal("normalization changed a role, text, flag, URL, or unrelated field")
	}
	if len(s.media.items) != len(mediaPaths) {
		t.Fatal("untyped or unrelated data was stored")
	}
}

func h3InlineTestSlot(t *testing.T, value any, pathName string) (any, func(any)) {
	t.Helper()
	parts := strings.Split(pathName, "/")
	for index, part := range parts {
		switch node := value.(type) {
		case map[string]any:
			if index == len(parts)-1 {
				return node[part], func(original any) { node[part] = original }
			}
			value = node[part]
		case []any:
			position, err := strconv.Atoi(part)
			if err != nil || position < 0 || position >= len(node) {
				t.Fatalf("invalid array path %s", pathName)
			}
			if index == len(parts)-1 {
				return node[position], func(original any) { node[position] = original }
			}
			value = node[position]
		default:
			t.Fatalf("missing media path %s", pathName)
		}
	}
	t.Fatalf("invalid media path %s", pathName)
	return nil, nil
}

func TestPrepareH3InlineMediaPassThrough(t *testing.T) {
	for _, tc := range []struct {
		name, method, path, contentType, body string
	}{
		{"video URL", "POST", "/v1/videos", "application/json", ` { "model":"MiniMax-H3", "first_frame":"https://example.test/frame.png?secret=unchanged", "context_ir_enabled":false } `},
		{"responses URL", "POST", "/v1/responses", "application/json", ` { "model":"MiniMax-H3", "input":[{"type":"input_image","image_url":"https://example.test/frame.png"}] } `},
		{"video text", "POST", "/v1/videos", "application/json", `{"model":"MiniMax-H3","prompt":"data:image/png;base64,invalid","text":"data:image/png;base64,invalid","data":"data:image/png;base64,invalid","metadata":{"image":"data:image/png;base64,invalid"},"content":[{"type":"text","text":"data:image/png;base64,invalid","url":"data:image/png;base64,invalid"}]}`},
		{"responses string", "POST", "/v1/responses", "application/json", `{"model":"MiniMax-H3","input":"data:image/png;base64,invalid"}`},
		{"responses untyped", "POST", "/v1/responses", "application/json", `{"model":"MiniMax-H3","input":[{"image_url":"data:image/png;base64,invalid"},{"type":"text","text":"data:image/png;base64,invalid"}],"first_frame":"data:image/png;base64,invalid"}`},
		{"multipart", "POST", "/v1/videos", "multipart/form-data; boundary=x", "--x\r\nContent-Disposition: form-data; name=\"first_frame\"\r\n\r\ndata:image/png;base64,AAEC/w==\r\n--x--\r\n"},
		{"other model", "POST", "/v1/videos", "application/json", `{"model":"other","first_frame":"data:image/png;base64,invalid"}`},
		{"other route", "POST", "/v1/images/generations", "application/json", `{"model":"MiniMax-H3","image":"data:image/png;base64,invalid"}`},
		{"poll", "GET", "/v1/videos", "application/json", `{"model":"MiniMax-H3","first_frame":"data:image/png;base64,invalid"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := &Server{Config: config.Config{MaxBodyBytes: 1 << 20}}
			r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			r.Header.Set("Content-Type", tc.contentType)
			originalBody, originalGetBody, length := r.Body, r.GetBody, r.ContentLength
			if err := s.prepareH3InlineMedia(r); err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(r.Body)
			if err != nil || string(got) != tc.body || r.ContentLength != length || (r.GetBody == nil) != (originalGetBody == nil) {
				t.Fatal("pass-through body or metadata changed")
			}
			if tc.name == "multipart" && r.Body != originalBody {
				t.Fatal("multipart body was inspected or replaced")
			}
		})
	}
}

func TestPrepareH3InlineMediaRejectsInvalidDataWithoutAssets(t *testing.T) {
	for _, reference := range []string{
		"data:image/svg+xml;base64,AAEC/w==",
		"data:image/gif;base64,AAEC/w==",
		"data:video/mp4;base64,AAEC/w==",
		"data:image/png;charset=utf-8;base64,AAEC/w==",
		"data:image/png,AAEC/w==",
		"data:image/png;base64,",
		"data:image/png;base64,DO_NOT_LEAK?",
		"data:image/png;base64,AAEC_w==",
		"data:image/png;base64,AAEC/w",
		"data:image/png;base64,AB==",
		"data:image/png;base64,AAEC\r\n/w==",
		"data:image/png;base64,AAEC /w==",
		"data:image/png;base64,AAEC%2Fw==",
	} {
		t.Run(reference[:strings.Index(reference, ",")], func(t *testing.T) {
			encoded, err := json.Marshal(reference)
			if err != nil {
				t.Fatal(err)
			}
			// A valid reference precedes the invalid one to detect partial storage.
			body := `{"model":"MiniMax-H3","first_frame":"data:image/png;base64,AAEC/w==","images":[` + string(encoded) + `]}`
			s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
			r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			err = s.prepareH3InlineMedia(r)
			if err == nil || len(err.Error()) > 160 || strings.Contains(err.Error(), "DO_NOT_LEAK") || strings.Contains(err.Error(), reference) {
				t.Fatal("invalid inline media did not return a bounded, sanitized error")
			}
			assertH3InlineFailureUnchanged(t, s, r, body, 0, 0)
		})
	}
}

func TestPrepareH3InlineMediaRequiresConfiguredHTTPS(t *testing.T) {
	for _, publicURL := range []string{"", "http://media.example.test", "//media.example.test", "https:///missing-host", "https://user:DO_NOT_LEAK@media.example.test", "https://media.example.test/?token=DO_NOT_LEAK", "https://media.example.test/#DO_NOT_LEAK", "https://media.example.test/?", "https://bad%zz"} {
		t.Run(publicURL, func(t *testing.T) {
			body := `{"model":"MiniMax-H3","first_frame":"data:image/png;base64,AAEC/w=="}`
			s := &Server{Config: config.Config{PublicURL: publicURL, MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
			r := httptest.NewRequest(http.MethodPost, "https://untrusted-host.test/v1/videos", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("X-Forwarded-Proto", "https")
			err := s.prepareH3InlineMedia(r)
			if err == nil || strings.Contains(err.Error(), "DO_NOT_LEAK") || strings.Contains(err.Error(), "untrusted-host") {
				t.Fatal("invalid PublicURL did not fail safely without a Host fallback")
			}
			assertH3InlineFailureUnchanged(t, s, r, body, 0, 0)
		})
	}
}

func TestPrepareH3InlineMediaCapacityRollsBackOnlyNewAssets(t *testing.T) {
	s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
	s.media.maxBytes = 8
	existing, _, err := s.media.put([]byte("keep"), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	body := `{"model":"MiniMax-H3","images":["data:image/png;base64,AAEC","data:image/png;base64,AwQF"]}`
	r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if err := s.prepareH3InlineMedia(r); !errors.Is(err, errMediaStoreFull) {
		t.Fatalf("capacity error = %v", err)
	}
	assertH3InlineFailureUnchanged(t, s, r, body, 1, 4)
	if blob, ok := s.media.get(existing); !ok || string(blob.data) != "keep" {
		t.Fatal("rollback removed another request's asset")
	}
}

func assertH3InlineFailureUnchanged(t *testing.T, s *Server, r *http.Request, body string, count int, storedBytes int64) {
	t.Helper()
	got, err := io.ReadAll(r.Body)
	if err != nil || string(got) != body || r.ContentLength != int64(len(body)) {
		t.Fatal("failed normalization changed the client body or length")
	}
	if len(s.media.items) != count || s.media.bytes != storedBytes {
		t.Fatal("failed normalization leaked temporary assets or byte capacity")
	}
}

func TestPrepareH3InlineMediaMIMEAllowlist(t *testing.T) {
	for _, tc := range []struct{ field, mime string }{
		{"first_frame", "image/jpeg"}, {"first_frame", "image/jpg"}, {"first_frame", "image/png"},
		{"first_frame", "image/webp"}, {"first_frame", "image/heic"}, {"first_frame", "image/heif"},
		{"reference_video", "video/mp4"}, {"reference_video", "video/quicktime"},
		{"reference_audio", "audio/wav"}, {"reference_audio", "audio/x-wav"},
		{"reference_audio", "audio/mpeg"}, {"reference_audio", "audio/mp3"},
		{"first_frame", "IMAGE/PNG"},
	} {
		t.Run(tc.mime, func(t *testing.T) {
			body := `{"model":"MiniMax-H3","` + tc.field + `":"DATA:` + tc.mime + `;BASE64,AAEC/w=="}`
			assertH3InlineRewrite(t, "/v1/videos", body, map[string]string{tc.field: tc.mime})
		})
	}
}

func TestPrepareH3InlineMediaSizeLimits(t *testing.T) {
	for _, tc := range []struct {
		field, mime string
		limit       int
	}{
		{"first_frame", "image/png", 30 << 20},
		{"reference_video", "video/mp4", 50 << 20},
		{"reference_audio", "audio/wav", 15 << 20},
	} {
		for _, extra := range []int{0, 1} {
			t.Run(tc.mime+"/extra="+strconv.Itoa(extra), func(t *testing.T) {
				size := tc.limit + extra
				encoded := strings.Repeat("AAAA", size/3)
				switch size % 3 {
				case 1:
					encoded += "AA=="
				case 2:
					encoded += "AAA="
				}
				body := `{"model":"MiniMax-H3","` + tc.field + `":"data:` + tc.mime + `;base64,` + encoded + `"}`
				s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 96 << 20}, media: newMediaStore(0)}
				r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
				r.Header.Set("Content-Type", "application/json")
				err := s.prepareH3InlineMedia(r)
				if extra != 0 {
					if err == nil || len(s.media.items) != 0 || s.media.bytes != 0 {
						t.Fatal("over-limit media was accepted or leaked storage")
					}
					return
				}
				if err != nil {
					t.Fatal(err)
				}
				var result map[string]string
				if err := json.NewDecoder(r.Body).Decode(&result); err != nil {
					t.Fatal(err)
				}
				token := strings.TrimPrefix(result[tc.field], "https://media.example.test/v1/media/")
				blob, ok := s.media.get(token)
				if !ok || len(blob.data) != tc.limit || blob.contentType != tc.mime {
					t.Fatal("media at its exact kind limit was not preserved")
				}
			})
		}
	}
}

func TestPrepareH3InlineMediaRequestAndNormalizedBodyLimits(t *testing.T) {
	body := `{"model":"MiniMax-H3","first_frame":"data:image/png;base64,AAEC/w=="}`
	for _, limit := range []int{len(body) - 1, len(body)} {
		t.Run(strconv.Itoa(limit), func(t *testing.T) {
			s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: int64(limit)}, media: newMediaStore(1 << 20)}
			r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			if err := s.prepareH3InlineMedia(r); err == nil {
				t.Fatal("oversized original or normalized request was accepted")
			}
			assertH3InlineFailureUnchanged(t, s, r, body, 0, 0)
		})
	}
}

func TestPrepareH3InlineMediaRejectsInvalidJSON(t *testing.T) {
	for _, body := range []string{"null", "[]", `"text"`, `{`, `{"model":"MiniMax-H3"} {}`} {
		t.Run(body, func(t *testing.T) {
			s := &Server{Config: config.Config{MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
			r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			if err := s.prepareH3InlineMedia(r); err == nil {
				t.Fatal("invalid JSON body was accepted")
			}
			assertH3InlineFailureUnchanged(t, s, r, body, 0, 0)
		})
	}
}

func TestPrepareH3InlineMediaCancellationDuringStorageRollsBack(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20)}
	s.media.clock = func() time.Time {
		cancel()
		return time.Now()
	}
	body := `{"model":"MiniMax-H3","first_frame":"data:image/png;base64,AAEC/w=="}`
	r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body)).WithContext(ctx)
	r.Header.Set("Content-Type", "application/json")
	if err := s.prepareH3InlineMedia(r); err == nil {
		t.Fatal("cancellation during storage committed an asset")
	}
	assertH3InlineFailureUnchanged(t, s, r, body, 0, 0)
}

func TestPrepareH3InlineMediaDoesNotFetchURLs(t *testing.T) {
	var fetches atomic.Int32
	remote := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fetches.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer remote.Close()
	s := &Server{Config: config.Config{PublicURL: "https://media.example.test", MaxBodyBytes: 1 << 20}, media: newMediaStore(1 << 20), Transport: remote.Client().Transport}
	body := `{"model":"MiniMax-H3","images":["` + remote.URL + `/frame.png","data:image/png;base64,AAEC/w=="]}`
	r := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if err := s.prepareH3InlineMedia(r); err != nil {
		t.Fatal(err)
	}
	if fetches.Load() != 0 {
		t.Fatal("normalization fetched a URL")
	}
}
