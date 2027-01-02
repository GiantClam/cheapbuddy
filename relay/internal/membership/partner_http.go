package membership

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/mail"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgconn"
)

type event struct {
	Contract  string    `json:"subscription_id"`
	Plan      string    `json:"plan,omitempty"`
	State     string    `json:"state"`
	Effective time.Time `json:"effective_at"`
	Expires   time.Time `json:"expires_at,omitempty"`
	ID        string    `json:"event_id"`
	Version   int64     `json:"version"`
	Reason    string    `json:"reason"`
	Refunded  string    `json:"refunded_event_id,omitempty"`
}
type partnerInput struct {
	registration                            string
	partner                                 Partner
	action, key, id, external, email, token string
	walletKey, subKey                       int64
	managed                                 bool
	candidates                              managedKeyCandidates
	event                                   event
	digest                                  []byte
}
type reply struct {
	ID            string         `json:"id,omitempty"`
	Request       string         `json:"request_id"`
	Code          string         `json:"code,omitempty"`
	Status        string         `json:"status,omitempty"`
	Authorization *bool          `json:"authorization_required,omitempty"`
	Wallet        string         `json:"wallet_profile,omitempty"`
	Plan          string         `json:"active_plan,omitempty"`
	Version       int64          `json:"version,omitempty"`
	Effective     *time.Time     `json:"effective_at,omitempty"`
	ScheduledFor  *time.Time     `json:"scheduled_for,omitempty"`
	NativeStart   *time.Time     `json:"native_starts_at,omitempty"`
	NativeEnd     *time.Time     `json:"native_expires_at,omitempty"`
	Managed       bool           `json:"managed_keys,omitempty"`
	ManagedUserID int64          `json:"managed_user_id,omitempty"`
	KeyIDs        *managedKeyIDs `json:"key_ids,omitempty"`
}

func opaque(prefix string) string {
	var id [16]byte
	_, _ = rand.Read(id[:])
	return prefix + hex.EncodeToString(id[:])
}

var (
	errInvalid   = errors.New("partner invalid")
	errConflict  = errors.New("partner conflict")
	errMissing   = errors.New("partner missing")
	errForbidden = errors.New("partner forbidden")
	errBusy      = errors.New("partner busy")
)

func respondError(w http.ResponseWriter, err error) {
	status, code := 503, "PARTNER_UNAVAILABLE"
	var pg *pgconn.PgError
	switch {
	case errors.Is(err, errInvalid):
		status, code = 400, "INVALID_REQUEST"
	case errors.Is(err, errForbidden):
		status, code = 403, "PARTNER_SCOPE"
	case errors.Is(err, errMissing):
		status, code = 404, "ACCOUNT_NOT_FOUND"
	case errors.Is(err, errConflict) || errors.As(err, &pg) && pg.Code == "23505":
		status, code = 409, "PARTNER_CONFLICT"
	case errors.Is(err, errBusy):
		status, code = 429, "RETRY_SAME_REQUEST"
		w.Header().Set("Retry-After", "2")
	case errors.Is(err, errPlanConfig):
		status, code = 422, "PLAN_NOT_CONFIGURED"
	}
	writeJSON(w, status, reply{Code: code, Request: opaque("req_")})
}
func (s *server) handlePartner(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	for _, p := range s.cfg.Partners {
		if !authorized(r, p.Token) {
			continue
		}
		if p.Access != (PartnerAccess{}) && !p.Access.authorized(r) {
			respondError(w, errForbidden)
			return
		}
		in, err := parsePartner(r, p)
		if err != nil {
			respondError(w, err)
			return
		}
		status, result, err := s.process(r.Context(), in)
		if err != nil {
			respondError(w, err)
			return
		}
		writeJSON(w, status, result)
		return
	}
	writeJSON(w, 401, reply{Code: "PARTNER_UNAUTHORIZED", Request: opaque("req_")})
}

// All three operations accept flat JSON objects. Reject duplicate and
// case-folded fields before decoding so the receipt has a single meaning.
func fields(r *http.Request, allowed string) (map[string]json.RawMessage, []byte, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, 4097))
	if err != nil || len(b) > 4096 || !utf8.Valid(b) {
		return nil, nil, errInvalid
	}
	d := json.NewDecoder(bytes.NewReader(b))
	if t, err := d.Token(); err != nil || t != json.Delim('{') {
		return nil, nil, errInvalid
	}
	m := map[string]json.RawMessage{}
	for d.More() {
		k, err := d.Token()
		name, ok := k.(string)
		if err != nil || !ok || m[name] != nil || !slices.Contains(strings.Fields(allowed), name) {
			return nil, nil, errInvalid
		}
		var v json.RawMessage
		if d.Decode(&v) != nil || bytes.Equal(v, []byte("null")) {
			return nil, nil, errInvalid
		}
		m[name] = v
	}
	if t, err := d.Token(); err != nil || t != json.Delim('}') || d.Decode(new(any)) != io.EOF {
		return nil, nil, errInvalid
	}
	body, err := json.Marshal(m)
	return m, body, err
}
func parsePartner(r *http.Request, p Partner) (partnerInput, error) {
	i := partnerInput{partner: p, key: r.Header.Get("Idempotency-Key"), id: r.PathValue("id")}
	ct, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || ct != "application/json" || r.URL.RawQuery != "" || r.URL.RawPath != "" || r.URL.ForceQuery || !partnerID.MatchString(i.key) {
		return i, errInvalid
	}
	for _, k := range []string{"Idempotency-Key", "Content-Type", "X-CheapBuddy-Registration-Id", "X-CheapBuddy-User-Authorization", "X-CheapBuddy-Subscription-Key-Id", "X-CheapBuddy-Wallet-Key-Id", "X-CheapBuddy-Managed-Keys", "X-CheapBuddy-Managed-Subscription-Key", "X-CheapBuddy-Managed-Wallet-Key"} {
		if len(r.Header.Values(k)) > 1 {
			return i, errInvalid
		}
	}
	if h := r.Header.Get("X-CheapBuddy-User-Authorization"); h != "" {
		tok, ok := strings.CutPrefix(h, "Bearer ")
		if !ok || tok == "" || len(tok) > 4096 || strings.ContainsAny(tok, " \t\n\r") {
			return i, errInvalid
		}
		i.token = tok
	}
	if i.id != "" && !identifier.MatchString(i.id) {
		return i, errInvalid
	}
	i.action = r.URL.Path[strings.LastIndexByte(r.URL.Path, '/')+1:]
	if mode := r.Header.Get("X-CheapBuddy-Managed-Keys"); mode != "" {
		if mode != "v1" || !p.ManagedKeys || i.action != "users" || i.token != "" {
			return i, errInvalid
		}
		i.managed = true
	}
	i.registration = r.Header.Get("X-CheapBuddy-Registration-Id")
	if i.registration != "" && (i.action != "users" || i.token == "" || !identifier.MatchString(i.registration)) {
		return i, errInvalid
	}
	allowed := map[string]string{"users": "external_user_id verified email", "groups": "wallet_profile", "subscription": "subscription_id plan state effective_at expires_at event_id version reason refunded_event_id"}
	m, body, err := fields(r, allowed[i.action])
	if err != nil {
		return i, errInvalid
	}
	i.candidates = managedKeyCandidates{
		subscription: r.Header.Get("X-CheapBuddy-Managed-Subscription-Key"),
		wallet:       r.Header.Get("X-CheapBuddy-Managed-Wallet-Key"),
	}
	sum := sha256.New()
	_, _ = sum.Write(body)
	if i.candidates != (managedKeyCandidates{}) {
		if i.action != "subscription" || !p.ManagedKeys || i.token != "" || !i.candidates.valid() {
			return i, errInvalid
		}
		// A retry must use the original pair. Only the fingerprint is stored.
		_, _ = sum.Write([]byte{0})
		_, _ = io.WriteString(sum, i.candidates.subscription)
		_, _ = sum.Write([]byte{0})
		_, _ = io.WriteString(sum, i.candidates.wallet)
	}
	i.digest = sum.Sum(nil)
	sub, wallet := r.Header.Get("X-CheapBuddy-Subscription-Key-Id"), r.Header.Get("X-CheapBuddy-Wallet-Key-Id")
	if sub != "" || wallet != "" {
		i.subKey, _ = strconv.ParseInt(sub, 10, 64)
		i.walletKey, _ = strconv.ParseInt(wallet, 10, 64)
		if i.action != "subscription" || i.token == "" || i.subKey <= 0 || i.walletKey <= 0 || i.walletKey == i.subKey || strconv.FormatInt(i.subKey, 10) != sub || strconv.FormatInt(i.walletKey, 10) != wallet {
			return i, errInvalid
		}
	}
	switch i.action {
	case "users":
		if json.Unmarshal(m["external_user_id"], &i.external) != nil || !partnerID.MatchString(i.external) || string(m["verified"]) != "true" {
			return i, errInvalid
		}
		if m["email"] != nil {
			if json.Unmarshal(m["email"], &i.email) != nil || len(i.email) > 254 {
				return i, errInvalid
			}
			if addr, e := mail.ParseAddress(i.email); e != nil || addr.Address != i.email {
				return i, errInvalid
			}
		}
		if !slices.Contains(p.Allowed, i.external) {
			return i, errForbidden
		}
	case "groups":
		var profile string
		if json.Unmarshal(m["wallet_profile"], &profile) != nil || profile != "default" {
			return i, errInvalid
		}
	case "subscription":
		if json.Unmarshal(body, &i.event) != nil || !i.event.valid(i.key, m) ||
			i.candidates != (managedKeyCandidates{}) && i.event.Reason != "activation" {
			return i, errInvalid
		}
	default:
		return i, errInvalid
	}
	return i, nil
}
func (e event) valid(key string, m map[string]json.RawMessage) bool {
	if !partnerID.MatchString(e.Contract) || e.ID != key || e.Version < 1 || e.Version > 9007199254740991 || e.Effective.IsZero() {
		return false
	}
	for _, k := range []string{"effective_at", "expires_at"} {
		if m[k] != nil && !bytes.HasSuffix(m[k], []byte("Z\"")) {
			return false
		}
	}
	if m["expires_at"] != nil && !e.Expires.After(e.Effective) {
		return false
	}
	if e.Reason != "full_refund" && m["refunded_event_id"] != nil {
		return false
	}
	if e.State == "disabled" {
		return e.Reason == "deactivation" && m["plan"] == nil && m["expires_at"] == nil
	}
	if e.State != "active" || limits[e.Plan] == 0 || e.Plan != "free" && e.Expires.IsZero() {
		return false
	}
	switch e.Reason {
	case "activation", "downgrade":
		return true
	case "renewal", "upgrade":
		return e.Plan != "free"
	case "full_refund":
		return e.Plan == "free" && partnerID.MatchString(e.Refunded) && e.Refunded != e.ID
	case "expiration", "cancellation":
		return e.Plan == "free"
	}
	return false
}
func ctxID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, partnerRequestID{}, id)
}
