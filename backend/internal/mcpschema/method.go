package mcpschema

import (
	"fmt"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// ToolNameFromFullMethod converts a gRPC full method to a stable MCP tool name.
func ToolNameFromFullMethod(fullMethod string) string {
	s := strings.TrimPrefix(strings.TrimSpace(fullMethod), "/")
	s = strings.ReplaceAll(s, ".", "_")
	s = strings.ReplaceAll(s, "/", "_")
	return s
}

// MethodToTool builds an MCP tool definition for a single RPC method.
func MethodToTool(reg *registry.Service, fullMethod string) (*ToolDefinition, error) {
	if reg == nil {
		return nil, fmt.Errorf("registry is required")
	}
	methods, err := reg.ListRPCMethods()
	if err != nil {
		return nil, err
	}
	var method *types.RPCMethod
	for _, m := range methods {
		if m.FullMethod == fullMethod || "/"+m.FullMethod == fullMethod {
			method = m
			break
		}
	}
	if method == nil {
		return nil, fmt.Errorf("rpc method not found: %s", fullMethod)
	}
	return RPCMethodToTool(reg, method)
}

// RPCMethodToTool builds an MCP tool definition from a discovered RPCMethod.
func RPCMethodToTool(reg *registry.Service, method *types.RPCMethod) (*ToolDefinition, error) {
	if reg == nil || method == nil {
		return nil, fmt.Errorf("registry and method are required")
	}

	callType, interaction := TagsFromRPC(method)
	tool := &ToolDefinition{
		Name:             ToolNameFromFullMethod(method.FullMethod),
		Description:      stubDescription(method),
		FullMethod:       method.FullMethod,
		InputType:        method.InputType,
		CallType:         callType,
		InteractionModel: interaction,
	}

	if method.MethodType == "BIDI_STREAMING" {
		tool.NotYetInvocable = true
		return tool, nil
	}

	schemaSvc := reg.GetSchemaService()
	inputSchema, err := MessageToJSONSchema(schemaSvc, method.InputType)
	if err != nil {
		return nil, fmt.Errorf("input schema for %s: %w", method.InputType, err)
	}
	tool.InputSchema = inputSchema
	return tool, nil
}

// ListToolsFromRegistry returns MCP tool definitions for every RPC on the registry.
func ListToolsFromRegistry(reg *registry.Service) ([]*ToolDefinition, error) {
	if reg == nil {
		return nil, fmt.Errorf("registry is required")
	}
	methods, err := reg.ListRPCMethods()
	if err != nil {
		return nil, err
	}
	out := make([]*ToolDefinition, 0, len(methods))
	for _, m := range methods {
		tool, err := RPCMethodToTool(reg, m)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", m.FullMethod, err)
		}
		out = append(out, tool)
	}
	return out, nil
}

func stubDescription(method *types.RPCMethod) string {
	return fmt.Sprintf("%s (%s)", method.MethodName, method.InputType)
}
