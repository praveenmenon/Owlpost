package localworkspace

import (
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
	"strings"
)

func environmentSecretsPath(userDataDir, ownerSub, envName string) string {
	hash := sha256.Sum256([]byte(strings.TrimSpace(ownerSub)))
	hashHex := hex.EncodeToString(hash[:])[:16]
	safeName := strings.TrimSpace(envName)
	return filepath.Join(userDataDir, "secrets", "environments", hashHex, safeName+".json")
}
