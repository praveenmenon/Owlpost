package cli

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	testCanary     = "owlpost-canary-s3cret-value-9f3a"
	demoGetUserRPC = "demo.v1.UserService/GetUser"
	demoCreateRPC  = "demo.v1.UserService/CreateUser"
)

func demoProto(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "demo.proto"))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func writeTree(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := t.TempDir()
	for rel, body := range files {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func writeFixtureDir(t *testing.T, proto, manifest string, payloads map[string]string) (root, fixtures string) {
	t.Helper()
	files := map[string]string{
		"proto/demo.proto":      proto,
		"fixtures/owlpost.yaml": manifest,
	}
	for name, body := range payloads {
		files["fixtures/"+name] = body
	}
	root = writeTree(t, files)
	return root, filepath.Join(root, "fixtures")
}

func defaultManifest() string {
	return `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`
}

func twoFixtureManifest() string {
	return `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
  - payload: create-user.json
    rpc: demo.v1.UserService/CreateUser
`
}

func execCLI(t *testing.T, ctx context.Context, args []string, environ []string) (stdout, stderr string, code int) {
	t.Helper()
	if ctx == nil {
		ctx = context.Background()
	}
	var out, errBuf bytes.Buffer
	code = Execute(ctx, args, &out, &errBuf, environ)
	return out.String(), errBuf.String(), code
}

func requireContains(t *testing.T, got, want string) {
	t.Helper()
	if !strings.Contains(got, want) {
		t.Fatalf("got %q, want substring %q", got, want)
	}
}

func requireNotContains(t *testing.T, got, banned string) {
	t.Helper()
	if strings.Contains(got, banned) {
		t.Fatalf("got %q, must not contain %q", got, banned)
	}
}
