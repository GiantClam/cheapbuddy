package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"log/slog"
	"math/rand"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/cheapbuddy/relay/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestMediaResponsePreservesImageJSONAndClosesUpstream(t *testing.T) {
	// A closed pool exercises the callback's existing best-effort persistence
	// path without a database. Even an accidental connection cannot use the network.
	poolConfig, err := pgxpool.ParseConfig("postgres://unused@127.0.0.1:1/unused?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	poolConfig.ConnConfig.DialFunc = func(context.Context, string, string) (net.Conn, error) {
		return nil, errors.New("database connections are disabled in this test")
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), poolConfig)
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()

	for _, tc := range []struct {
		name        string
		width       int
		height      int
		knownLength bool
	}{
		{"large_known_length", 640, 480, true},
		{"large_unknown_length", 640, 480, false},
		{"small_known_length", 1, 1, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pixels := image.NewNRGBA(image.Rect(0, 0, tc.width, tc.height))
			if _, err := rand.New(rand.NewSource(1)).Read(pixels.Pix); err != nil {
				t.Fatal(err)
			}
			var encoded bytes.Buffer
			if err := png.Encode(&encoded, pixels); err != nil {
				t.Fatal(err)
			}
			payload, err := json.Marshal(map[string]any{
				"created": 1,
				"data":    []any{map[string]string{"b64_json": base64.StdEncoding.EncodeToString(encoded.Bytes())}},
			})
			if err != nil {
				t.Fatal(err)
			}
			if tc.width > 1 && len(payload) <= 1<<20 {
				t.Fatalf("large image fixture is only %d bytes", len(payload))
			}
			source := &mediaResponseTrackedBody{Reader: bytes.NewReader(payload)}
			server := &Server{
				Store:  &store.Store{Pool: pool},
				Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
				Transport: mediaResponseTransport(func(r *http.Request) (*http.Response, error) {
					header := http.Header{"Content-Type": {"application/json"}, "X-Oneapi-Request-Id": {"native-image-request"}}
					length := int64(-1)
					if tc.knownLength {
						length = int64(len(payload))
						header.Set("Content-Length", strconv.Itoa(len(payload)))
					}
					return &http.Response{StatusCode: http.StatusOK, Header: header, Body: source, ContentLength: length, Request: r}, nil
				}),
			}
			downstream := &mediaResponseRecorder{ResponseRecorder: httptest.NewRecorder(), source: source}
			request := httptest.NewRequest(http.MethodPost, "http://relay.test/v1/images/generations", nil)
			server.proxy(downstream, request, "http://upstream.test", "unused", "relay-image-request", &mediaCallbacks{
				server: server, requestID: "relay-image-request", model: "gpt-image-2",
			})

			if source.closeCalls != 1 {
				t.Errorf("upstream body closed %d times, want once", source.closeCalls)
			}
			if tc.width > 1 && downstream.readAtHeader > 1<<20+1 {
				t.Errorf("buffered %d bytes before downstream headers, want at most 1 MiB + 1", downstream.readAtHeader)
			}
			if downstream.Code != http.StatusOK {
				t.Fatalf("downstream status = %d", downstream.Code)
			}
			if tc.knownLength && downstream.Header().Get("Content-Length") != strconv.Itoa(len(payload)) {
				t.Errorf("downstream Content-Length = %q, want %d", downstream.Header().Get("Content-Length"), len(payload))
			}
			if !bytes.Equal(downstream.Body.Bytes(), payload) {
				t.Errorf("downstream image JSON changed: got %d bytes, want %d", downstream.Body.Len(), len(payload))
			}
			var result struct {
				Data []struct {
					B64JSON string `json:"b64_json"`
				} `json:"data"`
			}
			if err := json.Unmarshal(downstream.Body.Bytes(), &result); err != nil {
				t.Fatalf("downstream image JSON is invalid: %v", err)
			}
			if len(result.Data) != 1 {
				t.Fatalf("downstream image count = %d, want 1", len(result.Data))
			}
			raw, err := base64.StdEncoding.DecodeString(result.Data[0].B64JSON)
			if err != nil {
				t.Fatal(err)
			}
			decoded, err := png.Decode(bytes.NewReader(raw))
			if err != nil {
				t.Fatalf("downstream PNG is invalid: %v", err)
			}
			if !bytes.Equal(raw, encoded.Bytes()) || decoded.Bounds() != pixels.Bounds() {
				t.Error("downstream PNG differs from the upstream image")
			}
		})
	}
}

type mediaResponseTransport func(*http.Request) (*http.Response, error)

func (f mediaResponseTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type mediaResponseTrackedBody struct {
	*bytes.Reader
	bytesRead  int
	closeCalls int
}

func (b *mediaResponseTrackedBody) Read(p []byte) (int, error) {
	n, err := b.Reader.Read(p)
	b.bytesRead += n
	return n, err
}

func (b *mediaResponseTrackedBody) Close() error {
	b.closeCalls++
	return nil
}

type mediaResponseRecorder struct {
	*httptest.ResponseRecorder
	source       *mediaResponseTrackedBody
	readAtHeader int
}

func (w *mediaResponseRecorder) WriteHeader(code int) {
	w.readAtHeader = w.source.bytesRead
	w.ResponseRecorder.WriteHeader(code)
}
