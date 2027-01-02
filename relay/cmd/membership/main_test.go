package main

import (
	"os"
	"testing"
)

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

func TestOnesagentAdmissionOverride(t *testing.T) {
	const override = "MEMBERSHIP_ONESAGENT_ALLOW_ALL_ACCOUNTS"
	for _, tc := range []struct {
		name, config, value string
		wantAll, wantErr    bool
	}{
		{"JSON true", `[{"name":"onesagent","allow_all_accounts":true}]`, "unset", true, false},
		{"JSON default", `[{"name":"onesagent"}]`, "unset", false, false},
		{"explicit enable", `[{"name":"onesagent","allow_all_accounts":false}]`, "true", true, false},
		{"explicit disable", `[{"name":"onesagent","allow_all_accounts":true}]`, "false", false, false},
		{"missing entry", `[{"name":"other"}]`, "true", false, true},
		{"missing JSON", "", "true", false, true},
		{"false without JSON", "", "false", false, false},
		{"invalid override", `[{"name":"onesagent"}]`, "TRUE", false, true},
		{"empty override", `[{"name":"onesagent"}]`, "", false, true},
		{"unknown JSON member", `[{"name":"onesagent","allow_all_accounts_typo":true}]`, "true", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("RAILWAY_ENVIRONMENT_ID", "")
			t.Setenv("MEMBERSHIP_ENVIRONMENT", "production")
			t.Setenv("MEMBERSHIP_PARTNERS_JSON", tc.config)
			t.Setenv("MEMBERSHIP_MEDIA_USE_PROVISION_KEY", "")
			t.Setenv(override, "")
			if tc.value == "unset" {
				if err := os.Unsetenv(override); err != nil {
					t.Fatal(err)
				}
			} else {
				t.Setenv(override, tc.value)
			}
			cfg, err := configuration()
			if (err != nil) != tc.wantErr {
				t.Fatalf("unexpected configuration error: %v", err)
			}
			if err != nil {
				return
			}
			all := len(cfg.Partners) > 0 && cfg.Partners[0].AllowAllAccounts
			if all != tc.wantAll {
				t.Fatalf("got full admission %v, want %v", all, tc.wantAll)
			}
		})
	}
}
