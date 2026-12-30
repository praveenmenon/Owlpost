package cli

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/rs/zerolog"
)

var protoImportRe = regexp.MustCompile(`(?m)^\s*import\s+(?:public\s+|weak\s+)?"([^"]+)"\s*;`)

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
		return collectFileAndImports(root, into)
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

func collectFileAndImports(file string, into map[string][]byte) error {
	return addImportedProto(filepath.Dir(file), filepath.Base(file), into, map[string]struct{}{})
}

func addImportedProto(includeDir, rel string, into map[string][]byte, seen map[string]struct{}) error {
	rel = filepath.ToSlash(rel)
	if rel == "" || strings.HasPrefix(rel, "google/protobuf/") {
		return nil
	}
	if _, ok := seen[rel]; ok {
		return nil
	}
	seen[rel] = struct{}{}

	path := filepath.Clean(filepath.Join(includeDir, filepath.FromSlash(rel)))
	fromInc, err := filepath.Rel(includeDir, path)
	if err != nil || strings.HasPrefix(fromInc, "..") {
		return nil
	}
	if err := addProtoFile(rel, path, into); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, imp := range protoImports(into[rel]) {
		if err := addImportedProto(includeDir, imp, into, seen); err != nil {
			return err
		}
	}
	return nil
}

func protoImports(src []byte) []string {
	matches := protoImportRe.FindAllSubmatch(src, -1)
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			out = append(out, string(m[1]))
		}
	}
	return out
}

func addProtoFile(key, path string, into map[string][]byte) error {
	if _, ok := into[key]; ok {
		return nil
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	into[key] = content
	return nil
}

func newRunner(reg *registry.Service) *runner.Service {
	svc := runner.NewService(reg)
	svc.SetLogger(zerolog.Nop())
	return svc
}
