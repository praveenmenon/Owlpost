package mcpschema_test

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
)

func TestMessageToJSONSchema_NestedRepeatedMap(t *testing.T) {
	proto := `syntax = "proto3";
package nr.v1;
message Inner { string value = 1; }
message M {
  Inner nested = 1;
  repeated string tags = 2;
  map<string, Inner> items = 3;
}`
	reg := testRegistry(t, map[string]string{"nr.proto": proto})
	schema, err := mcpschema.MessageToJSONSchema(reg.GetSchemaService(), "nr.v1.M")
	if err != nil {
		t.Fatalf("MessageToJSONSchema: %v", err)
	}
	props := schemaProps(t, schema)

	nested, _ := props["nested"].(map[string]any)
	if nested["type"] != "object" {
		t.Fatalf("nested should be object: %#v", nested)
	}
	nestedProps, ok := nested["properties"].(map[string]any)
	if !ok || nestedProps["value"] == nil {
		t.Fatalf("nested.properties: %#v", nested)
	}

	tags, _ := props["tags"].(map[string]any)
	if tags["type"] != "array" {
		t.Fatalf("tags: %#v", tags)
	}
	tagItems, ok := tags["items"].(map[string]any)
	if !ok || tagItems["type"] != "string" {
		t.Fatalf("tags items: %#v", tags["items"])
	}

	itemsMap, _ := props["items"].(map[string]any)
	if itemsMap["type"] != "object" {
		t.Fatalf("items map: %#v", itemsMap)
	}
	addl, ok := itemsMap["additionalProperties"].(map[string]any)
	if !ok || addl["type"] != "object" {
		t.Fatalf("items additionalProperties: %#v", itemsMap["additionalProperties"])
	}
}
