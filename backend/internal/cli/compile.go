package cli

import (
	"bytes"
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

var protoImportRe = regexp.MustCompile(`\bimport\s+(?:public\s+|weak\s+)?"([^"]+)"\s*;`)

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
		if err := collectProtos(p, man.Dir, files); err != nil {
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

func collectProtos(root, manDir string, into map[string][]byte) error {
	st, err := os.Stat(root)
	if err != nil {
		return err
	}
	if !st.IsDir() {
		if !strings.HasSuffix(root, ".proto") {
			return fmt.Errorf("not a .proto file")
		}
		return collectFileAndImports(root, manDir, into)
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

func collectFileAndImports(file, manDir string, into map[string][]byte) error {
	roots := importSearchRoots(filepath.Dir(file), manDir)
	key, already := listedFileKey(file, roots, into)
	if already {
		return nil
	}
	return followImports(file, key, roots, into)
}

func importSearchRoots(fileDir, manDir string) []string {
	limit := filepath.Clean(filepath.Dir(manDir))
	cur := filepath.Clean(fileDir)
	var roots []string
	for i := 0; i < 32; i++ {
		roots = append(roots, cur)
		if cur == limit {
			break
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		if rel, err := filepath.Rel(limit, parent); err != nil || strings.HasPrefix(rel, "..") {
			break
		}
		cur = parent
	}
	return roots
}

func listedFileKey(file string, roots []string, into map[string][]byte) (string, bool) {
	content, err := os.ReadFile(file)
	if err != nil {
		return filepath.ToSlash(filepath.Base(file)), false
	}
	for i := len(roots) - 1; i >= 0; i-- {
		rel, err := filepath.Rel(roots[i], file)
		if err != nil || strings.HasPrefix(rel, "..") {
			continue
		}
		key := filepath.ToSlash(rel)
		if prev, ok := into[key]; ok {
			if bytes.Equal(prev, content) {
				return key, true
			}
			continue
		}
		return key, false
	}
	key := filepath.ToSlash(filepath.Base(file))
	if prev, ok := into[key]; ok && bytes.Equal(prev, content) {
		return key, true
	}
	if _, ok := into[key]; !ok {
		return key, false
	}
	for n := 1; n < 1000; n++ {
		k := filepath.ToSlash(filepath.Join(filepath.Base(filepath.Dir(file)), fmt.Sprintf("%d", n), filepath.Base(file)))
		if _, ok := into[k]; !ok {
			return k, false
		}
	}
	return key, true
}

func followImports(file, key string, roots []string, into map[string][]byte) error {
	key = filepath.ToSlash(key)
	if key == "" || strings.HasPrefix(key, "google/protobuf/") {
		return nil
	}
	if _, exists := into[key]; exists {
		return nil
	}
	if err := addProtoFile(key, file, into); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, imp := range protoImports(into[key]) {
		if strings.HasPrefix(imp, "google/protobuf/") {
			continue
		}
		resolved := resolveImport(imp, roots)
		if resolved == "" {
			continue
		}
		if err := followImports(resolved, imp, roots, into); err != nil {
			return err
		}
	}
	return nil
}

func resolveImport(imp string, roots []string) string {
	imp = filepath.ToSlash(imp)
	if imp == "" || strings.Contains(imp, "..") {
		return ""
	}
	for _, root := range roots {
		p := filepath.Clean(filepath.Join(root, filepath.FromSlash(imp)))
		if rel, err := filepath.Rel(root, p); err != nil || strings.HasPrefix(rel, "..") {
			continue
		}
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

func protoImports(src []byte) []string {
	src = stripProtoComments(src)
	matches := protoImportRe.FindAllSubmatch(src, -1)
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			out = append(out, string(m[1]))
		}
	}
	return out
}

func stripProtoComments(src []byte) []byte {
	var b strings.Builder
	b.Grow(len(src))
	i := 0
	for i < len(src) {
		if src[i] == '"' {
			b.WriteByte(src[i])
			i++
			for i < len(src) {
				b.WriteByte(src[i])
				if src[i] == '\\' && i+1 < len(src) {
					i++
					b.WriteByte(src[i])
					i++
					continue
				}
				if src[i] == '"' {
					i++
					break
				}
				i++
			}
			continue
		}
		if src[i] == '/' && i+1 < len(src) && src[i+1] == '/' {
			i += 2
			for i < len(src) && src[i] != '\n' {
				i++
			}
			continue
		}
		if src[i] == '/' && i+1 < len(src) && src[i+1] == '*' {
			i += 2
			for i+1 < len(src) && !(src[i] == '*' && src[i+1] == '/') {
				i++
			}
			if i+1 < len(src) {
				i += 2
			} else {
				i = len(src)
			}
			b.WriteByte(' ')
			continue
		}
		b.WriteByte(src[i])
		i++
	}
	return []byte(b.String())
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
