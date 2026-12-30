package cli

import (
	"fmt"
	"os"
	"path/filepath"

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
	resolved := make([]string, 0, len(man.ProtoPaths))
	for i, rel := range man.ProtoPaths {
		p := filepath.FromSlash(rel)
		if !filepath.IsAbs(p) {
			p = filepath.Join(man.Dir, p)
		}
		p = filepath.Clean(p)
		if _, err := os.Stat(p); err != nil {
			return nil, fmt.Errorf("protoPaths[%d] %s: %w", i, rel, err)
		}
		resolved = append(resolved, p)
	}
	reg := registry.NewService()
	reg.SetLogger(zerolog.Nop())
	for i, p := range resolved {
		if err := reg.RegisterRoot(p, resolved); err != nil {
			return nil, fmt.Errorf("compile protoPaths[%d] %s: %w", i, man.ProtoPaths[i], err)
		}
	}
	return reg, nil
}

func newRunner(reg *registry.Service) *runner.Service {
	svc := runner.NewService(reg)
	svc.SetLogger(zerolog.Nop())
	return svc
}
