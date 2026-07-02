package mcp_test

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/praveenmenon/Owlpost/backend/internal/mcp"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
)

func connectTestServer(t *testing.T) (*sdkmcp.ClientSession, func()) {
	t.Helper()
	ctx := context.Background()
	state := sidecarhttp.NewState(obs.NewLogger())
	server := mcp.NewServer(state)
	st, ct := sdkmcp.NewInMemoryTransports()
	serverSession, err := server.Connect(ctx, st, nil)
	if err != nil {
		t.Fatalf("server connect: %v", err)
	}
	client := sdkmcp.NewClient(&sdkmcp.Implementation{Name: "test-client", Version: "0.0.1"}, nil)
	clientSession, err := client.Connect(ctx, ct, nil)
	if err != nil {
		t.Fatalf("client connect: %v", err)
	}
	cleanup := func() {
		clientSession.Close()
		serverSession.Close()
	}
	return clientSession, cleanup
}

func callToolText(t *testing.T, session *sdkmcp.ClientSession, name string, args map[string]any) (string, bool) {
	t.Helper()
	res, err := session.CallTool(context.Background(), &sdkmcp.CallToolParams{
		Name:      name,
		Arguments: args,
	})
	if err != nil {
		t.Fatalf("CallTool %s: %v", name, err)
	}
	if len(res.Content) == 0 {
		t.Fatalf("CallTool %s: empty content", name)
	}
	text, ok := res.Content[0].(*sdkmcp.TextContent)
	if !ok {
		t.Fatalf("CallTool %s: unexpected content type %T", name, res.Content[0])
	}
	return text.Text, res.IsError
}

func setupMCPWorkspace(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	colDir := filepath.Join(home, "collections", "sample", "protos")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	demoProto := readDemoProto(t)
	if err := os.WriteFile(filepath.Join(colDir, "demo.proto"), demoProto, 0o644); err != nil {
		t.Fatal(err)
	}
	streamProto := `syntax = "proto3";
package demo.v1;
message StreamReq {}
message StreamRes { string id = 1; }
service StreamService {
  rpc ListUsersStream(StreamReq) returns (stream StreamRes);
}`
	if err := os.WriteFile(filepath.Join(colDir, "stream.proto"), []byte(streamProto), 0o644); err != nil {
		t.Fatal(err)
	}
	collection := `{
  "version": 1,
  "id": "sample",
  "name": "Sample Collection",
  "requests": [
    {
      "id": "req-get-user-decoded",
      "name": "Get User (Decoded Response)",
      "method": "GET",
      "url": "/api/demo/users/user-123",
      "responseType": "demo.v1.GetUserResponse",
      "errorResponseType": "demo.v1.ErrorResponse",
      "headers": [{"key":"Accept","value":"application/x-protobuf"}],
      "body": []
    },
    {
      "id": "req-with-var",
      "name": "With Var",
      "method": "GET",
      "url": "{{host}}/path",
      "headers": [],
      "body": []
    },
    {
      "id": "req-stream",
      "name": "Stream RPC",
      "method": "POST",
      "url": "localhost:50051",
      "grpcFullMethod": "demo.v1.StreamService/ListUsersStream",
      "protoMessage": "demo.v1.StreamReq",
      "responseType": "demo.v1.StreamRes",
      "headers": [],
      "body": []
    },
    {
      "id": "req-http-unreachable",
      "name": "Unreachable HTTP",
      "method": "GET",
      "url": "http://127.0.0.1:1",
      "headers": [],
      "body": []
    },
    {
      "id": "req-create",
      "name": "Create User",
      "method": "POST",
      "url": "/api/demo/users",
      "protoMessage": "demo.v1.CreateUserRequest",
      "responseType": "demo.v1.CreateUserResponse",
      "headers": [{"key":"Content-Type","value":"application/x-protobuf"}],
      "body": [{"path":"user.id","value":"u1"}]
    }
  ]
}`
	if err := os.WriteFile(filepath.Join(home, "collections", "sample.json"), []byte(collection), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)
	return home
}

func readDemoProto(t *testing.T) []byte {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	demoPath := filepath.Join(filepath.Dir(file), "..", "demo", "testdata", "demo.proto")
	content, err := os.ReadFile(demoPath)
	if err != nil {
		t.Fatalf("read demo.proto: %v", err)
	}
	return content
}
