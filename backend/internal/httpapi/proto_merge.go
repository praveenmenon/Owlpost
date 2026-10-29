package httpapi

import (
	"path/filepath"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/rs/zerolog"
)

// globalProtoKey returns the compile-set key for a global proto row:
// its import_path when set, otherwise its name.
func globalProtoKey(name string, importPath *string) string {
	key := filepath.ToSlash(name)
	if importPath != nil && strings.TrimSpace(*importPath) != "" {
		key = filepath.ToSlash(strings.TrimSpace(*importPath))
	}
	return key
}

// mergeCollectionAndGlobalProtos merges collection and global proto files
// with collection priority: a collection file shadows a global file with
// the same path, basename, or byte-identical content. Shadowed files are
// logged (paths only, never contents) so the choice is diagnosable.
func mergeCollectionAndGlobalProtos(collectionFiles, globalFiles map[string][]byte, logger zerolog.Logger) map[string][]byte {
	merged, shadowed := registry.MergeProtoTiers([]registry.ProtoFileTier{
		{Scope: "global", Files: globalFiles},
		{Scope: "collection", Files: collectionFiles},
	})
	for _, drop := range shadowed {
		logger.Info().
			Str("file", drop.Name).
			Str("scope", drop.Scope).
			Str("shadowedBy", drop.ShadowedBy).
			Str("winnerScope", drop.WinnerScope).
			Str("reason", drop.Reason).
			Msg("Global proto shadowed by collection proto")
	}
	return merged
}
