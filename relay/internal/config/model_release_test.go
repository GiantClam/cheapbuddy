package config

import (
	"os"
	"strings"
	"testing"
)

func TestDeploymentExampleEnablesNanoBanana3WithoutMediaGPTModels(t *testing.T) {
	data, err := os.ReadFile("../../.env.example")
	if err != nil {
		t.Fatal(err)
	}
	values := map[string]string{}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if ok {
			values[key] = strings.Trim(value, "\"")
		}
	}
	values["RELAY_MODEL_ALIASES_FILE"] = ""
	cfg, err := Load(func(key string) string { return values[key] })
	if err != nil {
		t.Fatal(err)
	}
	const model = "gemini-nano-banana-3"
	if _, ok := cfg.VerifiedMediaModels[model]; !ok {
		t.Fatal("deployment example omitted Nano Banana 3 verification")
	}
	if _, ok := cfg.VisibleMediaModels[model]; !ok {
		t.Error("deployment example hid Nano Banana 3")
	}
	if cfg.ReservationQuotaByModel[model] <= 0 || cfg.MediaMultiplierByModel[model] <= 0 || cfg.MediaBillingModeByModel[model] != "paid" {
		t.Error("deployment example omitted explicit image reservation, multiplier, or billing mode")
	}
	for _, id := range []string{"gpt-6-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra"} {
		if _, ok := cfg.VerifiedMediaModels[id]; ok {
			t.Errorf("text model %q entered the media allowlist", id)
		}
	}
}
