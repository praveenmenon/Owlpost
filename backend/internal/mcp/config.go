package mcp

import "github.com/praveenmenon/Owlpost/backend/internal/localworkspace"

// EnvConfigFromOS builds variable source config from environment and optional MCP bridge.
func EnvConfigFromOS() localworkspace.EnvConfig {
	return localworkspace.EnvConfigFromBridge(localworkspace.HomeDir())
}
