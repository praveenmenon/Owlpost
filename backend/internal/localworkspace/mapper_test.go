package localworkspace_test

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
)

func TestMapper_HTTPDemoRequest(t *testing.T) {
	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		ID:     "r1",
		Name:   "Get User",
		Method: "GET",
		URL:    "/api/demo/users/user-123",
	}
	runReq, err := localworkspace.SavedRequestToRunReq(col, req, nil, nil)
	if err != nil {
		t.Fatalf("SavedRequestToRunReq: %v", err)
	}
	if runReq.Method != "GET" {
		t.Fatalf("method: %q", runReq.Method)
	}
	if runReq.URL != "/api/demo/users/user-123" {
		t.Fatalf("url: %q", runReq.URL)
	}
}

func TestMapper_SpacedPlaceholderInterpolation(t *testing.T) {
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:     "r1",
		Method: "GET",
		URL:    "https://{{ host }}/api",
		Headers: []localworkspace.HeaderKV{
			{Key: "X-Target", Value: "{{ host }}"},
		},
	}
	runReq, err := localworkspace.SavedRequestToRunReq(col, req, map[string]string{"host": "example.com"}, nil)
	if err != nil {
		t.Fatalf("SavedRequestToRunReq: %v", err)
	}
	if runReq.URL != "https://example.com/api" {
		t.Fatalf("url: %q", runReq.URL)
	}
	if runReq.Headers["X-Target"] != "example.com" {
		t.Fatalf("header: %q", runReq.Headers["X-Target"])
	}
}

func TestMapper_GrpcUnary(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		ID:             "rpc1",
		Method:         "POST",
		URL:            "localhost:50051",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
		ProtoMessage:   "demo.v1.GetUserRequest",
		ResponseType:   "demo.v1.GetUserResponse",
	}
	runReq, err := localworkspace.SavedRequestToRunReq(col, req, nil, reg)
	if err != nil {
		t.Fatalf("SavedRequestToRunReq: %v", err)
	}
	if runReq.RequestId != "rpc::demo.v1.UserService/GetUser" {
		t.Fatalf("requestId: %q", runReq.RequestId)
	}
	if runReq.MethodType != "UNARY" {
		t.Fatalf("methodType: %q", runReq.MethodType)
	}
}

func TestMapper_GrpcUnaryPrefersRegistryOverStaleSavedMethodType(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		ID:             "rpc1",
		Method:         "POST",
		URL:            "localhost:50051",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
		MethodType:     "SERVER_STREAMING",
		ProtoMessage:   "demo.v1.GetUserRequest",
		ResponseType:   "demo.v1.GetUserResponse",
	}
	runReq, err := localworkspace.SavedRequestToRunReq(col, req, nil, reg)
	if err != nil {
		t.Fatalf("SavedRequestToRunReq: %v", err)
	}
	if runReq.MethodType != "UNARY" {
		t.Fatalf("methodType: %q, want UNARY from registry not stale saved value", runReq.MethodType)
	}
}
