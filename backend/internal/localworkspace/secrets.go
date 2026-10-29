package localworkspace

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"path/filepath"
	"strings"
)

var errInvalidEnvironmentName = errors.New("invalid environment name")

// sanitizeEnvironmentName mirrors desktop/src/secrets-store.ts validation.
// The ".local" suffix is reserved: public env files are `{name}.yml` and
// secrets live in `{name}.local.yml`, so a public env named "dev.local"
// would collide with the secret companion of "dev".
func sanitizeEnvironmentName(envName string) (string, error) {
	trimmed := strings.TrimSpace(envName)
	if trimmed == "" {
		return "", errInvalidEnvironmentName
	}
	if strings.Contains(trimmed, "/") || strings.Contains(trimmed, "\\") || strings.Contains(trimmed, "..") {
		return "", errInvalidEnvironmentName
	}
	if strings.HasSuffix(trimmed, ".local") {
		return "", errInvalidEnvironmentName
	}
	return trimmed, nil
}

func environmentSecretsPath(userDataDir, ownerSub, envName string) (string, error) {
	safeName, err := sanitizeEnvironmentName(envName)
	if err != nil {
		return "", err
	}
	hash := sha256.Sum256([]byte(strings.TrimSpace(ownerSub)))
	hashHex := hex.EncodeToString(hash[:])[:16]
	return filepath.Join(userDataDir, "secrets", "environments", hashHex, safeName+".json"), nil
}
