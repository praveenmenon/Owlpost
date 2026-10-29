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
	// Byte-identical files under different names are kept on purpose:
	// imports naming either file must keep resolving, and the compiler
	// deduplicates identical content.
	if got := string(merged["shared.proto"]); got != "same-bytes" {
		t.Fatalf("identical global file must survive for import resolution: %q", got)
	}
	if got := string(merged["renamed.proto"]); got != "same-bytes" {
		t.Fatalf("collection renamed copy missing: %q", got)
	}
	if got := string(merged["keep.proto"]); got != "keep" {
		t.Fatalf("unrelated global file must survive: %q", got)
	}
	if len(shadowed) != 2 {
		t.Fatalf("expected 2 shadowed files, got %+v", shadowed)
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

func TestMergeProtoTiers_IdenticalContentImportStillCompiles(t *testing.T) {
	// The reviewers' scenario: global shared.proto, byte-identical
	// collection renamed.proto, and a surviving service that imports
	// shared.proto by name. The merged set must still compile.
	common := "syntax = \"proto3\";\npackage common;\nmessage Shared { string status = 1; }\n"
	merged, _ := MergeProtoTiers([]ProtoFileTier{
		{Scope: "global", Files: map[string][]byte{"shared.proto": []byte(common)}},
		{Scope: "collection", Files: map[string][]byte{
			"renamed.proto": []byte(common),
			"svc.proto":     []byte("syntax = \"proto3\";\npackage svc;\nimport \"shared.proto\";\nservice Svc { rpc Get(common.Shared) returns (common.Shared); }\n"),
		}},
	})

	service := NewService()
	if err := service.RegisterFromVirtualFS(merged); err != nil {
		t.Fatalf("merged set failed to compile: %v", err)
	}
	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}
	if len(methods) != 1 {
		t.Fatalf("expected 1 RPC method, got %d", len(methods))
	}
}
