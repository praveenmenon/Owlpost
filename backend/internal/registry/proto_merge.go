package registry

import (
	"crypto/sha256"
	"path/filepath"
	"sort"
	"strings"
)

// ProtoFileTier is a scoped set of proto files at one priority level.
// When merging, tiers are supplied low -> high priority (for example
// global, then protoRoots, then collection).
type ProtoFileTier struct {
	Scope string
	Files map[string][]byte
}

// ShadowedProtoFile records a proto file dropped by MergeProtoTiers
// because a higher-priority tier contained the same logical file.
type ShadowedProtoFile struct {
	Name        string
	Scope       string
	ShadowedBy  string
	WinnerScope string
	Reason      string // "path", "basename", or "content"
}

// MergeProtoTiers merges proto files from priority tiers (low -> high).
// A higher-tier file shadows a lower-tier file that is the same logical
// file: the same relative path, the same basename, or byte-identical
// content. Files within one tier never shadow each other, so distinct
// files such as admin/types.proto and billing/types.proto in one scope
// both survive. The returned map keys are slash-normalized.
func MergeProtoTiers(tiers []ProtoFileTier) (map[string][]byte, []ShadowedProtoFile) {
	kept := make(map[string][]byte)
	type winner struct {
		name  string
		scope string
	}
	byPath := make(map[string]winner)
	byBasename := make(map[string]winner)
	byContent := make(map[[sha256.Size]byte]winner)
	var shadowed []ShadowedProtoFile

	for i := len(tiers) - 1; i >= 0; i-- {
		tier := tiers[i]
		names := make([]string, 0, len(tier.Files))
		for name := range tier.Files {
			names = append(names, strings.ReplaceAll(name, "\\", "/"))
		}
		sort.Strings(names)

		type entry struct {
			name    string
			content []byte
			sum     [sha256.Size]byte
		}
		var survivors []entry
		for _, name := range names {
			content := tier.Files[name]
			if content == nil {
				// Map keys may use backslashes on some callers; re-check.
				content = tier.Files[strings.ReplaceAll(name, "/", "\\")]
			}
			sum := sha256.Sum256(content)
			base := filepath.Base(name)
			w, reason := winner{}, ""
			if hit, ok := byPath[name]; ok {
				w, reason = hit, "path"
			} else if hit, ok := byBasename[base]; ok {
				w, reason = hit, "basename"
			} else if hit, ok := byContent[sum]; ok {
				w, reason = hit, "content"
			}
			if reason != "" {
				shadowed = append(shadowed, ShadowedProtoFile{
					Name: name, Scope: tier.Scope,
					ShadowedBy: w.name, WinnerScope: w.scope, Reason: reason,
				})
				continue
			}
			survivors = append(survivors, entry{name: name, content: content, sum: sum})
		}
		// Register the whole tier only after filtering, so files in the
		// same tier cannot shadow each other.
		for _, e := range survivors {
			kept[e.name] = e.content
			w := winner{name: e.name, scope: tier.Scope}
			if _, ok := byPath[e.name]; !ok {
				byPath[e.name] = w
			}
			base := filepath.Base(e.name)
			if _, ok := byBasename[base]; !ok {
				byBasename[base] = w
			}
			if _, ok := byContent[e.sum]; !ok {
				byContent[e.sum] = w
			}
		}
	}
	return kept, shadowed
}
