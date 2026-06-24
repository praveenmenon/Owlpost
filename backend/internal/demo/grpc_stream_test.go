package demo

import (
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestGenerateMockServerStream_StreamUsers(t *testing.T) {
	svc := testDemoRunner(t)
	chunks, err := GenerateMockServerStream(svc, &runner.RunReq{
		URL:          "http://demo.local/demo.v1.UserService/StreamUsers",
		ProtoMessage: "demo.v1.ListUsersRequest",
		Body: []types.BodyField{
			{Path: "page_size", Value: 2},
			{Path: "status_filter", Value: "USER_STATUS_ACTIVE"},
		},
	})
	if err != nil {
		t.Fatalf("GenerateMockServerStream: %v", err)
	}
	if len(chunks) != 2 {
		t.Fatalf("expected 2 chunks, got %d", len(chunks))
	}
}

func TestGenerateMockServerStream_HostOnlyDemoURLFails(t *testing.T) {
	svc := testDemoRunner(t)
	_, err := GenerateMockServerStream(svc, &runner.RunReq{
		URL:  "demo.local:50051",
		Body: []types.BodyField{{Path: "page_size", Value: 2}},
	})
	if err == nil {
		t.Fatal("expected error for host-only demo gRPC URL")
	}
	if !strings.Contains(err.Error(), "not a demo gRPC URL") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestGenerateMockClientStream_BatchCreateUsers(t *testing.T) {
	svc := testDemoRunner(t)
	res, err := GenerateMockClientStreamResponse(svc, "/demo.v1.UserService/BatchCreateUsers", [][]types.BodyField{
		{{Path: "user.id", Value: "a-1"}, {Path: "user.first_name", Value: "Ada"}},
		{{Path: "user.id", Value: "b-2"}, {Path: "user.first_name", Value: "Bob"}},
	})
	if err != nil {
		t.Fatalf("GenerateMockClientStreamResponse: %v", err)
	}
	if res.Status != 200 {
		t.Fatalf("status=%d", res.Status)
	}
	if !strings.Contains(res.Decoded, "a-1") || !strings.Contains(res.Decoded, "b-2") {
		t.Fatalf("decoded missing ids: %s", res.Decoded)
	}
}

func TestGenerateMockBidiStreamChunk_WatchUser(t *testing.T) {
	svc := testDemoRunner(t)
	chunk, err := GenerateMockBidiStreamChunk(svc, "/demo.v1.UserService/WatchUser", []types.BodyField{
		{Path: "user_id", Value: "watch-1"},
		{Path: "action", Value: "subscribe"},
	}, 0)
	if err != nil {
		t.Fatalf("GenerateMockBidiStreamChunk: %v", err)
	}
	if chunk == "" {
		t.Fatal("expected chunk")
	}
}
