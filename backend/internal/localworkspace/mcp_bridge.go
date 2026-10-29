package localworkspace

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const mcpBridgeFilename = "mcp-bridge.json"
const mcpEnvSnapshotFilename = "mcp-env-snapshot.json"

// MCPBridgePointer is metadata written by the desktop app for headless MCP sidecar.
type MCPBridgePointer struct {
	Version           int    `json:"version"`
	UserDataDir       string `json:"userDataDir"`
	OwnerSub          string `json:"ownerSub"`
	ActiveEnvironment string `json:"activeEnvironment"`
	UpdatedAt         string `json:"updatedAt,omitempty"`
}

func mcpBridgePath(home string) string {
	return filepath.Join(home, mcpBridgeFilename)
}

// MCPEnvSnapshot is the active-environment variable snapshot for headless MCP.
type MCPEnvSnapshot struct {
	Version           int               `json:"version"`
	ActiveEnvironment string            `json:"activeEnvironment"`
	Variables         map[string]string `json:"variables"`
	UpdatedAt         string            `json:"updatedAt,omitempty"`
}

func mcpEnvSnapshotPath(home string) string {
	return filepath.Join(home, mcpEnvSnapshotFilename)
}

// LoadMCPEnvSnapshot reads ~/OwlPost/mcp-env-snapshot.json when present.
func LoadMCPEnvSnapshot(home string) (*MCPEnvSnapshot, error) {
	home = strings.TrimSpace(home)
	if home == "" {
		return nil, nil
	}
	data, err := os.ReadFile(mcpEnvSnapshotPath(home))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var snap MCPEnvSnapshot
	if err := json.Unmarshal(data, &snap); err != nil {
		return nil, nil
	}
	if snap.Version != 1 {
		return nil, nil
	}
	activeEnv, err := sanitizeEnvironmentName(snap.ActiveEnvironment)
	if err != nil {
		return nil, nil
	}
	snap.ActiveEnvironment = activeEnv
	if len(snap.Variables) == 0 {
		return nil, nil
	}
	return &snap, nil
}

// LoadMCPBridge reads ~/OwlPost/mcp-bridge.json when present.
func LoadMCPBridge(home string) (*MCPBridgePointer, error) {
	home = strings.TrimSpace(home)
	if home == "" {
		return nil, nil
	}
	data, err := os.ReadFile(mcpBridgePath(home))
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var ptr MCPBridgePointer
	if err := json.Unmarshal(data, &ptr); err != nil {
		return nil, nil
	}
	if ptr.Version != 1 {
		return nil, nil
	}
	ptr.UserDataDir = strings.TrimSpace(ptr.UserDataDir)
	ptr.OwnerSub = strings.TrimSpace(ptr.OwnerSub)
	activeEnv, err := sanitizeEnvironmentName(ptr.ActiveEnvironment)
	if err != nil {
		return nil, nil
	}
	ptr.ActiveEnvironment = activeEnv
	if ptr.UserDataDir == "" || ptr.OwnerSub == "" {
		return nil, nil
	}
	return &ptr, nil
}

// EnvConfigFromBridge merges MCP bridge pointer with process env overrides.
// Bridge fields are used when OWLPOST_* env vars are unset so active env changes
// are picked up per call without restarting the MCP process.
func EnvConfigFromBridge(home string) EnvConfig {
	cfg := EnvConfigFromOS()
	cfg.Home = home
	ptr, err := LoadMCPBridge(home)
	if err == nil && ptr != nil {
		if cfg.UserDataDir == "" {
			cfg.UserDataDir = ptr.UserDataDir
		}
		if cfg.OwnerSub == "" {
			cfg.OwnerSub = ptr.OwnerSub
		}
		if cfg.ActiveEnv == "" {
			cfg.ActiveEnv = ptr.ActiveEnvironment
		}
	}
	if snap, err := LoadMCPEnvSnapshot(home); err == nil && snap != nil {
		if cfg.ActiveEnv == "" || snap.ActiveEnvironment == cfg.ActiveEnv {
			cfg.BridgeVars = snap.Variables
			cfg.BridgeVarsUpdatedAt = snap.UpdatedAt
			if cfg.ActiveEnv == "" {
				cfg.ActiveEnv = snap.ActiveEnvironment
			}
		}
	}
	return cfg
}

// EnvConfigFromOS builds variable source config from environment variables only.
func EnvConfigFromOS() EnvConfig {
	cfg := EnvConfig{
		UserDataDir: strings.TrimSpace(os.Getenv("OWLPOST_USER_DATA")),
		OwnerSub:    strings.TrimSpace(os.Getenv("OWLPOST_OWNER_SUB")),
	}
	if activeEnv, err := sanitizeEnvironmentName(os.Getenv("OWLPOST_ACTIVE_ENV")); err == nil {
		cfg.ActiveEnv = activeEnv
	}
	if raw := strings.TrimSpace(os.Getenv("OWLPOST_ENV_VARS")); raw != "" {
		var inline map[string]string
		if json.Unmarshal([]byte(raw), &inline) == nil {
			cfg.InlineVars = inline
		}
	}
	return cfg
}
