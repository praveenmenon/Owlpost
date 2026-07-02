package localworkspace_test

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestExecute_DemoMock_NoNetwork(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	demoPath := filepath.Join(filepath.Dir(file), "..", "demo", "testdata", "demo.proto")
	content, err := os.ReadFile(demoPath)
	if err != nil {
		t.Fatalf("read demo.proto: %v", err)
	}
	reg := testRegistry(t, map[string]string{"demo.proto": string(content)})
	run := runner.NewService(reg)

	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		ID:           "get-user",
		Name:         "Get User",
		Method:       "GET",
		URL:          "/api/demo/users/user-123",
		ResponseType: "demo.v1.GetUserResponse",
		ErrorResponseType: "demo.v1.ErrorResponse",
		Headers:      []localworkspace.HeaderKV{{Key: "Accept", Value: "application/x-protobuf"}},
	}

	savedRun, err := localworkspace.ExecuteSavedRequest(col, req, nil, localworkspace.EnvConfig{}, reg, run)
	if err != nil {
		t.Fatalf("ExecuteSavedRequest: %v", err)
	}
	res := savedRun.Result
	if res.Decoded == "" && res.DecodeError != "" {
		t.Fatalf("decode error: %s", res.DecodeError)
	}
	if res.Status < 200 || res.Status >= 300 {
		t.Fatalf("status: %d", res.Status)
	}
}

func TestExecute_HTTPReal_Integration(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()

	reg := testRegistry(t, map[string]string{"empty.proto": `syntax="proto3"; package e; message M{}`})
	run := runner.NewService(reg)
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:     "http-real",
		Method: "GET",
		URL:    srv.URL,
	}

	savedRun, err := localworkspace.ExecuteSavedRequest(col, req, nil, localworkspace.EnvConfig{}, reg, run)
	if err != nil {
		t.Fatalf("ExecuteSavedRequest: %v", err)
	}
	res := savedRun.Result
	if res.Status != http.StatusOK {
		t.Fatalf("status: %d", res.Status)
	}
}

func TestExecute_GrpcUnary_AttemptsRunGrpc(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	run := runner.NewService(reg)
	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		ID:             "rpc1",
		Method:         "POST",
		URL:            "127.0.0.1:1",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
		ProtoMessage:   "demo.v1.GetUserRequest",
		ResponseType:   "demo.v1.GetUserResponse",
		Body:           nil,
	}

	savedRun, err := localworkspace.ExecuteSavedRequest(col, req, nil, localworkspace.EnvConfig{}, reg, run)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "not invocable") {
			t.Fatalf("unexpected not invocable: %v", err)
		}
		t.Fatalf("ExecuteSavedRequest: %v", err)
	}
	if savedRun == nil || savedRun.Result == nil {
		t.Fatal("expected RunRes from runGrpc path")
	}
	res := savedRun.Result
	if res.Headers["Content-Type"] != "application/grpc" {
		t.Fatalf("expected gRPC execution, got status=%d headers=%#v", res.Status, res.Headers)
	}
	if res.GrpcStatus != 14 {
		t.Fatalf("expected UNAVAILABLE dial failure, grpcStatus=%d message=%q", res.GrpcStatus, res.GrpcMessage)
	}
	if res.Decoded != "" {
		t.Fatalf("expected empty decoded on gRPC failure, got %q", res.Decoded)
	}
}

func TestExecute_HTTPConnectionFailure_StructuredResult(t *testing.T) {
	reg := testRegistry(t, map[string]string{"empty.proto": `syntax="proto3"; package e; message M{}`})
	run := runner.NewService(reg)
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:     "http-unreachable",
		Method: "GET",
		URL:    "http://127.0.0.1:1",
	}

	savedRun, err := localworkspace.ExecuteSavedRequest(col, req, nil, localworkspace.EnvConfig{}, reg, run)
	if err != nil {
		t.Fatalf("expected structured result, got error: %v", err)
	}
	if savedRun == nil || savedRun.Result == nil {
		t.Fatal("expected RunRes")
	}
	if savedRun.Result.RunError == "" {
		t.Fatalf("expected runError, got result=%#v", savedRun.Result)
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: savedRun.SavedReq,
		RunReq:   savedRun.RunReq,
		Result:   savedRun.Result,
	})
	if view == nil || view.OK {
		t.Fatalf("expected ok=false view=%#v", view)
	}
	if view.FailureKind != "connection" {
		t.Fatalf("failureKind: %q", view.FailureKind)
	}
	if view.Decoded != "" || view.ErrorMessage == "" {
		t.Fatalf("decoded=%q errorMessage=%q", view.Decoded, view.ErrorMessage)
	}
}

func TestExecute_HTTPBuildFailure_StructuredResult(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1; message CreateUserRequest { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	run := runner.NewService(reg)
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:           "http-bad-body",
		Method:       "POST",
		URL:          "http://example.com/users",
		ProtoMessage: "demo.v1.CreateUserRequest",
		Body:         []types.BodyField{{Path: "id", Value: map[string]any{"not": "a string"}}},
	}

	savedRun, err := localworkspace.ExecuteSavedRequest(col, req, nil, localworkspace.EnvConfig{}, reg, run)
	if err != nil {
		t.Fatalf("expected structured result, got error: %v", err)
	}
	if savedRun.Result == nil || savedRun.Result.RunError == "" {
		t.Fatalf("expected runError result=%#v", savedRun.Result)
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: savedRun.SavedReq,
		RunReq:   savedRun.RunReq,
		Result:   savedRun.Result,
	})
	if view.OK || view.FailureKind != "request" {
		t.Fatalf("view: %#v", view)
	}
}

func TestExecute_RejectStreaming(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1;
service UserService { rpc StreamUsers(Empty) returns (stream User); }
message Empty {} message User { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	run := runner.NewService(reg)
	col := &localworkspace.Collection{ID: "sample"}
	req := &localworkspace.SavedRequest{
		ID:             "stream",
		Method:         "POST",
		URL:            "localhost:50051",
		GrpcFullMethod: "demo.v1.UserService/StreamUsers",
		ProtoMessage:   "demo.v1.Empty",
		ResponseType:   "demo.v1.User",
	}

	_, err := localworkspace.ExecuteSavedRequest(col, req, nil, localworkspace.EnvConfig{}, reg, run)
	if err == nil || !strings.Contains(strings.ToLower(err.Error()), "not invocable") {
		t.Fatalf("expected not invocable error, got: %v", err)
	}
}
