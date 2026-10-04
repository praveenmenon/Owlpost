package httpapi

import (
	"encoding/json"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

var secretKeySuffixes = []string{
	"_KEY", "_TOKEN", "_SECRET", "_PASSWORD", "_PASS", "_CREDENTIAL", "_AUTH",
}

func matchesSecretPattern(key string) bool {
	upper := strings.ToUpper(strings.TrimSpace(key))
	if upper == "" {
		return false
	}
	for _, suffix := range secretKeySuffixes {
		if strings.HasSuffix(upper, suffix) {
			return true
		}
	}
	return false
}

func isSecretVariableKey(key string, secretKeys []string, variableMeta map[string]types.VariableMetaEntry) bool {
	k := strings.TrimSpace(key)
	if k == "" {
		return false
	}
	for _, sk := range secretKeys {
		if strings.TrimSpace(sk) == k {
			return true
		}
	}
	if variableMeta != nil {
		if entry, ok := variableMeta[k]; ok {
			return entry.IsSecret
		}
	}
	return matchesSecretPattern(k)
}

func normalizeSecretKeys(secretKeys []string, variables map[string]string, variableMeta map[string]types.VariableMetaEntry) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0)
	add := func(key string) {
		k := strings.TrimSpace(key)
		if k == "" {
			return
		}
		if _, ok := seen[k]; ok {
			return
		}
		seen[k] = struct{}{}
		out = append(out, k)
	}
	for _, k := range secretKeys {
		add(k)
	}
	for k, entry := range variableMeta {
		if entry.IsSecret {
			add(k)
		}
	}
	for k := range variables {
		if isSecretVariableKey(k, nil, variableMeta) {
			add(k)
		}
	}
	return out
}

func stripSecretValues(variables map[string]string, secretKeys []string, variableMeta map[string]types.VariableMetaEntry) map[string]string {
	if variables == nil {
		return map[string]string{}
	}
	out := make(map[string]string, len(variables))
	for k, v := range variables {
		if isSecretVariableKey(k, secretKeys, variableMeta) {
			continue
		}
		out[k] = v
	}
	return out
}

func parseSecretKeysJSON(raw []byte) []string {
	if len(raw) == 0 {
		return nil
	}
	var keys []string
	if err := json.Unmarshal(raw, &keys); err != nil {
		return nil
	}
	return keys
}

func marshalSecretKeysJSON(keys []string) []byte {
	if keys == nil {
		keys = []string{}
	}
	buf, _ := json.Marshal(keys)
	return buf
}

func parseVariableMetaJSON(raw []byte) map[string]types.VariableMetaEntry {
	if len(raw) == 0 {
		return nil
	}
	var meta map[string]types.VariableMetaEntry
	if err := json.Unmarshal(raw, &meta); err != nil {
		return nil
	}
	return meta
}

func marshalVariableMetaJSON(meta map[string]types.VariableMetaEntry) []byte {
	if meta == nil {
		meta = map[string]types.VariableMetaEntry{}
	}
	buf, _ := json.Marshal(meta)
	return buf
}
