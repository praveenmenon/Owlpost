package main

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/cli"
)

// invokedAsCLI reports whether this process should run the fixture CLI.
// The bundled binary is owlpost-sidecar; a symlink or copy named owlpost hands off.
func invokedAsCLI(arg0 string) bool {
	normalized := strings.ReplaceAll(arg0, "\\", "/")
	base := strings.ToLower(filepath.Base(normalized))
	base = strings.TrimSuffix(base, ".exe")
	return base == "owlpost"
}

// maybeRunCLI hands off to the fixture CLI before logging, flags, or MCP.
// It does not return when argv[0] is owlpost.
func maybeRunCLI() {
	if !invokedAsCLI(os.Args[0]) {
		return
	}
	os.Exit(cli.Main(os.Args[1:], os.Stdout, os.Stderr, os.Environ()))
}
