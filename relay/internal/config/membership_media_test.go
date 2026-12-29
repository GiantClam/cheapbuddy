package config

import (
	"strings"
	"testing"
)

func TestLoadMembershipMediaDefaultsAndPair(t *testing.T) {
	const base = "http://membership.railway.internal:8080"
	for _, tc := range []struct{ url, token, wantURL, wantToken string }{
		{"", "", "", ""},
		{"  ", "  ", "", ""},
		{" " + base + "/ ", " fixture-token ", base, "fixture-token"},
	} {
		cfg, err := Load(testEnv(map[string]string{"RELAY_MEMBERSHIP_INTERNAL_URL": tc.url, "RELAY_MEMBERSHIP_MEDIA_TOKEN": tc.token}))
		if err != nil || cfg.MembershipInternalURL != tc.wantURL || cfg.MembershipMediaToken != tc.wantToken || cfg.EnforceMediaModelPermissions {
			t.Fatalf("incorrect membership configuration: %v", err)
		}
	}
}

func TestLoadMembershipMediaRejectsPartialConfiguration(t *testing.T) {
	const urlEnv, tokenEnv = "RELAY_MEMBERSHIP_INTERNAL_URL", "RELAY_MEMBERSHIP_MEDIA_TOKEN"
	for _, settings := range []map[string]string{
		{urlEnv: "http://membership.railway.internal:8080", tokenEnv: "   "},
		{urlEnv: "   ", tokenEnv: "fixture-token"},
	} {
		_, err := Load(testEnv(settings))
		if err == nil || !strings.Contains(err.Error(), urlEnv) || !strings.Contains(err.Error(), tokenEnv) {
			t.Fatalf("partial membership configuration returned %v", err)
		}
	}
}

func TestLoadMembershipMediaRejectsInvalidBaseURL(t *testing.T) {
	for _, base := range []string{"membership.railway.internal", "http://", "ftp://membership.railway.internal", "http://user:password@membership.railway.internal", "http://membership.railway.internal?mode=test", "http://membership.railway.internal#fragment", "http://membership.railway.internal/other-path"} {
		t.Run(base, func(t *testing.T) {
			_, err := Load(testEnv(map[string]string{"RELAY_MEMBERSHIP_INTERNAL_URL": base, "RELAY_MEMBERSHIP_MEDIA_TOKEN": "fixture-token"}))
			if err == nil || !strings.Contains(err.Error(), "RELAY_MEMBERSHIP_INTERNAL_URL") || strings.Contains(err.Error(), base) || strings.Contains(err.Error(), "fixture-token") {
				t.Fatalf("invalid membership URL returned %v", err)
			}
		})
	}
}
