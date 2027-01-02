package app

import (
	"net/http"
	"strings"
)

// Retired single-purpose keys may still be valid upstream. Reject them before
// routing, including secondary credentials a native endpoint could select.
const retiredKeyPrefix = "sk-oa-free-v1-"

func rejectRetiredCredentials(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hasRetiredCredential(r) {
			writeError(w, http.StatusForbidden, "permission_error", "This API key is no longer supported")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func hasRetiredCredential(r *http.Request) bool {
	for _, name := range []string{"Authorization", "X-Api-Key", "X-Goog-Api-Key", "Api-Key"} {
		if containsRetiredKey(r.Header.Values(name)) {
			return true
		}
	}
	if r.URL.RawQuery != "" {
		for name, values := range r.URL.Query() {
			switch strings.ToLower(name) {
			case "key", "api_key", "api-key", "access_token":
				if containsRetiredKey(values) {
					return true
				}
			}
		}
	}
	return false
}

func containsRetiredKey(values []string) bool {
	for _, value := range values {
		if !strings.Contains(value, retiredKeyPrefix) {
			continue
		}
		for field := range strings.FieldsSeq(strings.ReplaceAll(value, ",", " ")) {
			if strings.HasPrefix(field, retiredKeyPrefix) {
				return true
			}
		}
	}
	return false
}

// clientAPIKey keeps Bearer authoritative and accepts Anthropic SDK keys only
// on native text and model discovery routes. It never broadens media access.
func clientAPIKey(r *http.Request, pathName string) string {
	if authorization := strings.TrimSpace(r.Header.Get("Authorization")); authorization != "" {
		return bearer(authorization)
	}
	switch pathName {
	case "/v1/messages", "/v1/messages/count_tokens", "/v1/models":
		return strings.TrimSpace(r.Header.Get("X-Api-Key"))
	default:
		if modelDetailPath.MatchString(pathName) {
			return strings.TrimSpace(r.Header.Get("X-Api-Key"))
		}
		return ""
	}
}
