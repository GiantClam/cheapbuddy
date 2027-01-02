package membership

import (
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Accept only an Access service identity for this application, in addition
// to the partner bearer. The issuer is local configuration, never a JWT URL.
type PartnerAccess struct {
	Issuer   string `json:"issuer"`
	Audience string `json:"audience"`
	ClientID string `json:"client_id"`
}

var issuerRE = regexp.MustCompile(`^https://[a-z0-9-]+\.cloudflareaccess\.com$`)

func (a PartnerAccess) valid() bool {
	return issuerRE.MatchString(a.Issuer) && a.Audience != "" && a.ClientID != ""
}

type issuerKeys struct {
	expires time.Time
	keys    map[string]*rsa.PublicKey
}

var accessCache sync.Map

func cacheAccess(issuer string, keys map[string]*rsa.PublicKey) {
	accessCache.Store(issuer, issuerKeys{time.Now().Add(5 * time.Minute), keys})
}
func (a PartnerAccess) key(r *http.Request, kid string) *rsa.PublicKey {
	if v, ok := accessCache.Load(a.Issuer); ok {
		c := v.(issuerKeys)
		if time.Now().Before(c.expires) {
			return c.keys[kid]
		}
	}
	req, err := http.NewRequestWithContext(r.Context(), "GET", a.Issuer+"/cdn-cgi/access/certs", nil)
	if err != nil {
		return nil
	}
	client := &http.Client{Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer func() { _ = resp.Body.Close() }()
	var list struct {
		Certs []struct {
			Kid  string
			Cert string
		} `json:"public_certs"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 128<<10)).Decode(&list) != nil {
		return nil
	}
	keys := map[string]*rsa.PublicKey{}
	for _, c := range list.Certs {
		b, _ := pem.Decode([]byte(c.Cert))
		if b == nil {
			continue
		}
		cert, err := x509.ParseCertificate(b.Bytes)
		if err != nil {
			continue
		}
		if key, ok := cert.PublicKey.(*rsa.PublicKey); ok && key.N.BitLen() >= 2048 {
			keys[c.Kid] = key
		}
	}
	if len(keys) > 0 {
		cacheAccess(a.Issuer, keys)
	}
	return keys[kid]
}

var nextAccessDiagnostic atomic.Int64

type accessAudience []string

func (a *accessAudience) UnmarshalJSON(data []byte) error {
	if len(data) > 0 && data[0] == '"' {
		var audience string
		if err := json.Unmarshal(data, &audience); err != nil {
			return err
		}
		*a = accessAudience{audience}
		return nil
	}
	return json.Unmarshal(data, (*[]string)(a))
}

func (a PartnerAccess) authorized(r *http.Request) bool {
	reason := a.accessFailure(r)
	if reason == "" {
		return true
	}
	// Emit only a fixed diagnostic code, never the credential or claim values.
	now := time.Now().Unix()
	next := nextAccessDiagnostic.Load()
	if next <= now && nextAccessDiagnostic.CompareAndSwap(next, now+60) {
		log.Printf("partner access rejected: %s", reason)
	}
	return false
}

func (a PartnerAccess) accessFailure(r *http.Request) string {
	hdr := r.Header.Values("Cf-Access-Jwt-Assertion")
	if !a.valid() {
		return "invalid configuration"
	}
	if len(hdr) != 1 || len(hdr[0]) > 12288 {
		return "assertion missing or invalid size"
	}
	p := strings.Split(hdr[0], ".")
	if len(p) != 3 {
		return "invalid assertion format"
	}
	var head struct{ Alg, Kid string }
	var claims struct {
		Iss, Type     string
		Aud           accessAudience
		Exp, Iat, Nbf int64
		Client        string `json:"common_name"`
	}
	decode := func(v string, dst any) error {
		b, e := base64.RawURLEncoding.DecodeString(v)
		if e != nil {
			return e
		}
		return json.Unmarshal(b, dst)
	}
	if decode(p[0], &head) != nil {
		return "invalid assertion header"
	}
	if head.Alg != "RS256" {
		return "unsupported signing algorithm"
	}
	if head.Kid == "" {
		return "missing signing key identifier"
	}
	if err := decode(p[1], &claims); err != nil {
		var fieldError *json.UnmarshalTypeError
		if errors.As(err, &fieldError) {
			switch strings.ToLower(fieldError.Field) {
			case "iss", "type", "aud", "exp", "iat", "nbf", "common_name":
				return "invalid assertion claim " + strings.ToLower(fieldError.Field)
			}
		}
		return "invalid assertion payload"
	}
	now := time.Now().Unix()
	if claims.Type != "app" || claims.Iss != a.Issuer || !slices.Contains(claims.Aud, a.Audience) {
		return "application assertion mismatch"
	}
	if claims.Client != a.ClientID {
		return "service identity mismatch"
	}
	if claims.Iat <= 0 || claims.Iat > now || claims.Exp <= now || claims.Nbf > now {
		return "assertion outside validity period"
	}
	sig, err := base64.RawURLEncoding.DecodeString(p[2])
	if err != nil {
		return "invalid signature encoding"
	}
	key := a.key(r, head.Kid)
	if key == nil {
		return "signing key unavailable"
	}
	h := sha256.Sum256([]byte(p[0] + "." + p[1]))
	if rsa.VerifyPKCS1v15(key, crypto.SHA256, h[:], sig) != nil {
		return "signature verification failed"
	}
	return ""
}
