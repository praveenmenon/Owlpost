package mcp_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func assertNoInternalFields(t *testing.T, raw string) {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		t.Fatalf("unmarshal for leak check: %v", err)
	}
	forbidden := []string{"id", "collectionId", "requestId", "home", "runSchema", "grpcFullMethod"}
	walkJSON(t, v, forbidden, "")
}

func walkJSON(t *testing.T, v any, forbidden []string, path string) {
	t.Helper()
	switch node := v.(type) {
	case map[string]any:
		for k, child := range node {
			full := k
			if path != "" {
				full = path + "." + k
			}
			for _, f := range forbidden {
				if k == f {
					t.Fatalf("internal field %q present at %s", k, full)
				}
			}
			walkJSON(t, child, forbidden, full)
		}
	case []any:
		for i, child := range node {
			walkJSON(t, child, forbidden, path+"["+strconv.Itoa(i)+"]")
		}
	}
}

const testCollectionName = "Sample Collection"

func TestCall_ListCollections(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_list_collections", map[string]any{})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	assertNoInternalFields(t, text)

	var out struct {
		Collections []struct {
			Name         string `json:"name"`
			RequestCount int    `json:"requestCount"`
		} `json:"collections"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("unmarshal: %v\n%s", err, text)
	}
	if len(out.Collections) != 1 || out.Collections[0].Name != testCollectionName {
		t.Fatalf("collections: %#v", out.Collections)
	}
}

func TestCall_ListRequests_ProtoLoadFailure(t *testing.T) {
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	collection := `{
  "version": 1,
  "id": "bad-proto",
  "name": "Bad Proto Collection",
  "requests": [{"id": "r1", "name": "Unary RPC", "url": "localhost:50051", "grpcFullMethod": "demo.v1.UserService/GetUser"}]
}`
	if err := os.WriteFile(filepath.Join(colDir, "bad-proto.json"), []byte(collection), 0o644); err != nil {
		t.Fatal(err)
	}
	protoDir := filepath.Join(colDir, "bad-proto", "protos")
	if err := os.MkdirAll(protoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(protoDir, "bad.proto"), []byte("this is not valid proto syntax"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)

	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_list_requests", map[string]any{
		"collectionName": "Bad Proto Collection",
	})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}

	var out struct {
		Requests []struct {
			Name            string `json:"name"`
			Invocable       bool   `json:"invocable"`
			InvocableReason string `json:"invocableReason"`
		} `json:"requests"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("unmarshal: %v\n%s", err, text)
	}
	if len(out.Requests) != 1 {
		t.Fatalf("requests: %#v", out.Requests)
	}
	req := out.Requests[0]
	if req.Invocable {
		t.Fatal("expected not invocable")
	}
	if req.InvocableReason == "" || req.InvocableReason == "proto registry not loaded" {
		t.Fatalf("expected actual load error in invocableReason, got %q", req.InvocableReason)
	}
}

func TestCall_ListRequests_RequiredVariables(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_list_requests", map[string]any{
		"collectionName": testCollectionName,
	})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	assertNoInternalFields(t, text)

	var out struct {
		CollectionName string `json:"collectionName"`
		Requests       []struct {
			Name              string `json:"name"`
			Transport         string `json:"transport"`
			RequiredVariables []struct {
				Name string `json:"name"`
			} `json:"requiredVariables"`
			Invocable bool `json:"invocable"`
		} `json:"requests"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if out.CollectionName != testCollectionName {
		t.Fatalf("collectionName: %q", out.CollectionName)
	}
	var withVar, streamReq *struct {
		Name              string `json:"name"`
		Transport         string `json:"transport"`
		RequiredVariables []struct {
			Name string `json:"name"`
		} `json:"requiredVariables"`
		Invocable bool `json:"invocable"`
	}
	for i := range out.Requests {
		switch out.Requests[i].Name {
		case "With Var":
			withVar = &out.Requests[i]
		case "Stream RPC":
			streamReq = &out.Requests[i]
		}
	}
	if withVar == nil {
		t.Fatal("missing With Var request")
	}
	if len(withVar.RequiredVariables) != 1 || withVar.RequiredVariables[0].Name != "host" {
		t.Fatalf("requiredVariables: %#v", withVar.RequiredVariables)
	}
	if streamReq == nil {
		t.Fatal("missing Stream RPC request")
	}
	if streamReq.Transport != "gRPC" || streamReq.Invocable {
		t.Fatalf("stream request: transport=%q invocable=%v", streamReq.Transport, streamReq.Invocable)
	}
}

func TestCall_RunSavedRequest_MissingVariable(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_run_saved_request", map[string]any{
		"collectionName": testCollectionName,
		"requestName":    "With Var",
		"variables":      map[string]any{},
	})
	if !isErr {
		t.Fatalf("expected MCP error, got: %s", text)
	}
	if !strings.Contains(text, "host") {
		t.Fatalf("expected missing host error, got: %s", text)
	}
}

func TestCall_RunSavedRequest_GetUser(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_run_saved_request", map[string]any{
		"collectionName": testCollectionName,
		"requestName":    "Get User (Decoded Response)",
	})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	assertNoInternalFields(t, text)

	var out struct {
		OK        bool   `json:"ok"`
		Transport string `json:"transport"`
		Status    int    `json:"status"`
		Decoded   string `json:"decoded"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("unmarshal: %v\n%s", err, text)
	}
	if !out.OK {
		t.Fatalf("ok=false status=%d", out.Status)
	}
	if out.Transport != "HTTP" {
		t.Fatalf("transport: %q", out.Transport)
	}
	if out.Status < 200 || out.Status >= 300 {
		t.Fatalf("status: %d", out.Status)
	}
	if out.Decoded == "" {
		t.Fatal("expected decoded body")
	}
}

func TestCall_RunCollection_Summary(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_run_collection", map[string]any{
		"collectionName": testCollectionName,
	})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	assertNoInternalFields(t, text)

	var out struct {
		CollectionName string `json:"collectionName"`
		Results        []struct {
			RequestName string `json:"requestName"`
			OK          bool   `json:"ok"`
			Error       string `json:"error"`
		} `json:"results"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if out.CollectionName != testCollectionName {
		t.Fatalf("collectionName: %q", out.CollectionName)
	}
	if len(out.Results) != 5 {
		t.Fatalf("expected 5 results, got %d", len(out.Results))
	}
	okCount := 0
	for _, r := range out.Results {
		if r.OK {
			okCount++
		}
		if r.RequestName == "" {
			t.Fatal("expected requestName on each result")
		}
	}
	if okCount < 2 {
		t.Fatalf("expected multiple successful demo runs, got ok=%d results=%#v", okCount, out.Results)
	}
}

func TestCall_RunSavedRequest_HTTPConnectionFailure(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_run_saved_request", map[string]any{
		"collectionName": testCollectionName,
		"requestName":    "Unreachable HTTP",
	})
	if isErr {
		t.Fatalf("expected structured JSON, got MCP error: %s", text)
	}
	assertNoInternalFields(t, text)

	var out struct {
		OK          bool   `json:"ok"`
		Transport   string `json:"transport"`
		FailureKind string `json:"failureKind"`
		ErrorMessage string `json:"errorMessage"`
		Decoded     string `json:"decoded"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("unmarshal: %v\n%s", err, text)
	}
	if out.OK {
		t.Fatalf("expected ok=false, got: %s", text)
	}
	if out.Transport != "HTTP" || out.FailureKind != "connection" {
		t.Fatalf("transport/failureKind: transport=%q failureKind=%q", out.Transport, out.FailureKind)
	}
	if out.Decoded != "" || out.ErrorMessage == "" {
		t.Fatalf("decoded=%q errorMessage=%q", out.Decoded, out.ErrorMessage)
	}
}

func TestCall_RejectStreaming(t *testing.T) {
	setupMCPWorkspace(t)
	session, cleanup := connectTestServer(t)
	defer cleanup()

	text, isErr := callToolText(t, session, "owlpost_run_saved_request", map[string]any{
		"collectionName": testCollectionName,
		"requestName":    "Stream RPC",
	})
	if !isErr {
		t.Fatalf("expected error for streaming RPC, got: %s", text)
	}
	if !strings.Contains(strings.ToLower(text), "not yet supported") && !strings.Contains(strings.ToLower(text), "not invocable") {
		t.Fatalf("expected streaming rejection message, got: %s", text)
	}
}
