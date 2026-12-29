// Package membership limits onesagent and Relay to the native CheapBuddy
// account and subscription actions each needs. It keeps no membership state.
package membership

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	accountPath = "/internal/membership/accounts/{account}"
	tierPath    = accountPath + "/tiers/{tier}"
	maxDays     = 36500
)

var identifier = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
var visibleToken = regexp.MustCompile(`^[!-~]{1,128}$`)
var reasonCode = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,95}$`)

type Config struct {
	Sub2APIURL        string
	BindingURL        string
	PartnerToken      string
	BindingToken      string
	MediaToken        string
	OperationsToken   string
	AdminKey          string
	MediaAdminKey     string
	ProvisionAdminKey string
	StandardGroupID   int64
	ProGroupID        int64
}

type server struct {
	cfg    Config
	client *http.Client
}

func New(cfg Config) (http.Handler, error) {
	if !validOrigin(cfg.Sub2APIURL) || !validOrigin(cfg.BindingURL) {
		return nil, errors.New("membership upstream URLs must be HTTP(S) origins without credentials or paths")
	}
	if cfg.StandardGroupID <= 0 || cfg.ProGroupID <= 0 || cfg.StandardGroupID == cfg.ProGroupID {
		return nil, errors.New("membership configuration requires two distinct positive group IDs")
	}
	if cfg.PartnerToken == "" || cfg.BindingToken == "" || cfg.AdminKey == "" || (cfg.MediaToken == "") != (cfg.MediaAdminKey == "") {
		return nil, errors.New("membership configuration requires partner, binding and subscription credentials and a complete media credential pair when enabled")
	}
	seen := map[string]bool{}
	for _, value := range []string{cfg.PartnerToken, cfg.BindingToken, cfg.MediaToken, cfg.OperationsToken, cfg.AdminKey, cfg.MediaAdminKey, cfg.ProvisionAdminKey} {
		if value == "" {
			continue
		}
		if seen[value] || strings.ContainsAny(value, "\r\n\t ") {
			return nil, errors.New("membership credentials must be distinct and contain no whitespace")
		}
		seen[value] = true
	}
	cfg.Sub2APIURL = strings.TrimRight(cfg.Sub2APIURL, "/")
	cfg.BindingURL = strings.TrimRight(cfg.BindingURL, "/")
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	s := &server{cfg: cfg, client: &http.Client{
		Timeout:       6 * time.Second,
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("POST "+accountPath+"/provision", authorize(cfg.PartnerToken, s.provision))
	mux.HandleFunc("GET "+tierPath, authorize(cfg.PartnerToken, s.snapshot))
	for _, action := range []string{"assign", "extend", "revoke", "restore"} {
		token := cfg.PartnerToken
		if action == "revoke" || action == "restore" {
			token = cfg.OperationsToken
		}
		mux.HandleFunc("POST "+tierPath+"/"+action, authorize(token, s.writeSubscription(action)))
	}
	mux.HandleFunc("POST /internal/membership/media-authorization", authorize(cfg.MediaToken, s.authorizeMedia))
	return mux, nil
}

func validOrigin(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" &&
		u.User == nil && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" && (u.Path == "" || u.Path == "/") && u.RawPath == ""
}

func authorize(token string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		auth := r.Header.Values("Authorization")
		if token == "" || len(auth) != 1 || subtle.ConstantTimeCompare([]byte(auth[0]), []byte("Bearer "+token)) != 1 {
			writeError(w, http.StatusUnauthorized, "MEMBERSHIP_UNAUTHORIZED")
			return
		}
		next(w, r)
	}
}

func decodeInput(w http.ResponseWriter, r *http.Request, into any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if err := d.Decode(into); err == nil && d.Decode(new(any)) == io.EOF {
		return true
	}
	writeError(w, http.StatusBadRequest, "MEMBERSHIP_INVALID_INPUT")
	return false
}

func writeJSON(w http.ResponseWriter, status int, result any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(result)
}

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"code": code})
}
