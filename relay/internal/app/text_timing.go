package app

import (
	"crypto/sha256"
	"encoding/hex"
	"log/slog"
	"net/http"
	"net/http/httptrace"
	"sync/atomic"
	"time"
)

// Transport milestones are offsets from the start of proxying to Sub2API.
// A first response byte can be a header, never use it as a first-text metric.
func (s *Server) proxyText(w http.ResponseWriter, r *http.Request, key, requestID string, prepare, rate time.Duration) {
	start := time.Now()
	var ready, sent, first atomic.Int64
	// A reused connection can be ready within the same clock tick.
	ready.Store(-1)
	sent.Store(-1)
	first.Store(-1)
	var reused atomic.Bool
	trace := &httptrace.ClientTrace{
		GotConn: func(info httptrace.GotConnInfo) {
			reused.Store(info.Reused)
			ready.Store(time.Since(start).Milliseconds())
		},
		WroteRequest: func(info httptrace.WroteRequestInfo) {
			if info.Err == nil {
				sent.Store(time.Since(start).Milliseconds())
			}
		},
		GotFirstResponseByte: func() { first.CompareAndSwap(-1, time.Since(start).Milliseconds()) },
	}
	ctx := httptrace.WithClientTrace(r.Context(), trace)
	defer func() {
		if s.Logger == nil {
			return
		}
		elapsed := time.Since(start)
		// Client-supplied request IDs can contain private values. Use the same
		// truncated SHA-256 for correlation, never the ID or request/response data.
		digest := sha256.Sum256([]byte(requestID))
		initial := first.Load()
		level := slog.LevelDebug
		if initial < 0 || (prepare+rate).Milliseconds()+initial >= 5000 || elapsed >= 30*time.Second || ctx.Err() != nil || digest[0] < 13 {
			level = slog.LevelInfo
		}
		if !s.Logger.Enabled(ctx, level) {
			return
		}
		s.Logger.Log(ctx, level, "relay_text_timing", "trace_hash", hex.EncodeToString(digest[:12]),
			"prepare_ms", prepare.Milliseconds(), "rate_ms", rate.Milliseconds(),
			"connection_ready_ms", ready.Load(), "connection_reused", reused.Load(),
			"request_sent_ms", sent.Load(), "first_byte_ms", initial,
			"proxy_ms", elapsed.Milliseconds(), "cancelled", ctx.Err() != nil)
	}()
	s.proxy(w, r.WithContext(ctx), s.Config.Sub2APIURL, key, requestID, nil)
}
