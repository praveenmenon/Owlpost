package runner

import (
	"strings"
	"testing"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"google.golang.org/grpc/codes"
)

func testRegistryWithProto(t *testing.T, content string) *registry.Service {
	t.Helper()
	reg := registry.NewService()
	if err := reg.RegisterFromVirtualFS(map[string][]byte{"demo.proto": []byte(content)}); err != nil {
		t.Fatalf("register proto: %v", err)
	}
	return reg
}

func TestGrpcConnectTimeoutSeconds(t *testing.T) {
	tests := []struct {
		requestTimeout int
		want           int
	}{
		{0, DefaultGrpcConnectTimeoutSec},
		{5, 5},
		{15, 15},
		{300, DefaultGrpcConnectTimeoutSec},
	}
	for _, tt := range tests {
		if got := grpcConnectTimeoutSeconds(tt.requestTimeout); got != tt.want {
			t.Errorf("grpcConnectTimeoutSeconds(%d) = %d, want %d", tt.requestTimeout, got, tt.want)
		}
	}
}

func TestRunGrpc_UnreachableHostFailsWithinConnectTimeout(t *testing.T) {
	reg := testRegistryWithProto(t, `syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`)
	svc := NewService(reg)

	start := time.Now()
	res, err := svc.Run(&RunReq{
		RequestId:    "rpc::demo.v1.UserService/GetUser",
		URL:          "10.255.255.1:50051",
		ProtoMessage: "demo.v1.GetUserRequest",
		ResponseType: "demo.v1.GetUserResponse",
	})
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if res.GrpcStatus != int(codes.Unavailable) {
		t.Fatalf("grpcStatus=%d want UNAVAILABLE (%d), message=%q", res.GrpcStatus, codes.Unavailable, res.GrpcMessage)
	}
	if !strings.Contains(res.GrpcMessage, "gRPC dial failed") {
		t.Fatalf("expected dial failure message, got %q", res.GrpcMessage)
	}
	maxWait := time.Duration(DefaultGrpcConnectTimeoutSec+2) * time.Second
	if elapsed > maxWait {
		t.Fatalf("unreachable host took %v; expected fail within connect timeout (~%ds)", elapsed, DefaultGrpcConnectTimeoutSec)
	}
}

func TestGrpcCodeToHTTP(t *testing.T) {
	tests := []struct {
		code codes.Code
		want int
	}{
		{codes.OK, 200},
		{codes.Canceled, 499},
		{codes.Unknown, 500},
		{codes.InvalidArgument, 400},
		{codes.DeadlineExceeded, 504},
		{codes.NotFound, 404},
		{codes.AlreadyExists, 409},
		{codes.PermissionDenied, 403},
		{codes.ResourceExhausted, 429},
		{codes.FailedPrecondition, 400},
		{codes.Aborted, 409},
		{codes.OutOfRange, 400},
		{codes.Unimplemented, 501},
		{codes.Internal, 500},
		{codes.Unavailable, 503},
		{codes.DataLoss, 500},
		{codes.Unauthenticated, 401},
		{codes.Code(99), 500},
	}
	for _, tt := range tests {
		if got := grpcCodeToHTTP(tt.code); got != tt.want {
			t.Errorf("grpcCodeToHTTP(%v) = %d, want %d", tt.code, got, tt.want)
		}
	}
}
