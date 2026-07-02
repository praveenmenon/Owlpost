package localworkspace_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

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
