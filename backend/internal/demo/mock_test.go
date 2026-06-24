package demo

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func testDemoRunner(t *testing.T) *runner.Service {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	protoPath := filepath.Join(filepath.Dir(file), "testdata", "demo.proto")
	content, err := os.ReadFile(protoPath)
	if err != nil {
		t.Fatalf("read demo.proto: %v", err)
	}
	reg, err := registry.NewEphemeralFromVirtualFS(map[string][]byte{
		"demo.proto": content,
	}, obs.NewLogger())
	if err != nil {
		t.Fatalf("registry: %v", err)
	}
	return runner.NewService(reg)
}

func TestIsDemoURL(t *testing.T) {
	tests := []struct {
		url  string
		want bool
	}{
		{"/api/demo/users/user-123", true},
		{"http://localhost/api/demo/users/user-123", true},
		{"http://demo.local/demo.v1.UserService/CreateUser", true},
		{"localhost:50051", false},
		{"https://example.com/api/other", false},
		{"", false},
	}
	for _, tc := range tests {
		if got := IsDemoURL(tc.url); got != tc.want {
			t.Errorf("IsDemoURL(%q) = %v, want %v", tc.url, got, tc.want)
		}
	}
}

func TestGenerateMockResponse_GetUser(t *testing.T) {
	svc := testDemoRunner(t)
	res, err := GenerateMockResponse(svc, &runner.RunReq{
		Method:       "GET",
		URL:          "/api/demo/users/user-123",
		ResponseType: "demo.v1.GetUserResponse",
	})
	if err != nil {
		t.Fatalf("GenerateMockResponse: %v", err)
	}
	if res.Status != 200 {
		t.Fatalf("status=%d", res.Status)
	}
	if res.Decoded == "" {
		t.Fatalf("expected decoded body, got empty")
	}
	if res.Headers["X-Demo-Response"] != "true" {
		t.Fatalf("expected X-Demo-Response header, got %v", res.Headers)
	}
	if !strings.Contains(res.Decoded, "user-123") {
		t.Fatalf("decoded missing user id: %s", res.Decoded)
	}
}

func TestGenerateMockResponse_GrpcCreateUser(t *testing.T) {
	svc := testDemoRunner(t)
	res, err := GenerateMockResponse(svc, &runner.RunReq{
		Method:       "POST",
		URL:          "http://demo.local/demo.v1.UserService/CreateUser",
		ProtoMessage: "demo.v1.CreateUserRequest",
		ResponseType: "demo.v1.CreateUserResponse",
		Body: []types.BodyField{
			{Path: "user.id", Value: "grpc-user-1"},
			{Path: "user.first_name", Value: "Ada"},
		},
	})
	if err != nil {
		t.Fatalf("GenerateMockResponse: %v", err)
	}
	if res.Status != 200 {
		t.Fatalf("status=%d", res.Status)
	}
	if !strings.Contains(res.Decoded, "grpc-user-1") {
		t.Fatalf("decoded missing user id: %s", res.Decoded)
	}
	if !strings.Contains(res.Decoded, "Ada") {
		t.Fatalf("decoded missing first name: %s", res.Decoded)
	}
}

func TestGenerateMockResponse_GetUser_URLWinsOverStaleBody(t *testing.T) {
	svc := testDemoRunner(t)
	res, err := GenerateMockResponse(svc, &runner.RunReq{
		Method:       "GET",
		URL:          "/api/demo/users/url-user-456",
		ResponseType: "demo.v1.GetUserResponse",
		Body: []types.BodyField{
			{Path: "user.id", Value: "stale-create-user-999"},
			{Path: "user.first_name", Value: "John"},
		},
	})
	if err != nil {
		t.Fatalf("GenerateMockResponse: %v", err)
	}
	if strings.Contains(res.Decoded, "stale-create-user-999") {
		t.Fatalf("stale body user.id must not override URL path: %s", res.Decoded)
	}
	if !strings.Contains(res.Decoded, "url-user-456") {
		t.Fatalf("decoded missing URL user id: %s", res.Decoded)
	}
}

func TestGenerateMockResponse_ListUsers_NextPageTokenRespectsFilter(t *testing.T) {
	svc := testDemoRunner(t)

	t.Run("no token when filtered page returns all matches", func(t *testing.T) {
		res, err := GenerateMockResponse(svc, &runner.RunReq{
			Method:       "GET",
			URL:          "/api/demo/users/list",
			ResponseType: "demo.v1.ListUsersResponse",
			Body: []types.BodyField{
				{Path: "page_size", Value: 2},
				{Path: "status_filter", Value: "USER_STATUS_INACTIVE"},
			},
		})
		if err != nil {
			t.Fatalf("GenerateMockResponse: %v", err)
		}
		if strings.Contains(res.Decoded, "token-page2") {
			t.Fatalf("expected empty next_page_token when all filtered users fit on one page, got: %s", res.Decoded)
		}
	})

	t.Run("token when more filtered matches remain", func(t *testing.T) {
		res, err := GenerateMockResponse(svc, &runner.RunReq{
			Method:       "GET",
			URL:          "/api/demo/users/list",
			ResponseType: "demo.v1.ListUsersResponse",
			Body: []types.BodyField{
				{Path: "page_size", Value: 2},
				{Path: "status_filter", Value: "USER_STATUS_ACTIVE"},
			},
		})
		if err != nil {
			t.Fatalf("GenerateMockResponse: %v", err)
		}
		if !strings.Contains(res.Decoded, "token-page2-size2") {
			t.Fatalf("expected next_page_token when filtered results exceed page_size, got: %s", res.Decoded)
		}
	})
}

func TestGenerateMockResponse_GrpcGetUser(t *testing.T) {
	svc := testDemoRunner(t)
	res, err := GenerateMockResponse(svc, &runner.RunReq{
		Method:       "POST",
		URL:          "http://demo.local/demo.v1.UserService/GetUser",
		ProtoMessage: "demo.v1.GetUserRequest",
		ResponseType: "demo.v1.GetUserResponse",
		Body: []types.BodyField{
			{Path: "user_id", Value: "lookup-42"},
		},
	})
	if err != nil {
		t.Fatalf("GenerateMockResponse: %v", err)
	}
	if !strings.Contains(res.Decoded, "lookup-42") {
		t.Fatalf("decoded missing user id: %s", res.Decoded)
	}
}
