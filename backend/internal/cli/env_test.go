package cli

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveTargetPrecedence(t *testing.T) {
	t.Parallel()
	got, err := resolveTarget("https://flag.example:443", "https://file.example:443", []string{"OWLPOST_TARGET=https://env.example:443"})
	if err != nil {
		t.Fatal(err)
	}
	if got != "https://flag.example:443" {
		t.Fatalf("got %s, want flag", got)
	}

	got, err = resolveTarget("", "https://file.example:443", []string{"OWLPOST_TARGET=https://env.example:443"})
	if err != nil {
		t.Fatal(err)
	}
	if got != "https://env.example:443" {
		t.Fatalf("got %s, want OWLPOST_TARGET", got)
	}

	got, err = resolveTarget("", "https://file.example:443", nil)
	if err != nil {
		t.Fatal(err)
	}
	if got != "https://file.example:443" {
		t.Fatalf("got %s, want env-file", got)
	}
}

func TestResolveTargetRequiresScheme(t *testing.T) {
	t.Parallel()
	if _, err := resolveTarget("orders.internal:443", "", nil); err == nil {
		t.Fatal("expected scheme error")
	}
	if _, err := resolveTarget("", "", nil); err == nil {
		t.Fatal("expected required error")
	}
}

func TestLoadEnvFileLocalOverlayAndTarget(t *testing.T) {
	dir := t.TempDir()
	public := filepath.Join(dir, "staging.env.yml")
	local := filepath.Join(dir, "staging.env.local.yml")
	if err := os.WriteFile(public, []byte("name: staging\ntarget: https://from-file.example:443\nvariables:\n  A: file\n  B: file\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(local, []byte("target: https://from-local.example:443\nvariables:\n  B: local\n  C: secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	loaded, err := loadEnvFile(public)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Target != "https://from-local.example:443" {
		t.Fatalf("target=%s", loaded.Target)
	}
	if loaded.Vars["A"] != "file" || loaded.Vars["B"] != "local" || loaded.Vars["C"] != "secret" {
		t.Fatalf("vars=%v", loaded.Vars)
	}
}

func TestLoadEnvFileRejectsUnknownKeys(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "env.yml")
	if err := os.WriteFile(p, []byte("name: x\nunknown: yes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadEnvFile(p); err == nil {
		t.Fatal("expected unknown field error")
	}
}

func TestVarPrecedence(t *testing.T) {
	file := map[string]string{"A": "file", "B": "file", "C": "file"}
	process := map[string]string{"B": "env", "C": "env"}
	flags := map[string]string{"C": "flag"}
	got := mergeVars(file, process, flags)
	if got["A"] != "file" || got["B"] != "env" || got["C"] != "flag" {
		t.Fatalf("got %v", got)
	}
}

func TestProcessVarsOnlyPrefixed(t *testing.T) {
	got := processVars([]string{
		"API_TOKEN=unprefixed",
		"OWLPOST_VAR_API_TOKEN=" + testCanary,
		"OWLPOST_TARGET=https://x.example:443",
		"OWLPOST_VAR_=empty-name",
	})
	if got["API_TOKEN"] != testCanary {
		t.Fatalf("got %v", got)
	}
	if _, ok := got[""]; ok {
		t.Fatal("empty name should be skipped")
	}
	if len(got) != 1 {
		t.Fatalf("got %v", got)
	}
}

func TestPinnedTargetWinsOverEnvFile(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"1"}`})
	envPath := filepath.Join(fixtures, "staging.env.yml")
	if err := os.WriteFile(envPath, []byte("target: https://from-file.example:443\nvariables:\n  X: 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures,
		"--env-file", envPath,
		"--target", "http://127.0.0.1:1",
		"--timeout", "1s",
		"--output", "json",
	}, []string{"OWLPOST_TARGET=https://from-process.example:443"})
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "gRPC dial failed")
	requireNotContains(t, stdout+stderr, "from-file.example")
	requireNotContains(t, stdout+stderr, "from-process.example")
}
