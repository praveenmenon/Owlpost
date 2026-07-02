package mcp_test

import (
	"context"
	"slices"
	"testing"
)

func TestServer_Initialize_Stdio(t *testing.T) {
	session, cleanup := connectTestServer(t)
	defer cleanup()

	init := session.InitializeResult()
	if init == nil {
		t.Fatal("expected initialize result")
	}
	if init.ServerInfo.Name != "owlpost" {
		t.Fatalf("server name: %q", init.ServerInfo.Name)
	}
}

func TestToolsList_FourWorkspaceTools(t *testing.T) {
	session, cleanup := connectTestServer(t)
	defer cleanup()

	res, err := session.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatalf("ListTools: %v", err)
	}
	want := []string{
		"owlpost_list_collections",
		"owlpost_list_requests",
		"owlpost_run_saved_request",
		"owlpost_run_collection",
	}
	names := make([]string, 0, len(res.Tools))
	for _, tool := range res.Tools {
		names = append(names, tool.Name)
	}
	slices.Sort(names)
	slices.Sort(want)
	if !slices.Equal(names, want) {
		t.Fatalf("tools: got %v want %v", names, want)
	}
}
