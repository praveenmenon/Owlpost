package httpapi

import (
	"testing"

	"github.com/rs/zerolog"
)

func TestMergeCollectionAndGlobalProtos_CollectionWinsLogicalClashes(t *testing.T) {
	collection := map[string][]byte{
		"proto/common/common.proto": []byte("collection-common"),
		"renamed.proto":             []byte("same-bytes"),
		"svc.proto":                 []byte("svc"),
	}
	global := map[string][]byte{
		"common.proto": []byte("global-common"), // same basename as collection copy
		"shared.proto": []byte("same-bytes"),    // identical content, different name
		"other.proto":  []byte("other"),         // unrelated: survives
	}

	merged := mergeCollectionAndGlobalProtos(collection, global, zerolog.Nop())

	if got := string(merged["proto/common/common.proto"]); got != "collection-common" {
		t.Fatalf("collection copy should win, got %q", got)
	}
	if _, ok := merged["common.proto"]; ok {
		t.Fatal("global common.proto should be shadowed by basename")
	}
	if got := string(merged["shared.proto"]); got != "same-bytes" {
		t.Fatalf("identical global file must survive for import resolution, got %q", got)
	}
	if got := string(merged["other.proto"]); got != "other" {
		t.Fatalf("unrelated global file must survive, got %q", got)
	}
	if len(merged) != 5 {
		t.Fatalf("expected 5 surviving files, got %d: %v", len(merged), merged)
	}
}

func TestGlobalProtoKey_PrefersImportPath(t *testing.T) {
	ip := " proto/common/common.proto "
	if got := globalProtoKey("common.proto", &ip); got != "proto/common/common.proto" {
		t.Fatalf("expected import_path key, got %q", got)
	}
	if got := globalProtoKey("common.proto", nil); got != "common.proto" {
		t.Fatalf("expected name key, got %q", got)
	}
}
