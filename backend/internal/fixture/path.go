package fixture

import (
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const (
	// maxManifestBytes is the largest owlpost.yaml accepted.
	maxManifestBytes = 1 << 20
	// maxPayloadBytes is the largest payload file accepted.
	maxPayloadBytes = 4 << 20
)

func readCapped(path string, max int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if st.IsDir() {
		return nil, fmt.Errorf("%s is a directory", path)
	}
	if st.Size() > max {
		return nil, fmt.Errorf("file exceeds the %d byte limit", max)
	}
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > max {
		return nil, fmt.Errorf("file exceeds the %d byte limit", max)
	}
	return data, nil
}

func validateRelativeForwardSlash(p, kind string) error {
	if p == "" {
		return fmt.Errorf("empty %s path", kind)
	}
	if strings.Contains(p, "\\") {
		return fmt.Errorf("%s path must use forward slashes: %s", kind, p)
	}
	if strings.ContainsRune(p, 0) {
		return fmt.Errorf("invalid %s path", kind)
	}
	if path.IsAbs(p) || filepath.IsAbs(p) {
		return fmt.Errorf("absolute %s path not allowed: %s", kind, p)
	}
	return nil
}

func cleanRelative(p string) string {
	return path.Clean(strings.TrimSpace(p))
}

// CleanPayloadPath validates a fixture payload path and returns the cleaned
// relative form used as the fixture identity.
func CleanPayloadPath(rel string) (string, error) {
	trimmed := strings.TrimSpace(rel)
	if err := validateRelativeForwardSlash(trimmed, "payload"); err != nil {
		return "", err
	}
	cleaned := cleanRelative(trimmed)
	if err := validateRelativeForwardSlash(cleaned, "payload"); err != nil {
		return "", err
	}
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("payload path %q is outside the fixture directory", rel)
	}
	return cleaned, nil
}

// ValidateProtoPath checks a protoPaths entry: relative, forward slashes.
func ValidateProtoPath(p string) error {
	return validateRelativeForwardSlash(strings.TrimSpace(p), "proto")
}

// resolvePayloadPath returns the real path of a payload that is inside dir
// after resolving symlinks. rel must be a relative forward-slash path.
func resolvePayloadPath(dir, rel string) (string, error) {
	trimmed := strings.TrimSpace(rel)
	if err := validateRelativeForwardSlash(trimmed, "payload"); err != nil {
		return "", err
	}
	cleaned := cleanRelative(trimmed)
	if err := validateRelativeForwardSlash(cleaned, "payload"); err != nil {
		return "", err
	}
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("payload path %q is outside the fixture directory", rel)
	}

	absDir, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	realDir, err := filepath.EvalSymlinks(absDir)
	if err != nil {
		return "", fmt.Errorf("fixture directory: %w", err)
	}
	st, err := os.Stat(realDir)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fmt.Errorf("fixture path is not a directory")
	}

	joined := filepath.Join(realDir, filepath.FromSlash(cleaned))
	joined = filepath.Clean(joined)
	if err := insideDir(realDir, joined); err != nil {
		return "", fmt.Errorf("payload path %q is outside the fixture directory", rel)
	}

	info, err := os.Lstat(joined)
	if err != nil {
		if os.IsNotExist(err) {
			return "", fmt.Errorf("payload not found: %s", rel)
		}
		return "", err
	}
	if info.IsDir() {
		return "", fmt.Errorf("payload path is a directory: %s", rel)
	}

	realFile, err := filepath.EvalSymlinks(joined)
	if err != nil {
		return "", err
	}
	if err := insideDir(realDir, realFile); err != nil {
		return "", fmt.Errorf("payload path %q is outside the fixture directory", rel)
	}
	st, err = os.Stat(realFile)
	if err != nil {
		return "", err
	}
	if st.IsDir() {
		return "", fmt.Errorf("payload path is a directory: %s", rel)
	}
	return realFile, nil
}

func insideDir(dir, target string) error {
	rel, err := filepath.Rel(dir, target)
	if err != nil {
		return err
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return fmt.Errorf("outside")
	}
	return nil
}

func realDir(dir string) (string, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fmt.Errorf("fixture path is not a directory")
	}
	return real, nil
}
