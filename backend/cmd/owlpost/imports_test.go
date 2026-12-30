package main

import (
	"os/exec"
	"strings"
	"testing"
)

func TestBinaryDoesNotImportSidecarHTTPOrMCP(t *testing.T) {
	cmd := exec.Command("go", "list", "-deps", "-f", "{{.ImportPath}}", ".")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("go list: %v\n%s", err, out)
	}
	for _, p := range strings.Split(string(out), "\n") {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if strings.Contains(p, "/internal/sidecarhttp") ||
			strings.HasSuffix(p, "/internal/mcp") ||
			strings.Contains(p, "/internal/mcp/") ||
			p == "github.com/modelcontextprotocol/go-sdk" {
			t.Errorf("cmd/owlpost depends on %s", p)
		}
	}
}
