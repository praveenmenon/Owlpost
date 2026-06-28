package mcpschema_test

import (
	"encoding/json"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
)

func TestMessageToJSONSchema_Oneof(t *testing.T) {
	proto := `syntax = "proto3";
package oo.v1;
message M {
  string id = 1;
  oneof contact {
    string email = 2;
    string phone = 3;
    string fax = 4;
  }
}`
	reg := testRegistry(t, map[string]string{"oo.proto": proto})
	schema, err := mcpschema.MessageToJSONSchema(reg.GetSchemaService(), "oo.v1.M")
	if err != nil {
		t.Fatalf("MessageToJSONSchema: %v", err)
	}

	allOf, ok := schema["allOf"].([]mcpschema.JSONSchema)
	if !ok {
		raw, _ := json.Marshal(schema)
		t.Fatalf("expected allOf wrapper, got %s", raw)
	}
	if len(allOf) != 2 {
		t.Fatalf("expected 2 allOf entries, got %d", len(allOf))
	}

	baseProps, ok := allOf[0]["properties"].(map[string]any)
	if !ok || baseProps["id"] == nil {
		t.Fatalf("base properties missing id: %#v", allOf[0])
	}

	oneOf, ok := allOf[1]["oneOf"].([]mcpschema.JSONSchema)
	if !ok || len(oneOf) != 3 {
		t.Fatalf("expected 3 oneOf branches, got %#v", allOf[1]["oneOf"])
	}

	for i, branch := range oneOf {
		req, ok := branch["required"].([]string)
		if !ok || len(req) != 1 {
			t.Fatalf("branch %d required: %#v", i, branch["required"])
		}
		props, ok := branch["properties"].(map[string]any)
		if !ok || len(props) != 1 {
			t.Fatalf("branch %d properties: %#v", i, props)
		}
	}
}
