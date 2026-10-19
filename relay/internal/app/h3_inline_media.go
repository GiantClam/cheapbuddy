package app

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

type h3InlineAsset struct {
	data        []byte
	contentType string
	replace     func(string)
}

// prepareH3InlineMedia must run after the original request's idempotency lookup
// and before reserving funds. It leaves the original hash and duration context
// intact; only JSON media references are replaced with temporary capabilities.
func (s *Server) prepareH3InlineMedia(r *http.Request) error {
	if r.Method != http.MethodPost || r.Body == nil || (r.URL.Path != "/v1/videos" && r.URL.Path != "/v1/video/generations" && r.URL.Path != "/v1/responses") {
		return nil
	}
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		return nil
	}
	limit := s.Config.MaxBodyBytes
	if limit <= 0 {
		limit = 64 << 20
	}
	original := r.Body
	body, readErr := io.ReadAll(io.LimitReader(original, limit+1))
	// Even validation failures leave a readable request and retain its closer.
	r.Body = &replayReadCloser{reader: io.MultiReader(bytes.NewReader(body), original), closeFn: original.Close}
	if readErr != nil || int64(len(body)) > limit {
		return errors.New("H3 inline media request body is too large or unreadable")
	}
	var payload map[string]any
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	if decoder.Decode(&payload) != nil || payload == nil {
		return errors.New("H3 request body must be a JSON object")
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		return errors.New("H3 request body must be a single JSON object")
	}
	if payload["model"] != "MiniMax-H3" {
		return nil
	}
	assets, err := h3InlineAssets(payload, r.URL.Path)
	if err != nil || len(assets) == 0 {
		return err
	}
	base, err := url.Parse(s.Config.PublicURL)
	if err != nil || base.Scheme != "https" || base.Hostname() == "" || base.User != nil || base.Opaque != "" || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" {
		return errors.New("H3 inline media requires a configured HTTPS PublicURL")
	}
	if s.media == nil {
		return errors.New("H3 temporary media storage is unavailable")
	}
	tokens := make([]string, 0, len(assets))
	complete := false
	defer func() {
		if !complete {
			s.media.mu.Lock()
			defer s.media.mu.Unlock()
			for _, token := range tokens {
				if blob, ok := s.media.items[token]; ok {
					s.media.bytes -= int64(len(blob.data))
					delete(s.media.items, token)
				}
			}
		}
	}()
	for _, asset := range assets {
		if r.Context().Err() != nil {
			return errors.New("H3 inline media request was canceled")
		}
		token, _, err := s.media.put(asset.data, asset.contentType)
		if err != nil {
			if errors.Is(err, errMediaStoreFull) {
				return errMediaStoreFull
			}
			return errors.New("H3 temporary media URL could not be created")
		}
		tokens = append(tokens, token)
		asset.replace(strings.TrimRight(s.Config.PublicURL, "/") + "/v1/media/" + token)
	}
	rewritten, err := json.Marshal(payload)
	if err != nil || int64(len(rewritten)) > limit {
		return errors.New("H3 normalized media request exceeds the request limit")
	}
	if r.Context().Err() != nil {
		return errors.New("H3 inline media request was canceled")
	}
	r.Body = &replayReadCloser{reader: bytes.NewReader(rewritten), closeFn: original.Close}
	// Transport treats Idempotency-Key plus GetBody as permission to retry a
	// POST. NewAPI does not deduplicate that header, so never allow a replay.
	r.GetBody = nil
	r.ContentLength = int64(len(rewritten))
	if r.Header.Get("Content-Length") != "" {
		r.Header.Set("Content-Length", strconv.Itoa(len(rewritten)))
	}
	r.TransferEncoding = nil
	r.Header.Del("Transfer-Encoding")
	complete = true
	return nil
}

func h3InlineAssets(payload map[string]any, pathName string) ([]h3InlineAsset, error) {
	var assets []h3InlineAsset
	if pathName == "/v1/responses" {
		input, _ := payload["input"].([]any)
		for _, item := range input {
			node, ok := item.(map[string]any)
			if !ok {
				continue
			}
			content, exists := node["content"]
			if !exists {
				content = item
			}
			parts, ok := content.([]any)
			if !ok {
				parts = []any{content}
			}
			for _, part := range parts {
				if err := h3InlinePart(part, true, &assets); err != nil {
					return nil, err
				}
			}
		}
		return assets, nil
	}
	for _, field := range []struct{ name, kind string }{
		{"first_frame", "image_url"}, {"last_frame", "image_url"},
		{"input_reference", "image_url"}, {"reference_image", "image_url"}, {"image", "image_url"},
		{"reference_video", "video_url"}, {"reference_audio", "audio_url"},
	} {
		if err := h3InlineField(payload, field.name, field.kind, &assets); err != nil {
			return nil, err
		}
	}
	images, _ := payload["images"].([]any)
	for index, value := range images {
		if err := h3InlineReference(value, "image_url", func(reference string) { images[index] = reference }, &assets); err != nil {
			return nil, err
		}
	}
	content, _ := payload["content"].([]any)
	for _, part := range content {
		if err := h3InlinePart(part, false, &assets); err != nil {
			return nil, err
		}
	}
	return assets, nil
}

func h3InlinePart(value any, responses bool, assets *[]h3InlineAsset) error {
	part, ok := value.(map[string]any)
	if !ok {
		return nil
	}
	kind, _ := part["type"].(string)
	if responses {
		switch kind {
		case "input_image":
			kind = "image_url"
		case "input_video":
			kind = "video_url"
		case "input_audio":
			kind = "audio_url"
		}
	}
	switch kind {
	case "image_url", "video_url", "audio_url":
		if !responses {
			field := part[kind]
			if nested, ok := field.(map[string]any); ok {
				field = nested["url"]
			}
			if field == nil || field == "" {
				return h3InlineField(part, "url", kind, assets)
			}
		}
		return h3InlineField(part, kind, kind, assets)
	}
	return nil
}

func h3InlineField(node map[string]any, name, kind string, assets *[]h3InlineAsset) error {
	return h3InlineReference(node[name], kind, func(reference string) { node[name] = reference }, assets)
}

func h3InlineReference(value any, kind string, replace func(string), assets *[]h3InlineAsset) error {
	if object, ok := value.(map[string]any); ok {
		value = object["url"]
		replace = func(reference string) { object["url"] = reference }
	}
	reference, ok := value.(string)
	if !ok {
		return nil
	}
	reference = strings.TrimSpace(reference)
	if len(reference) < len("data:") || !strings.EqualFold(reference[:len("data:")], "data:") {
		return nil
	}
	data, contentType, err := h3InlineData(reference, kind)
	if err != nil {
		return err
	}
	*assets = append(*assets, h3InlineAsset{data: data, contentType: contentType, replace: replace})
	return nil
}

func h3InlineData(value, kind string) ([]byte, string, error) {
	value = strings.TrimSpace(value)
	header, encoded, ok := strings.Cut(value, ",")
	if !ok || !strings.HasSuffix(strings.ToLower(header), ";base64") {
		return nil, "", errors.New("H3 inline media must be a base64 DataURL")
	}
	contentType := header[len("data:") : len(header)-len(";base64")]
	maxBytes := 0
	switch kind {
	case "image_url":
		switch strings.ToLower(contentType) {
		case "image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif":
			maxBytes = 30 << 20
		}
	case "video_url":
		switch strings.ToLower(contentType) {
		case "video/mp4", "video/quicktime":
			maxBytes = 50 << 20
		}
	case "audio_url":
		switch strings.ToLower(contentType) {
		case "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3":
			maxBytes = 15 << 20
		}
	}
	if maxBytes == 0 {
		return nil, "", errors.New("H3 inline media MIME type is not supported")
	}
	if len(encoded) == 0 || len(encoded) > base64.StdEncoding.EncodedLen(maxBytes) || strings.ContainsAny(encoded, "\r\n") {
		return nil, "", errors.New("H3 inline media is empty, invalid, or exceeds its size limit")
	}
	data, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(data) == 0 || len(data) > maxBytes {
		return nil, "", errors.New("H3 inline media is empty, invalid, or exceeds its size limit")
	}
	return data, contentType, nil
}
