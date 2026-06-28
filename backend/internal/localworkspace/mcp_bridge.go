package localworkspace

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

const mcpBridgeFilename = "mcp-bridge.json"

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
	ptr.ActiveEnvironment = strings.TrimSpace(ptr.ActiveEnvironment)
	if ptr.UserDataDir == "" || ptr.OwnerSub == "" || ptr.ActiveEnvironment == "" {
		return nil, nil
	}
	return &ptr, nil
}

// EnvConfigFromBridge merges MCP bridge pointer with process env overrides.
// Bridge fields are used when OWLPOST_* env vars are unset so active env changes
// are picked up per call without restarting the MCP process.
func EnvConfigFromBridge(home string) EnvConfig {
	cfg := EnvConfigFromOS()
	ptr, err := LoadMCPBridge(home)
	if err != nil || ptr == nil {
		return cfg
	}
	if cfg.UserDataDir == "" {
		cfg.UserDataDir = ptr.UserDataDir
	}
	if cfg.OwnerSub == "" {
		cfg.OwnerSub = ptr.OwnerSub
	}
	if cfg.ActiveEnv == "" {
		cfg.ActiveEnv = ptr.ActiveEnvironment
	}
	return cfg
}

// EnvConfigFromOS builds variable source config from environment variables only.
func EnvConfigFromOS() EnvConfig {
	cfg := EnvConfig{
		UserDataDir: strings.TrimSpace(os.Getenv("OWLPOST_USER_DATA")),
		OwnerSub:    strings.TrimSpace(os.Getenv("OWLPOST_OWNER_SUB")),
		ActiveEnv:   strings.TrimSpace(os.Getenv("OWLPOST_ACTIVE_ENV")),
	}
	if raw := strings.TrimSpace(os.Getenv("OWLPOST_ENV_VARS")); raw != "" {
		var inline map[string]string
		if json.Unmarshal([]byte(raw), &inline) == nil {
			cfg.InlineVars = inline
		}
	}
	return cfg
}
