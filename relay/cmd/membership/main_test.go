package main

import "testing"

func TestMediaCredentialReuseIsExplicit(t *testing.T) {
	t.Setenv("MEMBERSHIP_PARTNERS_JSON", "")
	t.Setenv("MEMBERSHIP_MEDIA_ADMIN_KEY", "")
	t.Setenv("MEMBERSHIP_PROVISION_ADMIN_KEY", "test-provision")
	t.Setenv("MEMBERSHIP_MEDIA_TOKEN", "test-private")
	t.Setenv("MEMBERSHIP_MEDIA_USE_PROVISION_KEY", "")
	c, err := configuration()
	if err != nil || c.MediaAdminKey != "" || c.AdminKey != "" {
		t.Fatal("implicit reuse")
	}
	t.Setenv("MEMBERSHIP_MEDIA_USE_PROVISION_KEY", "true")
	c, err = configuration()
	if err != nil || c.MediaAdminKey != "test-provision" || c.AdminKey != "" || len(c.Partners) != 0 {
		t.Fatal("media-only mode must not activate partner writes")
	}
	t.Setenv("MEMBERSHIP_MEDIA_ADMIN_KEY", "test-separate")
	if _, err := configuration(); err == nil {
		t.Fatal("ambiguous key selection")
	}
}

func TestNoLegacyResetOrEnvironmentFallback(t *testing.T) {
	t.Setenv("MEMBERSHIP_PARTNERS_JSON", "")
	t.Setenv("ONESAGENT_FREE_ENABLED", "true")
	t.Setenv("ONESAGENT_FREE_RESET_ENABLED", "true")
	c, err := configuration()
	if err != nil || len(c.Partners) != 0 {
		t.Fatal("old flag enabled writes")
	}
	t.Setenv("MEMBERSHIP_PARTNERS_JSON", "[]")
	if _, err = configuration(); err == nil {
		t.Fatal("empty configuration")
	}
	t.Setenv("MEMBERSHIP_PARTNERS_JSON", `[{"name":"onesagent"}]`)
	t.Setenv("RAILWAY_ENVIRONMENT_ID", "prodid")
	t.Setenv("RAILWAY_ENVIRONMENT_NAME", "production")
	t.Setenv("MEMBERSHIP_ENVIRONMENT", "test")
	if _, err = configuration(); err == nil {
		t.Fatal("environment confusion")
	}
}
