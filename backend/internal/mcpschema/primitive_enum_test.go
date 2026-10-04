package mcpschema_test

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
)

func TestMessageToJSONSchema_PrimitivesAndEnum(t *testing.T) {
	proto := `syntax = "proto3";
package pe.v1;
enum Color { COLOR_UNSPECIFIED = 0; COLOR_RED = 1; COLOR_GREEN = 2; COLOR_BLUE = 3; }
message M {
  string name = 1;
  int32 count = 2;
  bool active = 3;
  Color color = 4;
}`
	reg := testRegistry(t, map[string]string{"pe.proto": proto})
	schema, err := mcpschema.MessageToJSONSchema(reg.GetSchemaService(), "pe.v1.M")
	if err != nil {
		t.Fatalf("MessageToJSONSchema: %v", err)
	}
	if schema["$schema"] != mcpschema.JSONSchemaDraft {
		t.Fatalf("expected $schema draft 2020-12")
	}
	props := schemaProps(t, schema)

	name, _ := props["name"].(map[string]any)
	if name["type"] != "string" {
		t.Fatalf("name type: %#v", name)
	}
	count, _ := props["count"].(map[string]any)
	if count["type"] != "integer" {
		t.Fatalf("count type: %#v", count)
	}
	active, _ := props["active"].(map[string]any)
	if active["type"] != "boolean" {
		t.Fatalf("active type: %#v", active)
	}
	color, _ := props["color"].(map[string]any)
	if color["type"] != "string" {
		t.Fatalf("color type: %#v", color)
	}
	enumVals, ok := color["enum"].([]string)
	if !ok {
		// json may decode as []any in tests — check via reflection path
		if raw, ok := color["enum"].([]any); ok && len(raw) == 4 {
			if raw[1] != "COLOR_RED" {
				t.Fatalf("enum values: %#v", raw)
			}
		} else {
			t.Fatalf("color enum: %#v", color["enum"])
		}
	} else if len(enumVals) != 4 || enumVals[1] != "COLOR_RED" {
		t.Fatalf("enum values: %#v", enumVals)
	}
}
