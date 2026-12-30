package cli

import (
	"strings"
	"testing"
)

func TestVersionCommand(t *testing.T) {
	prev := Version
	t.Cleanup(func() { Version = prev })
	Version = "1.2.3-test"

	stdout, stderr, code := execCLI(t, nil, []string{"version"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%q", code, stderr)
	}
	if !strings.HasPrefix(stdout, "owlpost 1.2.3-test\n") {
		t.Fatalf("stdout=%q", stdout)
	}
	if stderr != "" {
		t.Fatalf("stderr=%q", stderr)
	}
}

func TestResolveVersionFallsBackToDev(t *testing.T) {
	prev := Version
	t.Cleanup(func() { Version = prev })
	Version = "dev"
	if got := resolveVersion(); got == "" {
		t.Fatal("expected a non-empty version")
	}
}
