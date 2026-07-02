package localworkspace

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const defaultHome = "OwlPost"

// HomeDir returns OWLPOST_HOME or ~/OwlPost.
func HomeDir() string {
	if v := strings.TrimSpace(os.Getenv("OWLPOST_HOME")); v != "" {
		return v
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(".", defaultHome)
	}
	return filepath.Join(home, defaultHome)
}

func collectionsDir(home string) string {
	return filepath.Join(home, "collections")
}

func globalProtosDir(home string) string {
	return filepath.Join(home, "protos", "global")
}

func collectionProtosDir(home, collectionID string) (string, error) {
	safe, err := sanitizeCollectionID(collectionID)
	if err != nil {
		return "", err
	}
	return filepath.Join(collectionsDir(home), safe, "protos"), nil
}

func sanitizeCollectionID(id string) (string, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return "", fmt.Errorf("collection id is required")
	}
	if strings.Contains(id, "\x00") || strings.Contains(id, "/") || strings.Contains(id, "\\") || id == "." || id == ".." {
		return "", fmt.Errorf("invalid collection id for path")
	}
	return id, nil
}
