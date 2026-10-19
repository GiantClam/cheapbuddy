package app

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/cheapbuddy/relay/internal/config"
)

const grokVariationWantPrompt = "Create a variation of the input image while preserving its subject and overall style."

type grokVariationPart struct {
	header textproto.MIMEHeader
	data   []byte
}

func TestPrepareGrokVariationJSONPreservesScalarsAndIdentity(t *testing.T) {
	for _, tc := range []struct {
		name, promptField, wantPrompt string
	}{
		{name: "missing", wantPrompt: grokVariationWantPrompt},
		{name: "empty", promptField: `,"prompt":""`, wantPrompt: grokVariationWantPrompt},
		{name: "explicit", promptField: `,"prompt":"  Keep the subject; change its pose.  "`, wantPrompt: "  Keep the subject; change its pose.  "},
		{name: "whitespace", promptField: `,"prompt":" \t\r\n "`, wantPrompt: grokVariationWantPrompt},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := `{"model":"grok-imagine-image-2.0","image":["data:image/png;base64,AAEC/w==","https://example.test/input.webp"],"n":1,"size":"1024x1024","response_format":"b64_json","metadata":{"id":9007199254740993,"prompt":false},"scale":1e-7,"enabled":false` + tc.promptField + `}`
			r := httptest.NewRequest(http.MethodPost, "/v1/images/variations?client=original", strings.NewReader(body))
			r.URL.RawPath = "/v1/images/%76ariations"
			r.Header.Set("Content-Type", "application/json; charset=utf-8")
			r.Header.Set("Content-Length", strconv.Itoa(len(body)))
			r.Header.Set("Idempotency-Key", "json-client-idempotency")
			r.Header.Set("X-Client-Metadata", "preserved")
			r.TransferEncoding = []string{"chunked"}
			r.Header.Set("Transfer-Encoding", "chunked")
			r.GetBody = func() (io.ReadCloser, error) { return io.NopCloser(strings.NewReader(body)), nil }
			r = r.WithContext(context.WithValue(r.Context(), requestHashKey{}, hashRequestBody([]byte(body))))
			r = r.WithContext(context.WithValue(r.Context(), h3SecondsKey{}, 8))
			ctx := r.Context()
			s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
			if err := s.prepareGrokVariation(r); err != nil {
				t.Fatal(err)
			}
			defer r.Body.Close()
			got, err := io.ReadAll(r.Body)
			if err != nil {
				t.Fatal(err)
			}
			var actual, original map[string]json.RawMessage
			if err := json.Unmarshal(got, &actual); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal([]byte(body), &original); err != nil {
				t.Fatal(err)
			}
			var prompt string
			if err := json.Unmarshal(actual["prompt"], &prompt); err != nil || prompt != tc.wantPrompt {
				t.Fatalf("prompt = %q, error = %v", prompt, err)
			}
			delete(actual, "prompt")
			delete(original, "prompt")
			if !reflect.DeepEqual(actual, original) {
				t.Fatal("JSON media, numbers, nested prompt, or other scalars changed")
			}
			if r.URL.Path != "/v1/images/edits" || r.URL.RawPath != "" || r.URL.RawQuery != "client=original" || r.RequestURI != "/v1/images/variations?client=original" {
				t.Fatal("internal edit path or original request target was lost")
			}
			if r.Context() != ctx || requestHashFromContext(ctx) != hashRequestBody([]byte(body)) || h3SecondsFromContext(ctx) != 8 || mediaIdempotencyKey(r.Header) != "json-client-idempotency" {
				t.Fatal("original context, hash, duration, or idempotency changed")
			}
			if r.GetBody != nil || r.ContentLength != int64(len(got)) || r.Header.Get("Content-Length") != strconv.Itoa(len(got)) || len(r.TransferEncoding) != 0 || r.Header.Get("Transfer-Encoding") != "" {
				t.Fatal("rewritten body is replayable or has stale framing")
			}
			if r.Header.Get("Content-Type") != "application/json; charset=utf-8" || r.Header.Get("X-Client-Metadata") != "preserved" {
				t.Fatal("unrelated headers changed")
			}
		})
	}
}

func grokVariationField(name, value string) grokVariationPart {
	return grokVariationPart{header: textproto.MIMEHeader{"Content-Disposition": {`form-data; name="` + name + `"`}}, data: []byte(value)}
}

func grokVariationMultipart(t *testing.T, parts []grokVariationPart) ([]byte, string) {
	t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	if err := w.SetBoundary("grok-variation-test-boundary"); err != nil {
		t.Fatal(err)
	}
	for _, part := range parts {
		p, err := w.CreatePart(part.header)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := p.Write(part.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return body.Bytes(), `multipart/form-data; boundary="grok-variation-test-boundary"`
}

func grokVariationReadParts(r *http.Request) ([]grokVariationPart, error) {
	_, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil {
		return nil, err
	}
	reader := multipart.NewReader(r.Body, params["boundary"])
	var parts []grokVariationPart
	for {
		part, err := reader.NextRawPart()
		if err == io.EOF {
			return parts, nil
		}
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(part)
		if err != nil {
			return nil, err
		}
		parts = append(parts, grokVariationPart{header: part.Header, data: data})
	}
}

func TestPrepareGrokVariationForwardsNativeEdit(t *testing.T) {
	image := append(bytes.Repeat([]byte{0x89, 'P', 'N', 'G', 0, 0xff, '\r', '\n'}, 8771), 0)
	parts := []grokVariationPart{
		grokVariationField("model", "grok-imagine-image-2.0"),
		grokVariationField("n", "1"),
		grokVariationField("size", "1024x1024"),
		grokVariationField("response_format", "b64_json"),
		{header: textproto.MIMEHeader{
			"Content-Disposition": {`form-data; name="image[]"; filename="subject.png"`},
			"Content-Type":        {"image/png"}, "X-Image-Role": {"subject", "reference"},
		}, data: image},
		{header: textproto.MIMEHeader{
			"Content-Disposition": {`form-data; name="image[]"; filename="style.webp"`},
			"Content-Type":        {"image/webp"}, "Content-Transfer-Encoding": {"quoted-printable"},
		}, data: []byte("RIFF=00=FF\r\n=89")},
		grokVariationField("user", "unchanged-user"),
	}
	body, contentType := grokVariationMultipart(t, parts)
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, err := grokVariationReadParts(r)
		if err != nil || r.URL.Path != "/v1/images/edits" || len(got) != len(parts)+1 {
			http.Error(w, "prompt required; native edits path required", http.StatusBadRequest)
			return
		}
		if !reflect.DeepEqual(got[:len(parts)], parts) || !reflect.DeepEqual(got[len(parts)], grokVariationField("prompt", grokVariationWantPrompt)) {
			t.Error("native supplier received changed file bytes, MIME headers, scalars, or prompt")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if r.Header.Get("X-Client-Metadata") != "preserved" || r.URL.RawQuery != "client=original" {
			t.Error("native supplier lost request metadata")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"b64_json":"AAEC/w=="}]}`)
	}))
	defer native.Close()
	s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}, Transport: http.DefaultTransport}
	request := func() *http.Request {
		r := httptest.NewRequest(http.MethodPost, "/v1/images/variations?client=original", bytes.NewReader(body))
		r.Header.Set("Content-Type", contentType)
		r.Header.Set("Content-Length", strconv.Itoa(len(body)))
		r.Header.Set("Idempotency-Key", "grok-client-idempotency")
		r.Header.Set("X-Client-Metadata", "preserved")
		r.GetBody = func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(body)), nil }
		return r
	}
	baseline := httptest.NewRecorder()
	s.proxy(baseline, request(), native.URL, "test-token", "native-repro", nil)
	if baseline.Code != http.StatusBadRequest {
		t.Fatalf("unadapted variation status = %d, want native rejection", baseline.Code)
	}
	r := request()
	prepared, err := s.readRouteBody(r, r.URL.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.body.Close()
	r.Body = prepared.body
	r = r.WithContext(context.WithValue(r.Context(), requestHashKey{}, prepared.hash))
	r = r.WithContext(context.WithValue(r.Context(), h3SecondsKey{}, 8))
	ctx := r.Context()
	if err := s.prepareGrokVariation(r); err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	if r.GetBody != nil {
		t.Fatal("rewritten variation permits an automatic native-job retry")
	}
	if r.Context() != ctx || prepared.hash == "" || requestHashFromContext(ctx) != prepared.hash || h3SecondsFromContext(ctx) != 8 || mediaIdempotencyKey(r.Header) != "grok-client-idempotency" {
		t.Fatal("original context, payload hash, duration, or idempotency changed")
	}
	result := httptest.NewRecorder()
	s.proxy(result, r, native.URL, "test-token", "native-adapted", nil)
	if result.Code != http.StatusOK || result.Body.String() != `{"data":[{"b64_json":"AAEC/w=="}]}` {
		t.Fatalf("adapted variation status = %d body = %s, want native success", result.Code, result.Body.String())
	}
}

func TestPrepareGrokVariationRejectsAmbiguousJSONPrompt(t *testing.T) {
	for _, fields := range []string{
		`"prompt":"first","prompt":"second"`,
		`"prompt":"first","pro\u006dpt":"second"`,
		`"prompt":"","prompt":""`,
		`"prompt":null`, `"prompt":false`, `"prompt":42`,
		`"prompt":[]`, `"prompt":{}`, `"prompt":["string"]`,
	} {
		t.Run(fields, func(t *testing.T) {
			body := `{"model":"grok-imagine-image-2.0",` + fields + `}`
			r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
			s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
			if err := s.prepareGrokVariation(r); err == nil {
				t.Fatal("ambiguous or nonstring prompt was accepted")
			}
			defer r.Body.Close()
			if r.URL.Path != "/v1/images/variations" {
				t.Fatal("invalid request was prepared for native submission")
			}
			got, _ := io.ReadAll(r.Body)
			if string(got) != body {
				t.Fatal("rejected JSON lost original body")
			}
		})
	}
}

func TestPrepareGrokVariationMultipartPrompts(t *testing.T) {
	for _, prompt := range []string{"", "  Keep the subject; change its pose.  ", " \t\r\n "} {
		t.Run(prompt, func(t *testing.T) {
			parts := []grokVariationPart{
				grokVariationField("model", "grok-imagine-image-2.0"),
				grokVariationField("prompt", prompt),
				{header: textproto.MIMEHeader{"Content-Disposition": {`form-data; name="image"; filename="input.png"`}, "Content-Type": {"image/png"}}, data: []byte{0, 1, 255}},
				grokVariationField("n", "1"),
			}
			parts[1].header.Set("Content-Type", "text/plain; charset=utf-8")
			parts[1].header.Set("X-Prompt-Metadata", "preserved")
			body, contentType := grokVariationMultipart(t, parts)
			r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", bytes.NewReader(body))
			r.Header.Set("Content-Type", contentType)
			s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
			if err := s.prepareGrokVariation(r); err != nil {
				t.Fatal(err)
			}
			defer r.Body.Close()
			got, err := grokVariationReadParts(r)
			if err != nil {
				t.Fatal(err)
			}
			if strings.TrimSpace(prompt) == "" {
				parts[1].data = []byte(grokVariationWantPrompt)
			}
			if !reflect.DeepEqual(got, parts) || r.Header.Get("Content-Type") != contentType || r.GetBody != nil {
				t.Fatal("explicit prompt, headers, other parts, or retry safety changed")
			}
		})
	}
}

func TestPrepareGrokVariationRejectsMultipartFileOrDuplicatePrompt(t *testing.T) {
	for _, prompts := range [][]grokVariationPart{
		{grokVariationField("prompt", "first"), grokVariationField("prompt", "second")},
		{{header: textproto.MIMEHeader{"Content-Disposition": {`form-data; name="prompt"; filename="prompt.txt"`}}, data: []byte("file prompt")}},
		{{header: textproto.MIMEHeader{"Content-Disposition": {`form-data; name="prompt"; filename=""`}}, data: []byte("file prompt")}},
	} {
		parts := append([]grokVariationPart{grokVariationField("model", "grok-imagine-image-2.0")}, prompts...)
		body, contentType := grokVariationMultipart(t, parts)
		r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", bytes.NewReader(body))
		r.Header.Set("Content-Type", contentType)
		s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
		if err := s.prepareGrokVariation(r); err == nil {
			t.Error("file or duplicate multipart prompt was accepted")
		}
		if r.URL.Path != "/v1/images/variations" {
			t.Error("invalid multipart request was prepared for submission")
		}
		_ = r.Body.Close()
	}
}

type grokVariationTrackedBody struct {
	io.Reader
	closed int
	read   int
}

func (b *grokVariationTrackedBody) Read(p []byte) (int, error) {
	n, err := b.Reader.Read(p)
	b.read += n
	return n, err
}

func (b *grokVariationTrackedBody) Close() error { b.closed++; return nil }

func TestPrepareGrokVariationNoopOtherRoutesAndModels(t *testing.T) {
	for _, tc := range []struct{ method, path, model, encoding string }{
		{http.MethodPost, "/v1/images/edits", "grok-imagine-image-2.0", "json"},
		{http.MethodPost, "/v1/images/generations", "grok-imagine-image-2.0", "multipart"},
		{http.MethodGet, "/v1/images/variations", "grok-imagine-image-2.0", "json"},
		{http.MethodPost, "/v1/images/variations", "gpt-image-2.5", "json"},
		{http.MethodPost, "/v1/images/variations", "dall-e-2", "multipart"},
	} {
		t.Run(tc.method+tc.path+tc.model, func(t *testing.T) {
			body := []byte(`{"model":"` + tc.model + `","image":"unchanged","prompt":null}`)
			contentType := "application/json"
			if tc.encoding == "multipart" {
				body, contentType = grokVariationMultipart(t, []grokVariationPart{grokVariationField("model", tc.model), grokVariationField("n", "1")})
			}
			r := httptest.NewRequest(tc.method, tc.path, nil)
			original := &grokVariationTrackedBody{Reader: bytes.NewReader(body)}
			r.Body = original
			r.ContentLength = int64(len(body))
			r.Header.Set("Content-Type", contentType)
			headers := r.Header.Clone()
			s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
			if err := s.prepareGrokVariation(r); err != nil {
				t.Fatal(err)
			}
			defer r.Body.Close()
			if tc.method != http.MethodPost || tc.path != "/v1/images/variations" {
				if original.read != 0 || original.closed != 0 || r.Body != original {
					t.Fatal("unrelated route or method body was inspected")
				}
			}
			got, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(got, body) || !reflect.DeepEqual(r.Header, headers) || r.URL.Path != tc.path || r.ContentLength != int64(len(body)) {
				t.Fatal("another model or route request changed")
			}
		})
	}
}

func TestPrepareGrokVariationMultipartCleanup(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("TMP", tempDir)
	t.Setenv("TEMP", tempDir)
	t.Setenv("TMPDIR", tempDir)
	for _, invalid := range []bool{false, true} {
		parts := []grokVariationPart{grokVariationField("model", "grok-imagine-image-2.0")}
		if invalid {
			parts = append(parts, grokVariationField("prompt", "first"), grokVariationField("prompt", "second"))
		}
		body, contentType := grokVariationMultipart(t, parts)
		original := &grokVariationTrackedBody{Reader: bytes.NewReader(body)}
		r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", nil)
		r.Body = original
		r.Header.Set("Content-Type", contentType)
		s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
		err := s.prepareGrokVariation(r)
		if (err != nil) != invalid {
			t.Fatalf("invalid = %v, error = %v", invalid, err)
		}
		if err := r.Body.Close(); err != nil {
			t.Fatal(err)
		}
		if err := r.Body.Close(); err != nil {
			t.Fatal("temporary body close must be idempotent:", err)
		}
		files, err := os.ReadDir(tempDir)
		if err != nil || len(files) != 0 || original.closed != 1 {
			t.Fatalf("cleanup left %d files; original closed %d times; error = %v", len(files), original.closed, err)
		}
	}
}

func TestPrepareGrokVariationBodyLimits(t *testing.T) {
	jsonBody := []byte(`{"model":"grok-imagine-image-2.0","image":"unchanged","prompt":"explicit"}`)
	multipartBody, multipartType := grokVariationMultipart(t, []grokVariationPart{
		grokVariationField("model", "grok-imagine-image-2.0"), grokVariationField("prompt", "explicit"),
	})
	missingJSON := []byte(`{"model":"grok-imagine-image-2.0","image":"unchanged"}`)
	missingMultipart, missingType := grokVariationMultipart(t, []grokVariationPart{grokVariationField("model", "grok-imagine-image-2.0")})
	for _, tc := range []struct {
		name, contentType string
		body              []byte
		limit             int64
		wantError         bool
	}{
		{"json exact limit", "application/json", jsonBody, int64(len(jsonBody)), false},
		{"multipart exact limit", multipartType, multipartBody, int64(len(multipartBody)), false},
		{"json oversized input", "application/json", jsonBody, int64(len(jsonBody) - 1), true},
		{"multipart oversized input", multipartType, multipartBody, int64(len(multipartBody) - 1), true},
		{"json oversized rewrite", "application/json", missingJSON, int64(len(missingJSON)), true},
		{"multipart oversized rewrite", missingType, missingMultipart, int64(len(missingMultipart)), true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, unknownLength := range []bool{false, true} {
				r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", nil)
				original := &grokVariationTrackedBody{Reader: bytes.NewReader(tc.body)}
				r.Body = original
				r.ContentLength = int64(len(tc.body))
				if unknownLength {
					r.ContentLength = -1
				}
				r.Header.Set("Content-Type", tc.contentType)
				s := &Server{Config: config.Config{MaxBodyBytes: tc.limit}}
				err := s.prepareGrokVariation(r)
				if (err != nil) != tc.wantError {
					t.Fatalf("unknown length = %v, error = %v", unknownLength, err)
				}
				if original.read > int(tc.limit+1) {
					t.Fatal("body read exceeded configured limit plus one byte")
				}
				if err != nil && r.URL.Path != "/v1/images/variations" {
					t.Fatal("oversized request was prepared for native submission")
				}
				if err == nil && (r.ContentLength > tc.limit || r.GetBody != nil) {
					t.Fatal("accepted request exceeds body limit or is replayable")
				}
				_ = r.Body.Close()
			}
		})
	}
}

type grokVariationZeroReader struct{}

func (grokVariationZeroReader) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}

func TestPrepareGrokVariationDefault64MBLimit(t *testing.T) {
	tempDir := t.TempDir()
	t.Setenv("TMP", tempDir)
	t.Setenv("TEMP", tempDir)
	t.Setenv("TMPDIR", tempDir)
	r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", nil)
	original := &grokVariationTrackedBody{Reader: grokVariationZeroReader{}}
	r.Body = original
	r.ContentLength = -1
	r.Header.Set("Content-Type", "multipart/form-data; boundary=stream")
	s := &Server{}
	if err := s.prepareGrokVariation(r); err == nil {
		t.Fatal("unbounded body passed the default size limit")
	}
	_ = r.Body.Close()
	files, err := os.ReadDir(tempDir)
	if err != nil || len(files) != 0 || original.read != 64<<20+1 || original.closed != 1 {
		t.Fatalf("default bounded read = %d, files = %d, close count = %d, error = %v", original.read, len(files), original.closed, err)
	}
}

func TestPrepareGrokVariationRejectsMalformedBodies(t *testing.T) {
	for _, tc := range []struct{ body, contentType string }{
		{`{"model":"grok-imagine-image-2.0"} {}`, "application/json"},
		{`{"model":"grok-imagine-image-2.0","prompt":`, "application/json"},
		{`[]`, "application/json"},
		{`null`, "application/json"},
		{"", "application/json"},
		{"--bad\r\n", "multipart/form-data; boundary=bad"},
		{"", "multipart/form-data"},
		{"opaque body", "application/octet-stream"},
	} {
		r := httptest.NewRequest(http.MethodPost, "/v1/images/variations", strings.NewReader(tc.body))
		r.Header.Set("Content-Type", tc.contentType)
		s := &Server{Config: config.Config{MaxBodyBytes: 64 << 20}}
		if err := s.prepareGrokVariation(r); err == nil {
			t.Errorf("accepted malformed %s body %q", tc.contentType, tc.body)
		}
		_ = r.Body.Close()
	}
}
