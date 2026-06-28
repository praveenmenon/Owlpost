// Package mcpschema transforms protobuf RPC methods into MCP-compatible tool definitions
// with JSON Schema Draft 2020-12 inputSchema documents.
package mcpschema

// JSONSchemaDraft is the $schema URI for generated inputSchema documents.
const JSONSchemaDraft = "https://json-schema.org/draft/2020-12/schema"

// JSONSchema is a JSON Schema Draft 2020-12 document (object root).
type JSONSchema = map[string]any

// CallType identifies the gRPC streaming shape of an RPC method.
type CallType string

const (
	CallTypeUnary  CallType = "unary"
	CallTypeServer CallType = "server"
	CallTypeClient CallType = "client"
	CallTypeBidi   CallType = "bidi"
)

// InteractionModel describes how an agent invokes the tool (decisions vs clicks).
type InteractionModel string

const (
	InteractionAtomic  InteractionModel = "atomic"
	InteractionCollect InteractionModel = "collect"
	InteractionBatch   InteractionModel = "batch"
	InteractionSession InteractionModel = "session"
)

// ToolDefinition is an MCP tool descriptor for one RPC method.
type ToolDefinition struct {
	Name             string           `json:"name"`
	Description      string           `json:"description,omitempty"`
	FullMethod       string           `json:"fullMethod"`
	InputType        string           `json:"inputType,omitempty"`
	CallType         CallType         `json:"callType"`
	InteractionModel InteractionModel `json:"interactionModel"`
	InputSchema      JSONSchema       `json:"inputSchema,omitempty"`
	NotYetInvocable  bool             `json:"notYetInvocable,omitempty"`
}
