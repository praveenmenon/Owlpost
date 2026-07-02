package localworkspace_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
)

func TestLoadMCPBridge_Present(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	ptr := localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          "guest:test-install",
		ActiveEnvironment: "staging",
		UpdatedAt:         "2026-01-01T00:00:00Z",
	}
	writeMCPBridge(t, home, ptr)

	got, err := localworkspace.LoadMCPBridge(home)
	if err != nil {
		t.Fatalf("LoadMCPBridge: %v", err)
	}
	if got == nil || got.ActiveEnvironment != "staging" || got.OwnerSub != "guest:test-install" {
		t.Fatalf("bridge: %#v", got)
	}
}

func TestLoadMCPBridge_InvalidJSON(t *testing.T) {
	home := t.TempDir()
	if err := os.WriteFile(filepath.Join(home, "mcp-bridge.json"), []byte("{not json"), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := localworkspace.LoadMCPBridge(home)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != nil {
		t.Fatalf("expected nil bridge on invalid json, got %#v", got)
	}
}

func TestLoadMCPBridge_RejectsTraversalEnvName(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	for _, envName := range []string{"../escape", "..\\escape", "foo/../bar", ".."} {
		writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
			Version:           1,
			UserDataDir:       userData,
			OwnerSub:          "guest:test",
			ActiveEnvironment: envName,
		})
		got, err := localworkspace.LoadMCPBridge(home)
		if err != nil {
			t.Fatalf("LoadMCPBridge(%q): %v", envName, err)
		}
		if got != nil {
			t.Fatalf("expected nil bridge for env %q, got %#v", envName, got)
		}
	}
}

func TestResolveOrAsk_CraftedBridgeCannotReadOutsideSecretsDir(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	ownerSub := "guest:bridge-test"
	escapeEnv := "../../../sneaky"

	// Plant secrets outside the per-user environments directory.
	outsideDir := filepath.Join(userData, "secrets", "environments")
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatal(err)
	}
	outsidePath := filepath.Join(outsideDir, "sneaky.json")
	outsidePayload := map[string]any{
		"variables": map[string]string{"token": "stolen"},
		"updatedAt": "2026-01-01T00:00:00Z",
	}
	b, err := json.Marshal(outsidePayload)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(outsidePath, b, 0o600); err != nil {
		t.Fatal(err)
	}

	writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          ownerSub,
		ActiveEnvironment: escapeEnv,
	})

	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{ID: "r1", URL: "{{token}}/api"}
	cfg := localworkspace.EnvConfigFromBridge(home)
	res := localworkspace.ResolveOrAsk(col, req, cfg)
	if len(res.RequiredInputs) != 1 || res.RequiredInputs[0].Name != "token" {
		t.Fatalf("expected unresolved token, got %#v", res.RequiredInputs)
	}
	if res.DiskResolved["token"] != "" {
		t.Fatalf("must not load secrets via path traversal, got %#v", res.DiskResolved)
	}
}

func TestEnvConfigFromBridge_MergesPointer(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          "guest:abc",
		ActiveEnvironment: "local offline",
	})

	cfg := localworkspace.EnvConfigFromBridge(home)
	if cfg.UserDataDir != userData || cfg.OwnerSub != "guest:abc" || cfg.ActiveEnv != "local offline" {
		t.Fatalf("cfg: %#v", cfg)
	}
}

func TestResolveOrAsk_BridgePresent_Resolves(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	ownerSub := "guest:bridge-test"
	envName := "staging"

	writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          ownerSub,
		ActiveEnvironment: envName,
	})
	writeBridgeEnvSnapshot(t, home, envName, map[string]string{
		"baseUrl": "https://staging.example.com",
		"GRPC":    "tunnel.example.com:443",
	})

	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:  "r1",
		URL: "{{baseUrl}}/api/health",
	}
	cfg := localworkspace.EnvConfigFromBridge(home)
	res := localworkspace.ResolveOrAsk(col, req, cfg)
	if len(res.RequiredInputs) != 0 {
		t.Fatalf("expected no required inputs, got %#v", res.RequiredInputs)
	}
	if res.DiskResolved["baseUrl"] != "https://staging.example.com" {
		t.Fatalf("disk resolved: %#v", res.DiskResolved)
	}
}

func TestResolveOrAsk_BridgeAbsent_FallsBackToAsk(t *testing.T) {
	home := t.TempDir()
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{ID: "r1", URL: "{{host}}/api"}
	cfg := localworkspace.EnvConfigFromBridge(home)
	res := localworkspace.ResolveOrAsk(col, req, cfg)
	if len(res.RequiredInputs) != 1 || res.RequiredInputs[0].Name != "host" {
		t.Fatalf("required: %#v", res.RequiredInputs)
	}
}

func TestResolveOrAsk_BridgeStaleVar_StillAsks(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	ownerSub := "guest:partial"
	envName := "dev"

	writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          ownerSub,
		ActiveEnvironment: envName,
	})
	writeBridgeEnvSnapshot(t, home, envName, map[string]string{
		"host": "api.example.com",
	})

	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{ID: "r1", URL: "{{host}}:{{port}}/api"}
	cfg := localworkspace.EnvConfigFromBridge(home)
	res := localworkspace.ResolveOrAsk(col, req, cfg)
	if len(res.RequiredInputs) != 1 || res.RequiredInputs[0].Name != "port" {
		t.Fatalf("required: %#v", res.RequiredInputs)
	}
	if res.DiskResolved["host"] != "api.example.com" {
		t.Fatalf("disk resolved: %#v", res.DiskResolved)
	}
}

func TestResolveOrAsk_StaleBridgeSnapshot_DoesNotOverrideNewerSecrets(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	ownerSub := "guest:bridge-test"
	envName := "staging"

	writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          ownerSub,
		ActiveEnvironment: envName,
	})
	writeBridgeEnvSnapshotWithUpdatedAt(t, home, envName, map[string]string{
		"apiKey": "stale-from-snapshot",
	}, "2026-01-01T00:00:00.000Z")
	writeEnvSnapshotWithUpdatedAt(t, userData, ownerSub, envName, map[string]string{
		"apiKey": "fresh-from-secrets",
	}, "2026-06-01T00:00:00.000Z")

	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:      "r1",
		Headers: []localworkspace.HeaderKV{{Key: "Authorization", Value: "Bearer {{apiKey}}"}},
		URL:     "https://api.example.com",
	}
	cfg := localworkspace.EnvConfigFromBridge(home)
	res := localworkspace.ResolveOrAsk(col, req, cfg)
	if len(res.RequiredInputs) != 0 {
		t.Fatalf("expected no required inputs, got %#v", res.RequiredInputs)
	}
	if res.DiskResolved["apiKey"] != "fresh-from-secrets" {
		t.Fatalf("expected newer on-disk secrets to win, got %#v", res.DiskResolved)
	}
}

func TestResolveOrAsk_FresherBridgeSnapshot_OverridesOlderSecrets(t *testing.T) {
	home := t.TempDir()
	userData := t.TempDir()
	ownerSub := "guest:bridge-test"
	envName := "staging"

	writeMCPBridge(t, home, localworkspace.MCPBridgePointer{
		Version:           1,
		UserDataDir:       userData,
		OwnerSub:          ownerSub,
		ActiveEnvironment: envName,
	})
	writeBridgeEnvSnapshotWithUpdatedAt(t, home, envName, map[string]string{
		"apiKey": "fresh-from-snapshot",
	}, "2026-06-01T00:00:00.000Z")
	writeEnvSnapshotWithUpdatedAt(t, userData, ownerSub, envName, map[string]string{
		"apiKey": "stale-from-secrets",
	}, "2026-01-01T00:00:00.000Z")

	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:      "r1",
		Headers: []localworkspace.HeaderKV{{Key: "Authorization", Value: "Bearer {{apiKey}}"}},
		URL:     "https://api.example.com",
	}
	cfg := localworkspace.EnvConfigFromBridge(home)
	res := localworkspace.ResolveOrAsk(col, req, cfg)
	if res.DiskResolved["apiKey"] != "fresh-from-snapshot" {
		t.Fatalf("expected fresher snapshot to win, got %#v", res.DiskResolved)
	}
}

func writeMCPBridge(t *testing.T, home string, ptr localworkspace.MCPBridgePointer) {
	t.Helper()
	b, err := json.Marshal(ptr)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, "mcp-bridge.json"), b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func writeBridgeEnvSnapshot(t *testing.T, home, envName string, variables map[string]string) {
	writeBridgeEnvSnapshotWithUpdatedAt(t, home, envName, variables, "2026-01-01T00:00:00Z")
}

func writeBridgeEnvSnapshotWithUpdatedAt(t *testing.T, home, envName string, variables map[string]string, updatedAt string) {
	t.Helper()
	payload := map[string]any{
		"version":           1,
		"activeEnvironment": envName,
		"variables":         variables,
		"updatedAt":         updatedAt,
	}
	b, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(home, "mcp-env-snapshot.json")
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func writeEnvSnapshot(t *testing.T, userDataDir, ownerSub, envName string, variables map[string]string) {
	writeEnvSnapshotWithUpdatedAt(t, userDataDir, ownerSub, envName, variables, "2026-01-01T00:00:00Z")
}

func writeEnvSnapshotWithUpdatedAt(t *testing.T, userDataDir, ownerSub, envName string, variables map[string]string, updatedAt string) {
	t.Helper()
	hash := hashOwnerSubForTest(ownerSub)
	dir := filepath.Join(userDataDir, "secrets", "environments", hash)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	payload := map[string]any{
		"variables": variables,
		"updatedAt": updatedAt,
	}
	b, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, envName+".json")
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func hashOwnerSubForTest(ownerSub string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(ownerSub)))
	return hex.EncodeToString(sum[:])[:16]
}
