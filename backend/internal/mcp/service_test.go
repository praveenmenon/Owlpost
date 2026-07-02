package mcp

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
)

func TestLoadCollectionRegistry_HTTPOnlyCollection(t *testing.T) {
	home := t.TempDir()
	collection := `{
  "version": 1,
  "id": "http-only",
  "name": "HTTP Only",
  "requests": [{"id": "r1", "name": "Ping", "method": "GET", "url": "https://example.com"}]
}`
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(colDir, "http-only.json"), []byte(collection), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)

	state := sidecarhttp.NewState(obs.NewLogger())
	svc := NewService(state)
	col := &localworkspace.Collection{ID: "http-only", Name: "HTTP Only"}

	reg, run, err := svc.loadRegistryForCollection(col)
	if err != nil {
		t.Fatalf("loadRegistryForCollection: %v", err)
	}
	if reg == nil {
		t.Fatal("expected empty registry service")
	}
	if run == nil {
		t.Fatal("expected runner service")
	}
}

func TestLoadCollectionRegistry_ClearsStaleProtos(t *testing.T) {
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	withProtos := `{
  "version": 1,
  "id": "grpc-col",
  "name": "gRPC Collection",
  "requests": []
}`
	httpOnly := `{
  "version": 1,
  "id": "http-only",
  "name": "HTTP Only",
  "requests": []
}`
	if err := os.WriteFile(filepath.Join(colDir, "grpc-col.json"), []byte(withProtos), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(colDir, "http-only.json"), []byte(httpOnly), 0o644); err != nil {
		t.Fatal(err)
	}
	protoDir := filepath.Join(colDir, "grpc-col", "protos")
	if err := os.MkdirAll(protoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(protoDir, "demo.proto"), []byte(`syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)

	state := sidecarhttp.NewState(obs.NewLogger())
	svc := NewService(state)

	grpcCol := &localworkspace.Collection{ID: "grpc-col"}
	if _, _, err := svc.loadRegistryForCollection(grpcCol); err != nil {
		t.Fatalf("load grpc collection: %v", err)
	}
	methods, err := svc.registryOptional("grpc-col").ListRPCMethods()
	if err != nil || len(methods) == 0 {
		t.Fatalf("expected grpc methods loaded, err=%v methods=%d", err, len(methods))
	}

	httpCol := &localworkspace.Collection{ID: "http-only"}
	reg, _, err := svc.loadRegistryForCollection(httpCol)
	if err != nil {
		t.Fatalf("load http-only collection: %v", err)
	}
	methods, err = reg.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods on empty registry: %v", err)
	}
	if len(methods) != 0 {
		t.Fatalf("expected stale registry cleared, got methods=%#v", methods)
	}
}
