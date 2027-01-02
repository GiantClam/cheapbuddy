package config

import "testing"

func TestSubscriptionBillingRolloutConfig(t *testing.T) {
	cfg, err := Load(testEnv(nil))
	if err != nil || cfg.SubscriptionMediaBillingEnabled || cfg.BillingBaseURL() != cfg.Sub2APIURL {
		t.Fatalf("default billing URL = %q, enabled = %v, err = %v", cfg.BillingBaseURL(), cfg.SubscriptionMediaBillingEnabled, err)
	}
	env := map[string]string{"RELAY_SUB2API_BILLING_INTERNAL_URL": "http://billing.railway.internal:8081/"}
	cfg, err = Load(testEnv(env))
	if err != nil || cfg.BillingBaseURL() != "http://billing.railway.internal:8081" || cfg.SubscriptionMediaBillingEnabled {
		t.Fatalf("private transport URL = %q, enabled = %v, err = %v", cfg.BillingBaseURL(), cfg.SubscriptionMediaBillingEnabled, err)
	}
	env["RELAY_SUBSCRIPTION_MEDIA_BILLING_ENABLED"] = "true"
	if _, err := Load(testEnv(env)); err == nil {
		t.Fatal("feature accepted without decision service")
	}
	env["RELAY_MEMBERSHIP_INTERNAL_URL"] = "http://membership.railway.internal"
	env["RELAY_MEMBERSHIP_MEDIA_TOKEN"] = "decision-token"
	cfg, err = Load(testEnv(env))
	if err != nil || !cfg.SubscriptionMediaBillingEnabled {
		t.Fatalf("explicit enable = %v, err = %v", cfg.SubscriptionMediaBillingEnabled, err)
	}
	env["RELAY_SUB2API_BILLING_INTERNAL_URL"] = "http://billing.railway.internal/private?foo=bar"
	if _, err := Load(testEnv(env)); err == nil {
		t.Fatal("accepted a private billing URL with a path and query")
	}
}
