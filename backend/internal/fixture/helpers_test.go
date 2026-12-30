package fixture

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

const createUserRPC = "demo.v1.UserService/CreateUser"

func demoRegistry(t *testing.T) *registry.Service {
	t.Helper()
	return registryFromFiles(t, map[string][]byte{
		"demo.proto": readTestdata(t, "demo.proto"),
	})
}

func registryFromFiles(t *testing.T, files map[string][]byte) *registry.Service {
	t.Helper()
	reg := registry.NewService()
	if err := reg.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("register proto: %v", err)
	}
	return reg
}

func readTestdata(t *testing.T, rel string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", filepath.FromSlash(rel)))
	if err != nil {
		t.Fatalf("read testdata %s: %v", rel, err)
	}
	return b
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

func writeManifestDir(t *testing.T, yamlBody string, payloads map[string]string) string {
	t.Helper()
	files := map[string]string{ManifestName: yamlBody}
	for k, v := range payloads {
		files[k] = v
	}
	return writeTree(t, files)
}

func mustPrepare(t *testing.T, dir string, entry Entry, opts Options) *Result {
	t.Helper()
	res, err := Prepare(demoRegistry(t), dir, entry, opts)
	if err != nil {
		t.Fatalf("Prepare: %v", err)
	}
	return res
}

func errorText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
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
