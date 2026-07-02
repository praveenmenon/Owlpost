package mcpschema_test

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
)

func TestMessageToJSONSchema_WKT(t *testing.T) {
	proto := `syntax = "proto3";
package wkt.v1;
import "google/protobuf/timestamp.proto";
import "google/protobuf/duration.proto";
import "google/protobuf/empty.proto";
import "google/protobuf/wrappers.proto";
message M {
  google.protobuf.Timestamp ts = 1;
  google.protobuf.Duration dur = 2;
  google.protobuf.Empty empty = 3;
  google.protobuf.StringValue label = 4;
}`
	reg := testRegistry(t, map[string]string{"wkt.proto": proto})
	schema, err := mcpschema.MessageToJSONSchema(reg.GetSchemaService(), "wkt.v1.M")
	if err != nil {
		t.Fatalf("MessageToJSONSchema: %v", err)
	}
	props := schemaProps(t, schema)

	ts, _ := props["ts"].(map[string]any)
	if ts["type"] != "string" || ts["format"] != "date-time" {
		t.Fatalf("timestamp: %#v", ts)
	}
	dur, _ := props["dur"].(map[string]any)
	if dur["type"] != "string" {
		t.Fatalf("duration: %#v", dur)
	}
	empty, _ := props["empty"].(map[string]any)
	if empty["maxProperties"] != float64(0) && empty["maxProperties"] != 0 {
		t.Fatalf("empty: %#v", empty)
	}
	label, _ := props["label"].(map[string]any)
	types, ok := label["type"].([]any)
	if !ok || len(types) != 2 {
		t.Fatalf("wrapper nullable type: %#v", label)
	}
}
