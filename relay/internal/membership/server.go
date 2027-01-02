// Package membership exposes three partner writes and a separate, private
// media authorization check for Relay. Native billing stays in Sub2API.
package membership

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	maxDays                 = 36500
	onesagentAccountPattern = `^onesagent:free:account_[0-9a-f]{32}$`
	legacyOnesagentPilotOne = "onesagent:free:cb_pilot_01"
	legacyOnesagentPilotTwo = "onesagent:free:cb_pilot_02"
)

var identifier = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
var reasonCode = regexp.MustCompile("^[A-Z][A-Z0-9_]{0,95}$")
var partnerID = regexp.MustCompile("^[A-Za-z0-9_.:-]{1,180}$")
var onesagentAccountID = regexp.MustCompile(onesagentAccountPattern)

type partnerRequestID struct{}

type Partner struct {
	Name             string           `json:"name"`
	Token            string           `json:"token"`
	Allowed          []string         `json:"allowed"`
	AllowAllAccounts bool             `json:"allow_all_accounts,omitempty"`
	Groups           map[string]int64 `json:"groups"`
	AutoCreate       bool             `json:"auto_create"`
	ManagedKeys      bool             `json:"managed_keys"`
	PaidTermBasis    string           `json:"paid_term_basis"`
	Access           PartnerAccess    `json:"access"`
}
type Config struct {
	Sub2APIURL, AdminKey, MediaToken, MediaAdminKey string
	ManagedKeysURL, ManagedKeysToken                string
	StandardGroupID, ProGroupID                     int64
	SubscriptionImageGroupID                        int64
	SubscriptionNewAPIMedia                         bool
	SubscriptionNewAPIGroupIDs                      []int64
	Environment                                     string
	Partners                                        []Partner
	Pool                                            *pgxpool.Pool
	Railway                                         bool
	MediaUsesProvisionKey                           bool
}
type nativePartner interface {
	partnerProfile(context.Context, string) (int64, error)
	provisionPartner(context.Context, string, string, bool) (int64, error)
	checkWalletGroup(context.Context, int64) error
	verifyPartnerKeys(context.Context, partnerKeyPair) error
	movePartnerKey(context.Context, partnerKeyPair, int64, string) error
	disablePartnerKeys(context.Context, partnerKeyPair, string) error
	checkPlanGroup(context.Context, int64, float64) error
	preflightPlan(context.Context, nativePlanOp) error
	verifyActivePlan(context.Context, Partner, *subscription) error
	syncNativePlan(context.Context, nativePlanOp) (nativePlanResult, error)
}
type server struct {
	http.Handler
	cfg    Config
	client *http.Client
	now    func() time.Time
	native nativePartner
	wake   chan struct{}
}

var limits = map[string]float64{"free": 2, "standard": 5, "pro": 10}
var errConfigError = errors.New("invalid membership configuration")

func (p Partner) allowsAllOnesagentAccounts() bool {
	return p.Name == "onesagent" && p.AllowAllAccounts
}

func (p Partner) admitsAccount(id string) bool {
	return (p.allowsAllOnesagentAccounts() && onesagentAccountID.MatchString(id)) || slices.Contains(p.Allowed, id)
}

func validPartners(env string, ps []Partner) error {
	if !identifier.MatchString(env) {
		return errConfigError
	}
	seen := map[string]bool{}
	groups := map[int64]bool{4: true, 8: true, 9: true}
	for _, p := range ps {
		if p.PaidTermBasis != "" && p.PaidTermBasis != "activation" && p.PaidTermBasis != "contract" {
			return errConfigError
		}
		if !identifier.MatchString(p.Name) || len(p.Token) < 32 || seen[p.Name] || seen[p.Token] || len(p.Groups) != 3 {
			return errConfigError
		}
		if p.AllowAllAccounts && !p.allowsAllOnesagentAccounts() || len(p.Allowed) == 0 && !p.AllowAllAccounts {
			return errConfigError
		}
		if env == "production" && (p.Name != "onesagent" || p.AllowAllAccounts && (!p.AutoCreate || !p.ManagedKeys)) {
			return errConfigError
		}
		seen[p.Name] = true
		seen[p.Token] = true
		allowed := map[string]bool{}
		for _, id := range p.Allowed {
			if !partnerID.MatchString(id) || allowed[id] {
				return errConfigError
			}
			if env == "production" && id != legacyOnesagentPilotOne && id != legacyOnesagentPilotTwo && !onesagentAccountID.MatchString(id) {
				return errConfigError
			}
			allowed[id] = true
		}
		for plan := range limits {
			g := p.Groups[plan]
			if g <= 0 || groups[g] {
				return errConfigError
			}
			groups[g] = true
		}
	}
	return nil
}
func (s *server) subscriptionGroup(id int64) bool {
	if id == s.cfg.StandardGroupID || id == s.cfg.ProGroupID {
		return true
	}
	for _, p := range s.cfg.Partners {
		for _, g := range p.Groups {
			if g == id {
				return true
			}
		}
	}
	return false
}

func (s *server) subscriptionNewAPIGroup(id int64) bool {
	return s.cfg.SubscriptionNewAPIMedia &&
		(id == s.cfg.SubscriptionImageGroupID || slices.Contains(s.cfg.SubscriptionNewAPIGroupIDs, id))
}

func New(cfg Config) (*server, error) {
	enabled := len(cfg.Partners) > 0
	// Relay needs the internal guard to choose the billing path per key.
	if enabled && (cfg.Railway || cfg.Environment == "production") && cfg.MediaToken == "" {
		return nil, errConfigError
	}
	if enabled || cfg.MediaToken != "" {
		if !validOrigin(cfg.Sub2APIURL) {
			return nil, errConfigError
		}
		if (cfg.Railway || cfg.Environment == "production") && cfg.Sub2APIURL != "http://sub2api.railway.internal:8080" {
			return nil, errConfigError
		}
	}
	if (cfg.MediaToken == "") != (cfg.MediaAdminKey == "") || cfg.MediaToken != "" && (cfg.StandardGroupID <= 0 || cfg.ProGroupID <= 0 || cfg.StandardGroupID == cfg.ProGroupID) {
		return nil, errConfigError
	}
	if enabled && (cfg.Pool == nil || cfg.AdminKey == "" || validPartners(cfg.Environment, cfg.Partners) != nil) {
		return nil, errConfigError
	}
	partnerGroups := make(map[int64]bool)
	for _, partner := range cfg.Partners {
		for _, groupID := range partner.Groups {
			partnerGroups[groupID] = true
		}
	}
	if cfg.SubscriptionImageGroupID != 0 && (!partnerGroups[cfg.SubscriptionImageGroupID] || cfg.MediaToken == "") {
		return nil, errConfigError
	}
	seenNewAPIGroups := make(map[int64]bool)
	for _, groupID := range cfg.SubscriptionNewAPIGroupIDs {
		if !partnerGroups[groupID] || seenNewAPIGroups[groupID] || cfg.MediaToken == "" {
			return nil, errConfigError
		}
		seenNewAPIGroups[groupID] = true
	}
	if cfg.SubscriptionNewAPIMedia && cfg.SubscriptionImageGroupID == 0 && len(cfg.SubscriptionNewAPIGroupIDs) == 0 {
		return nil, errConfigError
	}
	credentials := []string{cfg.MediaToken, cfg.MediaAdminKey}
	if (cfg.ManagedKeysURL == "") != (cfg.ManagedKeysToken == "") || cfg.ManagedKeysURL != "" &&
		(!validOrigin(cfg.ManagedKeysURL) || len(cfg.ManagedKeysToken) < 43 ||
			((cfg.Railway || cfg.Environment == "production") && cfg.ManagedKeysURL != "http://sub2api.railway.internal:8088")) {
		return nil, errConfigError
	}
	credentials = append(credentials, cfg.ManagedKeysToken)
	if cfg.MediaUsesProvisionKey {
		if cfg.MediaAdminKey == "" || (cfg.AdminKey != "" && cfg.AdminKey != cfg.MediaAdminKey) {
			return nil, errConfigError
		}
	} else {
		credentials = append(credentials, cfg.AdminKey)
	}
	for _, p := range cfg.Partners {
		if p.ManagedKeys && (!p.AutoCreate || cfg.ManagedKeysURL == "") {
			return nil, errConfigError
		}
		if (cfg.Railway || cfg.Environment == "production" || p.Access != (PartnerAccess{})) && !p.Access.valid() {
			return nil, errConfigError
		}
		for _, g := range p.Groups {
			if g == cfg.StandardGroupID || g == cfg.ProGroupID {
				return nil, errConfigError
			}
		}
		credentials = append(credentials, p.Token)
	}
	seen := map[string]bool{}
	for _, v := range credentials {
		if v == "" {
			continue
		}
		if seen[v] || strings.ContainsAny(v, " \t\r\n") {
			return nil, errConfigError
		}
		seen[v] = true
	}
	cfg.Sub2APIURL = strings.TrimRight(cfg.Sub2APIURL, "/")
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	mux := http.NewServeMux()
	s := &server{Handler: mux, cfg: cfg, now: time.Now, client: &http.Client{Timeout: 6 * time.Second, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	s.native = s
	s.wake = make(chan struct{}, 1)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if !enabled || cfg.Pool.Ping(r.Context()) != nil {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(204)
	})
	if enabled {
		mux.HandleFunc("POST /v1/users", s.handlePartner)
		mux.HandleFunc("PUT /v1/users/{id}/groups", s.handlePartner)
		mux.HandleFunc("PUT /v1/users/{id}/subscription", s.handlePartner)
	}
	if cfg.MediaToken != "" {
		handleMedia := func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			if !authorized(r, cfg.MediaToken) {
				writeError(w, 401, "MEMBERSHIP_UNAUTHORIZED")
				return
			}
			s.authorizeMedia(w, r)
		}
		mux.HandleFunc("POST /internal/membership/media-authorization", handleMedia)
		mux.HandleFunc("POST /internal/membership/media-decision", handleMedia)
	}
	return s, nil
}
func validOrigin(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && u.User == nil && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" && (u.Path == "" || u.Path == "/") && u.RawPath == ""
}
func authorized(r *http.Request, token string) bool {
	auth := r.Header.Values("Authorization")
	return token != "" && len(auth) == 1 && subtle.ConstantTimeCompare([]byte(auth[0]), []byte("Bearer "+token)) == 1
}
func decodeInput(w http.ResponseWriter, r *http.Request, into any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if err := d.Decode(into); err == nil && d.Decode(new(any)) == io.EOF {
		return true
	}
	writeError(w, 400, "MEMBERSHIP_INVALID_INPUT")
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
