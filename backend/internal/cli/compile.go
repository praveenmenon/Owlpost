package cli

import (
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/rs/zerolog"
)

func compileRegistry(man *fixture.Manifest) (*registry.Service, error) {
	if man == nil {
		return nil, fmt.Errorf("nil manifest")
	}
	if len(man.ProtoPaths) == 0 {
		return nil, fmt.Errorf("%s: protoPaths is empty", fixture.ManifestName)
	}
	files := map[string][]byte{}
	for i, rel := range man.ProtoPaths {
		p := filepath.FromSlash(rel)
		if !filepath.IsAbs(p) {
			p = filepath.Join(man.Dir, p)
		}
		p = filepath.Clean(p)
		if err := collectProtos(p, files); err != nil {
			return nil, fmt.Errorf("protoPaths[%d] %s: %w", i, rel, err)
		}
	}
	if len(files) == 0 {
		return nil, fmt.Errorf("%s: no .proto files found in protoPaths", fixture.ManifestName)
	}
	reg := registry.NewService()
	reg.SetLogger(zerolog.Nop())
	if err := reg.RegisterFromVirtualFS(files); err != nil {
		return nil, fmt.Errorf("compile protoPaths: %w", err)
	}
	return reg, nil
}

func collectProtos(root string, into map[string][]byte) error {
	st, err := os.Stat(root)
	if err != nil {
		return err
	}
	if !st.IsDir() {
		if !strings.HasSuffix(root, ".proto") {
			return fmt.Errorf("not a .proto file")
		}
		// Treat the file's directory as the root so sibling imports resolve
		// the same way a directory protoPath would.
		return collectProtos(filepath.Dir(root), into)
	}
	found := 0
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !strings.HasSuffix(path, ".proto") {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		if err := addProtoFile(filepath.ToSlash(rel), path, into); err != nil {
			return err
		}
		found++
		return nil
	})
	if err != nil {
		return err
	}
	if found == 0 {
		return fmt.Errorf("no .proto files found")
	}
	return nil
}

func addProtoFile(key, path string, into map[string][]byte) error {
	content, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if prev, ok := into[key]; ok {
		if bytes.Equal(prev, content) {
			return nil
		}
		return fmt.Errorf("duplicate proto path %s with different content", key)
	}
	into[key] = content
	return nil
}

func newRunner(reg *registry.Service) *runner.Service {
	svc := runner.NewService(reg)
	svc.SetLogger(zerolog.Nop())
	return svc
}
