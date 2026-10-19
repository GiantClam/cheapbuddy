package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"strconv"
	"strings"
)

const grokVariationPrompt = "Create a variation of the input image while preserving its subject and overall style."

// prepareGrokVariation is called only for the Grok model, after the original
// idempotency guard and before reserving funds. The caller must close r.Body,
// including when a later reservation fails. Context and client identity stay intact.
func (s *Server) prepareGrokVariation(r *http.Request) error {
	if r.Method != http.MethodPost || r.URL.Path != "/v1/images/variations" || r.Body == nil {
		return nil
	}
	limit := s.Config.MaxBodyBytes
	if limit <= 0 {
		limit = 64 << 20
	}
	contentType, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err == nil && contentType == "application/json" {
		return prepareGrokVariationJSON(r, limit)
	}
	if err != nil || contentType != "multipart/form-data" || params["boundary"] == "" {
		return errors.New("Grok variation requires JSON or a valid multipart body")
	}
	spooler := &Server{}
	spooler.Config.MaxBodyBytes = limit
	original := r.Body
	prepared, err := spooler.spoolMultipartBody(r, r.Header.Get("Content-Type"))
	if err != nil {
		return err
	}
	if err := original.Close(); err != nil {
		_ = prepared.body.Close()
		return errors.New("Grok variation request body could not be closed")
	}
	r.Body = prepared.body
	if prepared.model != "grok-imagine-image-2.0" {
		return nil
	}
	file, err := os.CreateTemp("", "cheapbuddy-relay-grok-variation-*")
	if err != nil {
		return errors.New("Grok variation request body spool unavailable")
	}
	rewritten := &temporaryBody{File: file, path: file.Name()}
	complete := false
	defer func() {
		if !complete {
			_ = rewritten.Close()
		}
	}()
	writer := multipart.NewWriter(file)
	if err := writer.SetBoundary(params["boundary"]); err != nil {
		return errors.New("multipart boundary is invalid")
	}
	reader := multipart.NewReader(r.Body, params["boundary"])
	promptSeen := false
	for {
		part, nextErr := reader.NextRawPart()
		if nextErr == io.EOF {
			break
		}
		if nextErr != nil {
			return errors.New("multipart body is invalid")
		}
		isPrompt := part.FormName() == "prompt"
		if isPrompt {
			_, disposition, err := mime.ParseMediaType(part.Header.Get("Content-Disposition"))
			_, filePrompt := disposition["filename"]
			if err != nil || promptSeen || filePrompt {
				return errors.New("Grok variation prompt must be a single string field")
			}
			promptSeen = true
		}
		destination, err := writer.CreatePart(part.Header)
		if err != nil {
			return errors.New("Grok variation multipart body could not be written")
		}
		if isPrompt {
			value, err := io.ReadAll(part)
			if err != nil {
				return errors.New("multipart body is invalid")
			}
			if strings.TrimSpace(string(value)) == "" {
				value = []byte(grokVariationPrompt)
			}
			if _, err := destination.Write(value); err != nil {
				return errors.New("Grok variation prompt could not be written")
			}
		} else if _, err := io.Copy(destination, part); err != nil {
			return errors.New("multipart body is invalid")
		}
	}
	if !promptSeen {
		if err := writer.WriteField("prompt", grokVariationPrompt); err != nil {
			return errors.New("Grok variation prompt could not be written")
		}
	}
	if err := writer.Close(); err != nil {
		return errors.New("Grok variation multipart body could not be written")
	}
	length, err := file.Seek(0, io.SeekCurrent)
	if err != nil || length > limit {
		return errors.New("Grok variation request body is too large")
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return errors.New("Grok variation request body spool unavailable")
	}
	_ = prepared.body.Close()
	r.Body = rewritten
	grokVariationRewritten(r, length)
	complete = true
	return nil
}

func grokVariationRewritten(r *http.Request, length int64) {
	r.ContentLength = length
	if r.Header.Get("Content-Length") != "" {
		r.Header.Set("Content-Length", strconv.FormatInt(length, 10))
	}
	// NewAPI does not deduplicate the public key. A GetBody closure would make
	// an idempotency-key POST eligible for an automatic transport retry.
	r.GetBody = nil
	r.TransferEncoding = nil
	r.Header.Del("Transfer-Encoding")
	r.URL.Path = "/v1/images/edits"
	r.URL.RawPath = ""
}

func prepareGrokVariationJSON(r *http.Request, limit int64) error {
	original := r.Body
	body, err := io.ReadAll(io.LimitReader(original, limit+1))
	r.Body = &replayReadCloser{reader: io.MultiReader(bytes.NewReader(body), original), closeFn: original.Close}
	if err != nil || int64(len(body)) > limit {
		return errors.New("Grok variation request body is too large or unreadable")
	}
	rewritten, applies, err := grokVariationJSONPrompt(body)
	if err != nil || !applies {
		return err
	}
	if int64(len(rewritten)) > limit {
		return errors.New("Grok variation request body is too large")
	}
	r.Body = &replayReadCloser{reader: bytes.NewReader(rewritten), closeFn: original.Close}
	grokVariationRewritten(r, int64(len(rewritten)))
	return nil
}

func grokVariationJSONPrompt(body []byte) ([]byte, bool, error) {
	decoder := json.NewDecoder(bytes.NewReader(body))
	opening, err := decoder.Token()
	if err != nil || opening != json.Delim('{') {
		return nil, false, errors.New("Grok variation body must be a JSON object")
	}
	var model, prompt string
	promptCount, promptStart, promptEnd := 0, 0, 0
	promptInvalid := false
	for decoder.More() {
		key, err := decoder.Token()
		if err != nil {
			return nil, false, errors.New("Grok variation JSON is invalid")
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return nil, false, errors.New("Grok variation JSON is invalid")
		}
		switch key {
		case "model":
			_ = json.Unmarshal(value, &model)
		case "prompt":
			promptCount++
			if len(value) == 0 || value[0] != '"' || json.Unmarshal(value, &prompt) != nil {
				promptInvalid = true
			}
			promptEnd = int(decoder.InputOffset())
			promptStart = promptEnd - len(value)
		}
	}
	if _, err := decoder.Token(); err != nil {
		return nil, false, errors.New("Grok variation JSON is invalid")
	}
	closing := int(decoder.InputOffset()) - 1
	if _, err := decoder.Token(); err != io.EOF {
		return nil, false, errors.New("Grok variation body must be a single JSON object")
	}
	if strings.TrimSpace(model) != "grok-imagine-image-2.0" {
		return body, false, nil
	}
	if promptCount > 1 || promptInvalid {
		return nil, false, errors.New("Grok variation prompt must be a single string field")
	}
	if promptCount == 1 && strings.TrimSpace(prompt) != "" {
		return body, true, nil
	}
	replacement, _ := json.Marshal(grokVariationPrompt)
	if promptCount == 0 {
		promptStart, promptEnd = closing, closing
		replacement = append([]byte(`,"prompt":`), replacement...)
	}
	rewritten := make([]byte, 0, len(body)+len(replacement))
	rewritten = append(rewritten, body[:promptStart]...)
	rewritten = append(rewritten, replacement...)
	rewritten = append(rewritten, body[promptEnd:]...)
	return rewritten, true, nil
}
