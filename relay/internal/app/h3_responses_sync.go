package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Called only after the public idempotency lookup. The context's original body
// hash remains the identity of the public request, including inline media.
func prepareH3ResponsesSync(r *http.Request, model string) (bool, error) {
	contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if model != "MiniMax-H3" || r.Method != http.MethodPost || r.URL.Path != "/v1/responses" || contentType != "application/json" {
		return false, nil
	}
	original := r.Body
	body, err := io.ReadAll(original)
	if err != nil {
		return false, err
	}
	r.Body = &replayReadCloser{reader: bytes.NewReader(body), closeFn: original.Close}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(body, &payload); err != nil {
		return false, err
	}
	if payload == nil {
		return false, fmt.Errorf("H3 request body must be a JSON object")
	}
	for _, flag := range []string{"stream", "background"} {
		var enabled bool
		if json.Unmarshal(payload[flag], &enabled) == nil && enabled {
			return false, nil
		}
	}
	payload["background"] = json.RawMessage("true")
	body, err = json.Marshal(payload)
	if err != nil {
		return false, err
	}
	r.Body = &replayReadCloser{reader: bytes.NewReader(body), closeFn: original.Close}
	r.ContentLength = int64(len(body))
	// Do not retain a replay of the pre-background body or allow transport to
	// automatically retry an accepted provider submission on a lost connection.
	r.GetBody = nil
	r.Header.Del("Content-Length")
	r.Header.Del("Transfer-Encoding")
	r.TransferEncoding = nil
	return true, nil
}

const h3ResponsesMaxWait = 45 * time.Second

type h3ResponsesClientContextKey struct{}

func (s *Server) h3ResponsesWait() time.Duration {
	if s.h3ResponsesSyncWait > 0 && s.h3ResponsesSyncWait < h3ResponsesMaxWait {
		return s.h3ResponsesSyncWait
	}
	return h3ResponsesMaxWait
}

// Submission callbacks have already persisted the original request and task
// identities. Retrieval is observation only: its headers must never replace the
// native submit request ID used for billing or release an accepted task's hold.
func (s *Server) observeH3ResponsesSync(ctx context.Context, response *http.Response, token, requestID string) {
	if response.StatusCode < 200 || response.StatusCode >= 300 || !strings.Contains(strings.ToLower(response.Header.Get("Content-Type")), "json") {
		return
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, (1<<20)+1))
	response.Body = &replayReadCloser{reader: io.MultiReader(bytes.NewReader(body), response.Body), closeFn: response.Body.Close}
	id, status := h3ResponseIdentity(body)
	if err != nil || id == "" {
		return
	}
	if h3ResponsePending(status) {
		body = s.pollH3Response(ctx, id, token, requestID, body)
	}
	_ = response.Body.Close()
	response.Body = io.NopCloser(bytes.NewReader(body))
	response.StatusCode = http.StatusOK
	response.Status = "200 OK"
	response.ContentLength = int64(len(body))
	response.TransferEncoding = nil
	response.Header.Set("Content-Length", fmt.Sprint(len(body)))
}

func (s *Server) pollH3Response(ctx context.Context, id, token, requestID string, last []byte) []byte {
	ctx, cancel := context.WithTimeout(ctx, s.h3ResponsesWait())
	defer cancel()
	if clientCtx, ok := ctx.Value(h3ResponsesClientContextKey{}).(context.Context); ok {
		stop := context.AfterFunc(clientCtx, cancel)
		defer stop()
	}
	interval := s.h3ResponsesSyncPoll
	if interval <= 0 {
		interval = time.Second
	}
	client := &http.Client{
		Transport:     s.Transport,
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	for ctx.Err() == nil {
		poll, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(s.Config.NewAPIURL, "/")+"/v1/responses/"+url.PathEscape(id), nil)
		if err != nil {
			return last
		}
		poll.Header.Set("Authorization", "Bearer "+token)
		poll.Header.Set("X-Request-ID", requestID)
		poll.Header.Set("Accept", "application/json")
		response, err := client.Do(poll)
		if err != nil {
			return last
		}
		body, readErr := io.ReadAll(io.LimitReader(response.Body, (1<<20)+1))
		_ = response.Body.Close()
		gotID, status := h3ResponseIdentity(body)
		if readErr != nil || response.StatusCode != http.StatusOK || gotID != id {
			return last
		}
		last = body
		if !h3ResponsePending(status) {
			return last
		}
		timer := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return last
		case <-timer.C:
		}
	}
	return last
}

func h3ResponseIdentity(body []byte) (string, string) {
	if len(body) > 1<<20 {
		return "", ""
	}
	var payload struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	if json.Unmarshal(body, &payload) != nil || !strings.HasPrefix(payload.ID, "resp_") || len(payload.ID) <= len("resp_") {
		return "", ""
	}
	switch payload.Status {
	case "queued", "in_progress", "completed", "failed", "cancelled", "incomplete":
		return payload.ID, payload.Status
	default:
		return "", ""
	}
}

func h3ResponsePending(status string) bool { return status == "queued" || status == "in_progress" }
