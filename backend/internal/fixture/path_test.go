package fixture

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolvePayloadPathInside(t *testing.T) {
	dir := writeTree(t, map[string]string{
		"create-order.json":     `{}`,
		"cases/nested.json":     `{"ok":true}`,
		"cases/inner/also.json": `{}`,
	})
	for _, rel := range []string{"create-order.json", "cases/nested.json", "cases/inner/also.json"} {
		p, err := resolvePayloadPath(dir, rel)
		if err != nil {
			t.Fatalf("%s: %v", rel, err)
		}
		got, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		want, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != string(want) {
			t.Fatalf("%s: read mismatch", rel)
		}
	}
}

func TestResolvePayloadPathRejectsEscape(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "fixtures")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(root, "secret.json")
	if err := os.WriteFile(secret, []byte(`{"secret":true}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "ok.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}

	if _, err := resolvePayloadPath(dir, "../secret.json"); err == nil {
		t.Fatal("expected ../ escape to fail")
	}
	if _, err := resolvePayloadPath(dir, "/tmp/secret.json"); err == nil {
		t.Fatal("expected absolute path to fail")
	}
	if _, err := resolvePayloadPath(dir, `..\secret.json`); err == nil {
		t.Fatal("expected backslash path to fail")
	}

	outsideLink := filepath.Join(dir, "escape.json")
	if err := os.Symlink(secret, outsideLink); err != nil {
		t.Fatalf("symlink: %v", err)
	}
	if _, err := resolvePayloadPath(dir, "escape.json"); err == nil {
		t.Fatal("expected symlink-out to fail")
	}

	inner := filepath.Join(dir, "ok.json")
	insideLink := filepath.Join(dir, "alias.json")
	if err := os.Symlink(inner, insideLink); err != nil {
		t.Fatal(err)
	}
	if _, err := resolvePayloadPath(dir, "alias.json"); err != nil {
		t.Fatalf("inside symlink should be allowed: %v", err)
	}
}

func TestLoadPayloadMissingAndDirectory(t *testing.T) {
	dir := writeTree(t, map[string]string{"ok.json": `{}`})
	if err := os.Mkdir(filepath.Join(dir, "subdir"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadPayload(dir, "missing.json"); err == nil {
		t.Fatal("expected missing payload error")
	}
	if _, err := LoadPayload(dir, "subdir"); err == nil {
		t.Fatal("expected directory payload error")
	}
}

func TestReadCapped(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "f.json")
	if err := os.WriteFile(p, []byte("hello world"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := readCapped(p, 5); err == nil {
		t.Fatal("expected size error")
	}
	b, err := readCapped(p, 11)
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != "hello world" {
		t.Fatalf("got %q", b)
	}
}
