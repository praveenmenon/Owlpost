package cli

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
)

type inputPath struct {
	Dir     string
	Payload string // empty means every fixture in the manifest
}

func locateInput(path string) (*inputPath, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	st, err := os.Stat(abs)
	if err != nil {
		return nil, err
	}
	if st.IsDir() {
		if _, err := os.Stat(filepath.Join(abs, fixture.ManifestName)); err != nil {
			if os.IsNotExist(err) {
				return nil, fmt.Errorf("no %s in %s", fixture.ManifestName, path)
			}
			return nil, err
		}
		return &inputPath{Dir: abs}, nil
	}

	dir := filepath.Dir(abs)
	for {
		man := filepath.Join(dir, fixture.ManifestName)
		if info, err := os.Stat(man); err == nil && !info.IsDir() {
			if filepath.Base(abs) == fixture.ManifestName {
				return &inputPath{Dir: dir}, nil
			}
			rel, err := filepath.Rel(dir, abs)
			if err != nil {
				return nil, err
			}
			return &inputPath{Dir: dir, Payload: filepath.ToSlash(rel)}, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return nil, fmt.Errorf("no %s found for %s", fixture.ManifestName, path)
		}
		dir = parent
	}
}

func loadEntries(in *inputPath) (*fixture.Manifest, []fixture.Entry, error) {
	man, err := fixture.LoadManifest(in.Dir)
	if err != nil {
		return nil, nil, err
	}
	if in.Payload == "" {
		return man, man.Fixtures, nil
	}
	entry, err := man.FindEntry(in.Payload)
	if err != nil {
		return nil, nil, err
	}
	return man, []fixture.Entry{entry}, nil
}
