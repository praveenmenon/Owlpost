package localworkspace_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

func TestReadCollections_EmptyCollection(t *testing.T) {
	home := t.TempDir()
	if _, err := localworkspace.WriteV2Collection(home, localworkspace.Collection{
		ID:       "empty",
		Name:     "Empty",
		Requests: []localworkspace.SavedRequest{},
	}); err != nil {
		t.Fatalf("WriteV2Collection: %v", err)
	}

	cols, err := localworkspace.ReadCollections(home)
	if err != nil {
		t.Fatalf("ReadCollections: %v", err)
	}
	if len(cols) != 1 {
		t.Fatalf("expected 1 collection, got %d", len(cols))
	}
	if cols[0].Requests == nil {
		t.Fatal("list_requests: expected an empty list, got nil")
	}
	if len(cols[0].Requests) != 0 {
		t.Fatalf("list_requests: expected 0 requests, got %d", len(cols[0].Requests))
	}

	listed := make([]localworkspace.RequestSummary, 0, len(cols[0].Requests))
	for i := range cols[0].Requests {
		listed = append(listed, localworkspace.SummarizeRequest(&cols[0], &cols[0].Requests[i], localworkspace.EnvConfig{}, nil))
	}
	if len(listed) != 0 {
		t.Fatalf("list_requests summaries: expected an empty list, got %d", len(listed))
	}

	summaries := localworkspace.SummarizeCollections(cols)
	if len(summaries) != 1 || summaries[0].RequestCount != 0 {
		t.Fatalf("list_collections requestCount: %+v", summaries)
	}
	agent := localworkspace.SummarizeCollectionsForAgent(cols)
	if len(agent) != 1 || agent[0].RequestCount != 0 {
		t.Fatalf("agent list_collections requestCount: %+v", agent)
	}
}

func TestReadCollections_SampleJSON(t *testing.T) {
	home := writeSampleWorkspace(t)
	cols, err := localworkspace.ReadCollections(home)
	if err != nil {
		t.Fatalf("ReadCollections: %v", err)
	}
	if len(cols) != 1 {
		t.Fatalf("expected 1 collection, got %d", len(cols))
	}
	if cols[0].ID != "sample" {
		t.Fatalf("id: %q", cols[0].ID)
	}
	if len(cols[0].Requests) != 4 {
		t.Fatalf("expected 4 requests, got %d", len(cols[0].Requests))
	}
}

func TestMergeProtos_InvalidCollectionID(t *testing.T) {
	home := t.TempDir()
	cases := []struct {
		name string
		id   string
	}{
		{name: "empty", id: ""},
		{name: "dot", id: "."},
		{name: "dotdot", id: ".."},
		{name: "slash", id: "a/b"},
		{name: "backslash", id: `a\b`},
		{name: "traversal", id: "../evil"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := localworkspace.MergeProtosForCollection(home, tc.id)
			if err == nil {
				t.Fatal("expected error for invalid collection id")
			}
		})
	}
}

func TestMergeProtos_GlobalAndCollection(t *testing.T) {
	home := t.TempDir()
	globalDir := filepath.Join(home, "protos", "global")
	if err := os.MkdirAll(globalDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(globalDir, "common.proto"), []byte(`syntax="proto3"; package c; message M{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	colDir := filepath.Join(home, "collections", "sample", "protos")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(colDir, "svc.proto"), []byte(`syntax="proto3"; package s; message R{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	merged, err := localworkspace.MergeProtosForCollection(home, "sample")
	if err != nil {
		t.Fatalf("MergeProtosForCollection: %v", err)
	}
	if _, ok := merged["common.proto"]; !ok {
		t.Fatal("missing common.proto")
	}
	if _, ok := merged["svc.proto"]; !ok {
		t.Fatal("missing svc.proto")
	}
}

func writeProtoFile(t *testing.T, home, rel, content string) {
	t.Helper()
	full := filepath.Join(home, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestMergeProtos_CollectionShadowsGlobalByBasename(t *testing.T) {
	home := t.TempDir()
	// The reported failure shape: flat global common.proto plus the
	// collection's proto/common/common.proto must not both reach the
	// compiler; the collection copy wins.
	writeProtoFile(t, home, ".owlpost/protos/global/common.proto", `syntax="proto3"; package global_common;`)
	writeProtoFile(t, home, "collections/sample/protos/proto/common/common.proto", `syntax="proto3"; package collection_common;`)
	writeProtoFile(t, home, "collections/sample/protos/proto/rpctest/rpctest.proto", `syntax="proto3"; package rpctest;`)

	merged, err := localworkspace.MergeProtosForCollection(home, "sample")
	if err != nil {
		t.Fatalf("MergeProtosForCollection: %v", err)
	}
	if _, ok := merged["common.proto"]; ok {
		t.Fatal("global common.proto should be shadowed by the collection copy")
	}
	if got := string(merged["proto/common/common.proto"]); got == "" || !strings.Contains(got, "collection_common") {
		t.Fatalf("collection copy missing or wrong: %q", got)
	}
	if _, ok := merged["proto/rpctest/rpctest.proto"]; !ok {
		t.Fatal("unrelated collection proto must survive")
	}
}

func TestMergeProtos_IdenticalContentSurvivesForImportResolution(t *testing.T) {
	home := t.TempDir()
	same := `syntax="proto3"; package common;`
	writeProtoFile(t, home, ".owlpost/protos/global/shared.proto", same)
	writeProtoFile(t, home, "collections/sample/protos/renamed.proto", same)

	merged, err := localworkspace.MergeProtosForCollection(home, "sample")
	if err != nil {
		t.Fatalf("MergeProtosForCollection: %v", err)
	}
	// Byte-identical files are kept at merge level (the compiler
	// deduplicates them) so imports naming either file still resolve.
	if _, ok := merged["shared.proto"]; !ok {
		t.Fatal("identical global file must survive")
	}
	if _, ok := merged["renamed.proto"]; !ok {
		t.Fatal("collection copy must survive")
	}
}

func TestMergeProtos_ProtoRootAndCollectionTiers(t *testing.T) {
	home := t.TempDir()
	root := filepath.Join(home, "protos-src")
	writeProtoFile(t, home, ".owlpost/protos/global/common.proto", `syntax="proto3"; package global_common;`)
	writeProtoFile(t, root, "common/common.proto", `syntax="proto3"; package root_common;`)
	writeProtoFile(t, root, "only-root.proto", `syntax="proto3"; package root_only;`)

	col := localworkspace.Collection{ID: "c1", Name: "C", ProtoRoots: []string{root}}
	if _, err := localworkspace.WriteV2Collection(home, col); err != nil {
		t.Fatal(err)
	}
	writeProtoFile(t, home, ".owlpost/collections/c/protos/only-root.proto", `syntax="proto3"; package collection_only;`)

	merged, err := localworkspace.MergeProtosForCollection(home, "c1")
	if err != nil {
		t.Fatalf("MergeProtosForCollection: %v", err)
	}
	if _, ok := merged["common.proto"]; ok {
		t.Fatal("global file should be shadowed by protoRoot basename")
	}
	if got := string(merged["common/common.proto"]); !strings.Contains(got, "root_common") {
		t.Fatalf("protoRoot copy should win over global: %q", got)
	}
	if got := string(merged["only-root.proto"]); !strings.Contains(got, "collection_only") {
		t.Fatalf("collection copy should win over protoRoot exact path: %q", got)
	}
}

func writeSampleWorkspace(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	sample := sampleCollectionJSON()
	if err := os.WriteFile(filepath.Join(colDir, "sample.json"), []byte(sample), 0o644); err != nil {
		t.Fatal(err)
	}
	return home
}

func sampleCollectionJSON() string {
	return `{
  "version": 1,
  "id": "sample",
  "name": "Sample Collection",
  "requests": [
    {"id":"r1","name":"Get User","method":"GET","url":"/api/demo/users/user-123","headers":[],"body":[]},
    {"id":"r2","name":"Create User","method":"POST","url":"/api/demo/users","protoMessage":"demo.v1.CreateUserRequest","responseType":"demo.v1.CreateUserResponse","headers":[{"key":"Content-Type","value":"application/x-protobuf"}],"body":[{"path":"user.id","value":"u1"}]},
    {"id":"r3","name":"With Var","method":"GET","url":"{{baseUrl}}/path","headers":[],"body":[]},
    {"id":"r4","name":"Auth","method":"GET","url":"https://api.example.com","headers":[{"key":"Authorization","value":"Bearer {{apiKey}}"}],"body":[]}
  ]
}`
}

func testRegistry(t *testing.T, files map[string]string) *registry.Service {
	t.Helper()
	contents := make(map[string][]byte, len(files))
	for k, v := range files {
		contents[k] = []byte(v)
	}
	reg, err := registry.NewEphemeralFromVirtualFS(contents, obs.NewLogger())
	if err != nil {
		t.Fatalf("registry: %v", err)
	}
	return reg
}
