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
	writeEnvSnapshot(t, userData, ownerSub, envName, map[string]string{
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
	writeEnvSnapshot(t, userData, ownerSub, envName, map[string]string{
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

func writeEnvSnapshot(t *testing.T, userDataDir, ownerSub, envName string, variables map[string]string) {
	t.Helper()
	hash := hashOwnerSubForTest(ownerSub)
	dir := filepath.Join(userDataDir, "secrets", "environments", hash)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	payload := map[string]any{
		"variables": variables,
		"updatedAt": "2026-01-01T00:00:00Z",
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
