package config

import (
	"strings"
	"testing"
)

func TestLoadMediaModelPermissionsIsOptIn(t *testing.T) {
	for _, tc := range []struct {
		value string
		want  bool
	}{
		{"", false}, {"false", false}, {" true ", true}, {"1", true}, {"0", false},
	} {
		t.Run(tc.value, func(t *testing.T) {
			cfg, err := Load(testEnv(map[string]string{"RELAY_ENFORCE_MEDIA_MODEL_PERMISSIONS": tc.value}))
			if err != nil || cfg.EnforceMediaModelPermissions != tc.want {
				t.Fatalf("enforcement = %v, error = %v; want %v", cfg.EnforceMediaModelPermissions, err, tc.want)
			}
		})
	}
	if _, err := Load(testEnv(map[string]string{"RELAY_ENFORCE_MEDIA_MODEL_PERMISSIONS": "invalid"})); err == nil || !strings.Contains(err.Error(), "RELAY_ENFORCE_MEDIA_MODEL_PERMISSIONS") {
		t.Fatalf("invalid enforcement setting accepted: %v", err)
	}
}
