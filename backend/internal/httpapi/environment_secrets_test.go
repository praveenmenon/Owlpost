package httpapi

import "testing"

func TestMatchesSecretPattern(t *testing.T) {
	t.Parallel()
	if !matchesSecretPattern("API_KEY") {
		t.Fatal("expected API_KEY to match")
	}
	if matchesSecretPattern("BASE_URL") {
		t.Fatal("expected BASE_URL not to match")
	}
}

func TestStripSecretValues(t *testing.T) {
	t.Parallel()
	vars := map[string]string{
		"BASE_URL": "https://example.com",
		"API_KEY":  "secret",
	}
	secretKeys := []string{"API_KEY"}
	stripped := stripSecretValues(vars, secretKeys, nil)
	if stripped["BASE_URL"] != "https://example.com" {
		t.Fatalf("expected BASE_URL preserved, got %q", stripped["BASE_URL"])
	}
	if _, ok := stripped["API_KEY"]; ok {
		t.Fatal("expected API_KEY stripped from cloud payload")
	}
}

func TestNormalizeSecretKeys(t *testing.T) {
	t.Parallel()
	keys := normalizeSecretKeys(nil, map[string]string{"API_KEY": "x", "BASE_URL": "y"}, nil)
	if len(keys) != 1 || keys[0] != "API_KEY" {
		t.Fatalf("expected [API_KEY], got %v", keys)
	}
}
