package membership

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAccessRequiresBoundService(t *testing.T) {
	a := PartnerAccess{Issuer: "https://cb.cloudflareaccess.com", Audience: "partner", ClientID: "gateway.access"}
	if !a.valid() {
		t.Fatal("valid access")
	}
	for _, bad := range []string{"https://cb.cloudflareaccess.com.other", "http://x.cloudflareaccess.com", "https://x.cloudflareaccess.com/user"} {
		x := a
		x.Issuer = bad
		if x.valid() {
			t.Fatal(bad)
		}
	}
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	cacheAccess(a.Issuer, map[string]*rsa.PublicKey{"kid": &k.PublicKey})
	enc := func(v any) string { b, _ := json.Marshal(v); return base64.RawURLEncoding.EncodeToString(b) }
	now := time.Now().Unix()
	valid := map[string]any{"type": "app", "iss": a.Issuer, "aud": []string{a.Audience}, "common_name": a.ClientID, "exp": now + 300, "iat": now - 1, "nbf": now - 1}
	check := func(want bool) {
		t.Helper()
		p := enc(map[string]string{"kid": "kid", "alg": "RS256"}) + "." + enc(valid)
		h := sha256.Sum256([]byte(p))
		sig, _ := rsa.SignPKCS1v15(rand.Reader, k, crypto.SHA256, h[:])
		req := httptest.NewRequest("POST", "/v1/users", nil)
		req.Header.Set("Cf-Access-Jwt-Assertion", p+"."+base64.RawURLEncoding.EncodeToString(sig))
		if a.authorized(req) != want {
			t.Fatal("unexpected service authorization")
		}
	}
	check(true)
	valid["aud"] = a.Audience
	check(true)
	valid["aud"] = []string{"different", a.Audience}
	check(true)
	valid["aud"] = []string{a.Audience}
	for name, bad := range map[string]any{"exp": now - 1, "nbf": now + 60, "iss": "elsewhere", "common_name": "other.access", "aud": []string{"different"}, "type": "org"} {
		old := valid[name]
		valid[name] = bad
		check(false)
		valid[name] = old
	}
	for _, invalid := range []any{nil, "different", a.Audience + ".extra", 123, map[string]string{"aud": a.Audience}} {
		valid["aud"] = invalid
		check(false)
	}
}
