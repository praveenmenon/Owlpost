package localworkspace_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
)

func TestGetCollectionByName_Exact(t *testing.T) {
	home := writeSampleWorkspace(t)
	col, err := localworkspace.GetCollectionByName(home, "Sample Collection")
	if err != nil {
		t.Fatalf("GetCollectionByName: %v", err)
	}
	if col.Name != "Sample Collection" || col.ID != "sample" {
		t.Fatalf("collection: %#v", col)
	}
}

func TestGetCollectionByName_NotFound(t *testing.T) {
	home := writeSampleWorkspace(t)
	_, err := localworkspace.GetCollectionByName(home, "Missing")
	if err == nil {
		t.Fatal("expected error")
	}
}

func TestGetCollectionByName_AmbiguousDuplicate(t *testing.T) {
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	dup := `{"version":1,"id":"a","name":"Same Name","requests":[]}`
	for _, file := range []string{"a.json", "b.json"} {
		if err := os.WriteFile(filepath.Join(colDir, file), []byte(dup), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	_, err := localworkspace.GetCollectionByName(home, "Same Name")
	if err == nil || !strings.Contains(err.Error(), "ambiguous") {
		t.Fatalf("expected ambiguous error, got %v", err)
	}
}

func TestSummarizeRequestForAgent_HTTPDemo(t *testing.T) {
	col := &localworkspace.Collection{ID: "sample", Name: "Sample Collection"}
	req := &localworkspace.SavedRequest{
		Name:         "Get User",
		Method:       "GET",
		URL:          "/api/demo/users/user-123",
		ResponseType: "demo.v1.GetUserResponse",
	}
	view := localworkspace.SummarizeRequestForAgent(col, req, localworkspace.EnvConfig{}, nil)
	if view.Transport != "HTTP" {
		t.Fatalf("transport: %q", view.Transport)
	}
	if view.HTTPMethod != "GET" {
		t.Fatalf("httpMethod: %q", view.HTTPMethod)
	}
	if view.Name != "Get User" {
		t.Fatalf("name: %q", view.Name)
	}
	if len(view.RequiredVariables) != 0 {
		t.Fatalf("requiredVariables: %#v", view.RequiredVariables)
	}
}

func TestSummarizeRequestForAgent_GrpcUnary(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		Name:           "UnaryEcho",
		Method:         "POST",
		URL:            "localhost:50051",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
		ProtoMessage:   "demo.v1.GetUserRequest",
		ResponseType:   "demo.v1.GetUserResponse",
	}
	view := localworkspace.SummarizeRequestForAgent(col, req, localworkspace.EnvConfig{}, reg)
	if view.Transport != "gRPC" {
		t.Fatalf("transport: %q", view.Transport)
	}
	if view.MethodType != "UNARY" {
		t.Fatalf("methodType: %q", view.MethodType)
	}
	if view.GrpcMethod != "demo.v1.UserService/GetUser" {
		t.Fatalf("grpcMethod: %q", view.GrpcMethod)
	}
}

func TestSummarizeRequestForAgent_RequiredVariables(t *testing.T) {
	col := &localworkspace.Collection{ID: "c1", Name: "C1"}
	req := &localworkspace.SavedRequest{
		Name: "With Var",
		URL:  "{{host}}/path",
	}
	view := localworkspace.SummarizeRequestForAgent(col, req, localworkspace.EnvConfig{}, nil)
	if len(view.RequiredVariables) != 1 || view.RequiredVariables[0].Name != "host" {
		t.Fatalf("requiredVariables: %#v", view.RequiredVariables)
	}
}

func TestSummarizeCollectionsForAgent_NoID(t *testing.T) {
	cols := []localworkspace.Collection{{
		ID:   "internal-id",
		Name: "My Collection",
		Requests: []localworkspace.SavedRequest{
			{ID: "r1", Name: "R1"},
		},
		Stats: &localworkspace.CollectionStats{ProtosReady: true, HTTPRequestCount: 1},
	}}
	views := localworkspace.SummarizeCollectionsForAgent(cols)
	if len(views) != 1 {
		t.Fatalf("views: %#v", views)
	}
	if views[0].Name != "My Collection" || views[0].RequestCount != 1 {
		t.Fatalf("view: %#v", views[0])
	}
}
