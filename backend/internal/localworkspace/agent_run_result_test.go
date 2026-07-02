package localworkspace_test

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"google.golang.org/grpc/codes"
)

func TestBuildAgentRunResult_DoesNotExposeVariableValuesInURL(t *testing.T) {
	req := &localworkspace.SavedRequest{
		Name:   "Auth",
		Method: "GET",
		URL:    "{{API_TOKEN}}/api/users",
	}
	runReq := &runner.RunReq{
		Method:    "GET",
		URL:       "super-secret-token/api/users",
		Variables: map[string]string{"API_TOKEN": "super-secret-token"},
	}
	res := &runner.RunRes{Status: 200, Decoded: `{}`, NetworkDurationMs: 1}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
		VarNames: []string{"API_TOKEN"},
	})
	if view == nil {
		t.Fatal("nil view")
	}
	if view.ResolvedURL != "{{API_TOKEN}}/api/users" {
		t.Fatalf("ResolvedURL: got %q, want template without secret", view.ResolvedURL)
	}
	if strings.Contains(view.ResolvedURL, "super-secret") {
		t.Fatalf("ResolvedURL leaked secret: %q", view.ResolvedURL)
	}
}

func TestBuildAgentRunResult_DoesNotExposeVariableValuesInErrorMessages(t *testing.T) {
	req := &localworkspace.SavedRequest{
		Method: "GET",
		URL:    "{{API_TOKEN}}/api/users",
	}
	runReq := &runner.RunReq{
		Method:    "GET",
		URL:       "super-secret-token/api/users",
		Variables: map[string]string{"API_TOKEN": "super-secret-token"},
	}
	runErr := `failed to execute request: HTTP request failed: Get "https://super-secret-token.example.com/api/users": dial tcp: lookup super-secret-token.example.com: no such host`
	res := &runner.RunRes{RunError: runErr, NetworkDurationMs: 5}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
		VarNames: []string{"API_TOKEN"},
	})
	if strings.Contains(view.ErrorMessage, "super-secret") {
		t.Fatalf("ErrorMessage leaked secret: %q", view.ErrorMessage)
	}
	if view.ErrorMessage == runErr {
		t.Fatalf("ErrorMessage was not redacted: %q", view.ErrorMessage)
	}
}

func TestBuildAgentRunResult_GrpcMessagesDoNotExposeVariableValues(t *testing.T) {
	req := &localworkspace.SavedRequest{
		URL:            "{{GRPC}}",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
	}
	runReq := &runner.RunReq{
		URL:       "8.tcp.us-cal-1.ngrok.io:18044",
		Variables: map[string]string{"GRPC": "8.tcp.us-cal-1.ngrok.io:18044"},
	}
	grpcMsg := "gRPC dial failed: dial tcp 8.tcp.us-cal-1.ngrok.io:18044: connect: connection refused"
	res := &runner.RunRes{
		Status:            503,
		GrpcStatus:        int(codes.Unavailable),
		GrpcMessage:       grpcMsg,
		NetworkDurationMs: 3,
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
		VarNames: []string{"GRPC"},
	})
	if strings.Contains(view.GrpcMessage, "8.tcp.us-cal-1.ngrok.io") {
		t.Fatalf("GrpcMessage leaked host: %q", view.GrpcMessage)
	}
	if strings.Contains(view.ErrorMessage, "8.tcp.us-cal-1.ngrok.io") {
		t.Fatalf("ErrorMessage leaked host: %q", view.ErrorMessage)
	}
	if view.GrpcMessage == grpcMsg {
		t.Fatalf("GrpcMessage was not redacted: %q", view.GrpcMessage)
	}
}

func TestBuildAgentRunResult_GrpcTargetDoesNotExposeVariableValues(t *testing.T) {
	req := &localworkspace.SavedRequest{
		URL:            "{{GRPC}}",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
	}
	runReq := &runner.RunReq{
		URL:        "8.tcp.us-cal-1.ngrok.io:18044",
		MethodType: "UNARY",
		Variables:  map[string]string{"GRPC": "8.tcp.us-cal-1.ngrok.io:18044"},
	}
	res := &runner.RunRes{
		Status:            503,
		GrpcStatus:        int(codes.Unavailable),
		NetworkDurationMs: 1,
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
		VarNames: []string{"GRPC"},
	})
	if view.GrpcTarget != "{{GRPC}}" {
		t.Fatalf("GrpcTarget leaked interpolated host: %q", view.GrpcTarget)
	}
}

func TestBuildAgentRunResult_RedactsURLWhenTemplateUnavailable(t *testing.T) {
	runReq := &runner.RunReq{
		Method:    "GET",
		URL:       "https://super-secret-token.example.com/api",
		Variables: map[string]string{"API_TOKEN": "super-secret-token"},
	}
	res := &runner.RunRes{Status: 200, Decoded: `{}`, NetworkDurationMs: 1}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		RunReq:   runReq,
		Result:   res,
		VarNames: []string{"API_TOKEN"},
	})
	if view == nil {
		t.Fatal("nil view")
	}
	if strings.Contains(view.ResolvedURL, "super-secret") {
		t.Fatalf("ResolvedURL leaked secret: %q", view.ResolvedURL)
	}
	if view.ResolvedURL != "https://{{API_TOKEN}}.example.com/api" {
		t.Fatalf("ResolvedURL: got %q", view.ResolvedURL)
	}
}

func TestBuildAgentRunResult_HTTPDemo200(t *testing.T) {
	req := &localworkspace.SavedRequest{Name: "Get User", Method: "GET", URL: "/api/demo/users/u1"}
	runReq := &runner.RunReq{Method: "GET", URL: "/api/demo/users/u1"}
	res := &runner.RunRes{Status: 200, Decoded: `{"id":"u1"}`, NetworkDurationMs: 12}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
		IsDemo:   true,
		VarNames: []string{"baseUrl"},
	})
	if view == nil {
		t.Fatal("nil view")
	}
	if !view.OK || view.Transport != "HTTP" || !view.IsDemo {
		t.Fatalf("view: %#v", view)
	}
	if view.Decoded == "" || view.GrpcStatus != 0 {
		t.Fatalf("decoded/grpc: decoded=%q grpcStatus=%d", view.Decoded, view.GrpcStatus)
	}
	if len(view.VariablesApplied) != 1 || view.VariablesApplied[0] != "baseUrl" {
		t.Fatalf("variablesApplied: %#v", view.VariablesApplied)
	}
}

func TestBuildAgentRunResult_HTTP404(t *testing.T) {
	req := &localworkspace.SavedRequest{Method: "GET", URL: "https://example.com/missing"}
	runReq := &runner.RunReq{Method: "GET", URL: "https://example.com/missing"}
	res := &runner.RunRes{Status: 404, Decoded: "not found body", NetworkDurationMs: 5}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
	})
	if view.OK {
		t.Fatal("expected ok=false")
	}
	if view.FailureKind != "http" || view.Decoded != "" {
		t.Fatalf("failureKind=%q decoded=%q", view.FailureKind, view.Decoded)
	}
	if view.Status != 404 {
		t.Fatalf("status: %d", view.Status)
	}
	if view.ErrorMessage == "" {
		t.Fatal("expected errorMessage")
	}
}

func TestBuildAgentRunResult_GrpcOK(t *testing.T) {
	req := &localworkspace.SavedRequest{
		URL:            "localhost:50051",
		GrpcFullMethod: "demo.v1.UserService/GetUser",
	}
	runReq := &runner.RunReq{URL: "localhost:50051", MethodType: "UNARY", RequestId: "rpc::demo.v1.UserService/GetUser"}
	res := &runner.RunRes{
		Status:            200,
		GrpcStatus:        int(codes.OK),
		Decoded:           `{"id":"1"}`,
		NetworkDurationMs: 20,
		Headers:           map[string]string{"Content-Type": "application/grpc"},
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
	})
	if !view.OK || view.Transport != "gRPC" {
		t.Fatalf("view: %#v", view)
	}
	if view.GrpcStatus != 0 || view.GrpcStatusName != "OK" {
		t.Fatalf("grpc status: %d %q", view.GrpcStatus, view.GrpcStatusName)
	}
	if view.GrpcTarget != "localhost:50051" || view.GrpcMethod != "demo.v1.UserService/GetUser" {
		t.Fatalf("target/method: %q %q", view.GrpcTarget, view.GrpcMethod)
	}
	if view.Decoded == "" {
		t.Fatal("expected decoded body")
	}
}

func TestBuildAgentRunResult_GrpcUnavailable(t *testing.T) {
	req := &localworkspace.SavedRequest{
		URL:            "8.tcp.us-cal-1.ngrok.io:18044",
		GrpcFullMethod: "rpctest.RpcTestService/UnaryEcho",
	}
	runReq := &runner.RunReq{URL: "8.tcp.us-cal-1.ngrok.io:18044", MethodType: "UNARY"}
	res := &runner.RunRes{
		Status:            503,
		GrpcStatus:        int(codes.Unavailable),
		GrpcMessage:       "gRPC dial failed: context deadline exceeded",
		NetworkDurationMs: 30000,
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
		VarNames: []string{"GRPC"},
	})
	if view.OK {
		t.Fatal("expected ok=false")
	}
	if view.GrpcStatus != 14 || view.GrpcStatusName != "Unavailable" {
		t.Fatalf("grpc: %d %q", view.GrpcStatus, view.GrpcStatusName)
	}
	if view.FailureKind != "connection" {
		t.Fatalf("failureKind: %q", view.FailureKind)
	}
	if view.Decoded != "" {
		t.Fatalf("decoded must be empty on failure, got %q", view.Decoded)
	}
	if view.ErrorMessage == "" {
		t.Fatal("expected errorMessage")
	}
	if view.Status != 503 {
		t.Fatalf("status: %d", view.Status)
	}
}

func TestBuildAgentRunResult_HTTPConnectionFailure(t *testing.T) {
	req := &localworkspace.SavedRequest{Method: "GET", URL: "http://127.0.0.1:1"}
	runReq := &runner.RunReq{Method: "GET", URL: "http://127.0.0.1:1"}
	res := &runner.RunRes{
		RunError:          "failed to execute request: HTTP request failed: dial tcp 127.0.0.1:1: connect: connection refused",
		NetworkDurationMs: 3,
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
	})
	if view.OK || view.FailureKind != "connection" {
		t.Fatalf("view: %#v", view)
	}
	if view.Decoded != "" || view.ErrorMessage == "" {
		t.Fatalf("decoded=%q errorMessage=%q", view.Decoded, view.ErrorMessage)
	}
	if view.Status != 0 {
		t.Fatalf("pre-response failure must not set HTTP status, got %d", view.Status)
	}
	raw, err := json.Marshal(view)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if strings.Contains(string(raw), `"status"`) {
		t.Fatalf("pre-response failure must omit status in JSON, got %s", raw)
	}
}

func TestBuildAgentRunResult_GrpcDecodeError(t *testing.T) {
	req := &localworkspace.SavedRequest{GrpcFullMethod: "demo.v1.UserService/GetUser"}
	runReq := &runner.RunReq{URL: "localhost:50051", MethodType: "UNARY"}
	res := &runner.RunRes{
		Status:      200,
		GrpcStatus:  int(codes.OK),
		DecodeError: "failed to decode response",
	}

	view := localworkspace.BuildAgentRunResult(localworkspace.AgentRunInput{
		SavedReq: req,
		RunReq:   runReq,
		Result:   res,
	})
	if view.OK || view.FailureKind != "decode" {
		t.Fatalf("view: %#v", view)
	}
	if view.Decoded != "" {
		t.Fatalf("decoded=%q", view.Decoded)
	}
}

func TestExecuteCollection_OKFromView(t *testing.T) {
	proto := `syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`
	reg := testRegistry(t, map[string]string{"demo.proto": proto})
	run := runner.NewService(reg)
	col := &localworkspace.Collection{
		ID: "c1",
		Requests: []localworkspace.SavedRequest{{
			ID:             "rpc1",
			Name:           "Unary",
			Method:         "POST",
			URL:            "127.0.0.1:1",
			GrpcFullMethod: "demo.v1.UserService/GetUser",
			ProtoMessage:   "demo.v1.GetUserRequest",
			ResponseType:   "demo.v1.GetUserResponse",
		}},
	}

	results := localworkspace.ExecuteCollection(col, nil, localworkspace.EnvConfig{}, reg, run)
	if len(results) != 1 {
		t.Fatalf("results: %d", len(results))
	}
	if results[0].OK {
		t.Fatal("expected OK=false for unreachable gRPC target")
	}
	if results[0].Run == nil || results[0].Run.Result == nil {
		t.Fatal("expected structured run result")
	}
}
