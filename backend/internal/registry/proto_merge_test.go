package registry

import "testing"

func TestMergeProtoTiers_CollectionShadowsGlobal(t *testing.T) {
	merged, shadowed := MergeProtoTiers([]ProtoFileTier{
		{Scope: "global", Files: map[string][]byte{
			"common.proto": []byte("global"),
			"shared.proto": []byte("same-bytes"),
			"keep.proto":   []byte("keep"),
		}},
		{Scope: "protoRoot", Files: map[string][]byte{
			"common/common.proto": []byte("root"),
		}},
		{Scope: "collection", Files: map[string][]byte{
			"renamed.proto":  []byte("same-bytes"),
			"x/common.proto": []byte("collection"),
		}},
	})

	if got := string(merged["x/common.proto"]); got != "collection" {
		t.Fatalf("collection copy should win by basename, got %q", got)
	}
	if _, ok := merged["common.proto"]; ok {
		t.Fatal("global common.proto should be shadowed")
	}
	if _, ok := merged["common/common.proto"]; ok {
		t.Fatal("protoRoot common.proto should be shadowed by collection basename")
	}
	if _, ok := merged["shared.proto"]; ok {
		t.Fatal("identical global file should be shadowed by collection content")
	}
	if got := string(merged["renamed.proto"]); got != "same-bytes" {
		t.Fatalf("collection renamed copy missing: %q", got)
	}
	if got := string(merged["keep.proto"]); got != "keep" {
		t.Fatalf("unrelated global file must survive: %q", got)
	}
	if len(shadowed) != 3 {
		t.Fatalf("expected 3 shadowed files, got %+v", shadowed)
	}
}

func TestMergeProtoTiers_SameTierFilesDoNotShadow(t *testing.T) {
	merged, shadowed := MergeProtoTiers([]ProtoFileTier{
		{Scope: "collection", Files: map[string][]byte{
			"admin/types.proto":   []byte("package admin;"),
			"billing/types.proto": []byte("package billing;"),
		}},
	})
	if len(merged) != 2 {
		t.Fatalf("both same-tier files must survive, got %v", merged)
	}
	if len(shadowed) != 0 {
		t.Fatalf("no shadowing expected within a tier, got %+v", shadowed)
	}
}

func TestMergeProtoTiers_ExactPathWins(t *testing.T) {
	merged, _ := MergeProtoTiers([]ProtoFileTier{
		{Scope: "global", Files: map[string][]byte{"a/b.proto": []byte("global")}},
		{Scope: "collection", Files: map[string][]byte{"a/b.proto": []byte("collection")}},
	})
	if got := string(merged["a/b.proto"]); got != "collection" {
		t.Fatalf("exact-path collection copy should win, got %q", got)
	}
}
