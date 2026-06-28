package mcpschema_test

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

func demoRegistry(t *testing.T) *registry.Service {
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
	return testRegistry(t, map[string]string{"demo.proto": string(content)})
}

func TestTagsFromRPC_DemoMethods(t *testing.T) {
	reg := demoRegistry(t)
	tools, err := mcpschema.ListToolsFromRegistry(reg)
	if err != nil {
		t.Fatalf("ListToolsFromRegistry: %v", err)
	}
	if len(tools) != 5 {
		t.Fatalf("expected 5 tools, got %d", len(tools))
	}

	byMethod := make(map[string]*mcpschema.ToolDefinition)
	for _, tool := range tools {
		byMethod[tool.FullMethod] = tool
	}

	expectations := []struct {
		fullMethod string
		callType   mcpschema.CallType
		model      mcpschema.InteractionModel
		invocable  bool
	}{
		{"demo.v1.UserService/CreateUser", mcpschema.CallTypeUnary, mcpschema.InteractionAtomic, true},
		{"demo.v1.UserService/GetUser", mcpschema.CallTypeUnary, mcpschema.InteractionAtomic, true},
		{"demo.v1.UserService/StreamUsers", mcpschema.CallTypeServer, mcpschema.InteractionCollect, true},
		{"demo.v1.UserService/BatchCreateUsers", mcpschema.CallTypeClient, mcpschema.InteractionBatch, true},
		{"demo.v1.UserService/WatchUser", mcpschema.CallTypeBidi, mcpschema.InteractionSession, false},
	}

	for _, exp := range expectations {
		tool, ok := byMethod[exp.fullMethod]
		if !ok {
			t.Fatalf("missing tool for %s", exp.fullMethod)
		}
		if tool.CallType != exp.callType {
			t.Errorf("%s callType: got %q want %q", exp.fullMethod, tool.CallType, exp.callType)
		}
		if tool.InteractionModel != exp.model {
			t.Errorf("%s interactionModel: got %q want %q", exp.fullMethod, tool.InteractionModel, exp.model)
		}
		if exp.invocable {
			if tool.NotYetInvocable {
				t.Errorf("%s should be invocable", exp.fullMethod)
			}
			if tool.InputSchema == nil || !hasInputSchemaRoot(tool.InputSchema) {
				t.Errorf("%s missing valid inputSchema root", exp.fullMethod)
			}
		} else {
			if !tool.NotYetInvocable {
				t.Errorf("%s should be notYetInvocable", exp.fullMethod)
			}
			if tool.InputSchema != nil {
				t.Errorf("%s should not have inputSchema in schema-only build", exp.fullMethod)
			}
		}
	}
}

func TestMethodToTool_ByFullMethod(t *testing.T) {
	reg := demoRegistry(t)
	tool, err := mcpschema.MethodToTool(reg, "demo.v1.UserService/CreateUser")
	if err != nil {
		t.Fatalf("MethodToTool: %v", err)
	}
	if tool.Name != "demo_v1_UserService_CreateUser" {
		t.Fatalf("tool name: %q", tool.Name)
	}
	if tool.InputType != "demo.v1.CreateUserRequest" {
		t.Fatalf("input type: %q", tool.InputType)
	}
}

func hasInputSchemaRoot(schema mcpschema.JSONSchema) bool {
	if schema == nil {
		return false
	}
	if schema["type"] == "object" {
		return true
	}
	switch entries := schema["allOf"].(type) {
	case []any:
		for _, entry := range entries {
			if obj, ok := entry.(map[string]any); ok && obj["type"] == "object" {
				return true
			}
		}
	case []map[string]any:
		for _, obj := range entries {
			if obj["type"] == "object" {
				return true
			}
		}
	}
	return schema["$schema"] != nil && len(schema) > 1
}
