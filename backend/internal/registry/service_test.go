package registry

import (
	"testing"
)

func TestRegistryService(t *testing.T) {
	// Create registry service
	registry := NewService()

	t.Run("NewService", func(t *testing.T) {
		if registry == nil {
			t.Error("Expected registry service, got nil")
		}
	})

	t.Run("ListMessageTypesEmpty", func(t *testing.T) {
		// Test that initially there are no message types
		messageTypes, err := registry.ListMessageTypes()
		if err != nil {
			t.Errorf("Failed to list message types: %v", err)
		}

		if len(messageTypes) != 0 {
			t.Errorf("Expected 0 message types initially, got %d", len(messageTypes))
		}
	})

	t.Run("GetMessageDescriptorNotFound", func(t *testing.T) {
		// Test getting a non-existent message descriptor
		descriptor, err := registry.GetMessageDescriptor("non.existent.Message")
		if err == nil {
			t.Error("Expected error when getting non-existent message type")
		}
		if descriptor != nil {
			t.Error("Expected nil descriptor for non-existent message type")
		}
	})
}

func TestWKTImportSupport(t *testing.T) {
	// This test verifies that:
	// 1. builtinWKT provides source text for protoparse (Stage 1)
	// 2. GlobalFiles provides descriptors for protodesc.NewFiles() (Stage 2)
	// 3. Both stages work together for all common WKT imports
	service := NewService()

	testProto := `
syntax = "proto3";
package test;

import "google/protobuf/timestamp.proto";
import "google/protobuf/duration.proto";
import "google/protobuf/any.proto";
import "google/protobuf/wrappers.proto";
import "google/protobuf/struct.proto";
import "google/protobuf/field_mask.proto";

message TestMessage {
  google.protobuf.Timestamp created_at = 1;
  google.protobuf.Duration timeout = 2;
  google.protobuf.Any payload = 3;
  google.protobuf.StringValue nullable_string = 4;
  google.protobuf.Struct metadata = 5;
  google.protobuf.FieldMask update_mask = 6;
}
`

	fileContents := map[string][]byte{
		"test.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	msgDesc, err := service.GetMessageDescriptor("test.TestMessage")
	if err != nil {
		t.Fatalf("GetMessageDescriptor failed: %v", err)
	}
	if msgDesc == nil {
		t.Fatal("Expected message descriptor, got nil")
	}
}

func TestSchemaServiceWKTDetection(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)

	testProto := `
syntax = "proto3";
package test;

import "google/protobuf/timestamp.proto";
import "google/protobuf/wrappers.proto";
import "google/protobuf/struct.proto";
import "google/protobuf/field_mask.proto";

message TestWKT {
  google.protobuf.Timestamp created_at = 1;
  google.protobuf.StringValue nullable_string = 2;
  google.protobuf.Struct metadata = 3;
  google.protobuf.FieldMask update_mask = 4;
}
`

	fileContents := map[string][]byte{
		"test_wkt.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	schema, err := schemaService.GetMessageSchema("test.TestWKT")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}

	for _, field := range schema.Fields {
		switch field.Name {
		case "created_at":
			if field.WKT == nil || field.WKT.Type != "Timestamp" {
				t.Errorf("created_at should be WKT Timestamp")
			}
			if field.WKT != nil && field.WKT.Format != "RFC3339" {
				t.Errorf("Timestamp should have Format RFC3339, got %q", field.WKT.Format)
			}
		case "nullable_string":
			if field.WKT == nil || field.WKT.Type != "Wrapper" {
				t.Errorf("nullable_string should be WKT Wrapper")
			}
			if field.WKT != nil && field.WKT.Format != "string" {
				t.Errorf("Wrapper should have Format string, got %q", field.WKT.Format)
			}
		case "metadata":
			if field.WKT == nil || field.WKT.Type != "Struct" {
				t.Errorf("metadata should be WKT Struct")
			}
		case "update_mask":
			if field.WKT == nil || field.WKT.Type != "FieldMask" {
				t.Errorf("update_mask should be WKT FieldMask")
			}
		}
	}
}

func TestProto3OptionalNotOneof(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)

	testProto := `
syntax = "proto3";
package test;

message TestOptional {
  optional string name = 1;
  optional int32 age = 2;

  oneof contact {
    string email = 3;
    string phone = 4;
  }
}
`

	fileContents := map[string][]byte{
		"test_optional.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	schema, err := schemaService.GetMessageSchema("test.TestOptional")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}

	// Should have exactly 1 oneof group (contact), not synthetic oneofs for proto3 optional.
	if len(schema.Oneofs) != 1 {
		t.Errorf("Expected 1 oneof group, got %d", len(schema.Oneofs))
	}
	if len(schema.Oneofs) > 0 && schema.Oneofs[0].Name != "contact" {
		t.Errorf("Expected oneof named 'contact', got %q", schema.Oneofs[0].Name)
	}

	// name and age fields should have HasPresence=true but no OneofIndex.
	for _, field := range schema.Fields {
		if field.Name == "name" || field.Name == "age" {
			if field.OneofIndex != nil {
				t.Errorf("proto3 optional field %s should not have OneofIndex", field.Name)
			}
			if !field.HasPresence {
				t.Errorf("proto3 optional field %s should have HasPresence=true", field.Name)
			}
		}
	}
}

func TestTransitiveWKTDependencies(t *testing.T) {
	service := NewService()

	// any.proto imports descriptor.proto transitively in GlobalFiles; ensure our dep recursion handles it.
	testProto := `
syntax = "proto3";
package test;

import "google/protobuf/any.proto";

message TestAny {
  google.protobuf.Any payload = 1;
}
`
	fileContents := map[string][]byte{
		"test_any.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("Failed to resolve transitive WKT dependencies: %v", err)
	}
}

func TestMultipleFilesSharedWKT(t *testing.T) {
	service := NewService()

	proto1 := `
syntax = "proto3";
package test1;
import "google/protobuf/timestamp.proto";
message Msg1 { google.protobuf.Timestamp ts = 1; }
`
	proto2 := `
syntax = "proto3";
package test2;
import "google/protobuf/timestamp.proto";
message Msg2 { google.protobuf.Timestamp ts = 1; }
`

	fileContents := map[string][]byte{
		"test1.proto": []byte(proto1),
		"test2.proto": []byte(proto2),
	}

	// Should not fail with duplicate descriptor errors.
	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("Failed with shared WKT imports: %v", err)
	}
}

func TestProtoWithoutWKT(t *testing.T) {
	service := NewService()

	testProto := `
syntax = "proto3";
package test;

message SimpleMessage {
  string name = 1;
  int32 count = 2;
}
`

	fileContents := map[string][]byte{
		"simple.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("Basic proto without WKT imports should still work: %v", err)
	}
}

func TestWrapperTypeSchema(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)

	testProto := `
syntax = "proto3";
package test;

import "google/protobuf/wrappers.proto";

message TestWrappers {
  google.protobuf.StringValue nullable_name = 1;
}
`

	fileContents := map[string][]byte{
		"test_wrappers.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	schema, err := schemaService.GetMessageSchema("test.TestWrappers")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}

	found := false
	for _, field := range schema.Fields {
		if field.Name == "nullable_name" {
			found = true
			if field.WKT == nil {
				t.Error("StringValue field should have WKT metadata")
				continue
			}
			if field.WKT.Type != "Wrapper" {
				t.Errorf("Expected WKT Type 'Wrapper', got %q", field.WKT.Type)
			}
			if field.WKT.Format != "string" {
				t.Errorf("Expected WKT Format 'string', got %q", field.WKT.Format)
			}
		}
	}
	if !found {
		t.Fatal("Expected to find field nullable_name in schema")
	}
}

func TestDeprecatedFieldIndicatorsInSchema(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)

	testProto := `
syntax = "proto3";
package test;

message DisbursementDetails {
  string CustomerID  = 10 [deprecated=true];
  string AddressID   = 20 [deprecated=true];
  string ActiveField = 30;
}
`

	fileContents := map[string][]byte{
		"deprecated_fields.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	schema, err := schemaService.GetMessageSchema("test.DisbursementDetails")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}

	var customerDeprecated *bool
	var addressDeprecated *bool
	var activeDeprecated *bool

	for _, field := range schema.Fields {
		switch field.Name {
		case "CustomerID":
			v := field.Deprecated
			customerDeprecated = &v
		case "AddressID":
			v := field.Deprecated
			addressDeprecated = &v
		case "ActiveField":
			v := field.Deprecated
			activeDeprecated = &v
		}
	}

	if customerDeprecated == nil || !*customerDeprecated {
		t.Fatalf("Expected CustomerID to be deprecated=true")
	}
	if addressDeprecated == nil || !*addressDeprecated {
		t.Fatalf("Expected AddressID to be deprecated=true")
	}
	if activeDeprecated == nil || *activeDeprecated {
		t.Fatalf("Expected ActiveField to be deprecated=false")
	}
}

func TestDeprecatedEnumValuesInSchema(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)

	testProto := `
syntax = "proto3";
package test;

enum Brand {
  Undefined_Brand = 0;
  HSA = 1;
  AHS = 2;
  ProConnect = 3;
  HomeServicePlan = 4 [deprecated=true];
  FTDR = 5;
  HBW210 = 6;
}

message TestEnum {
  Brand brand = 1;
}
`

	fileContents := map[string][]byte{
		"deprecated_enum.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	schema, err := schemaService.GetMessageSchema("test.TestEnum")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}

	var brandField *FieldSchema
	for i := range schema.Fields {
		if schema.Fields[i].Name == "brand" {
			brandField = &schema.Fields[i]
			break
		}
	}
	if brandField == nil {
		t.Fatal("Expected to find field brand in schema")
	}
	if brandField.Enum == nil {
		t.Fatal("Expected brand field to include enum schema")
	}
	if brandField.Enum.Name != "Brand" {
		t.Fatalf("Expected enum name Brand, got %q", brandField.Enum.Name)
	}

	foundDeprecated := false
	for _, v := range brandField.Enum.Values {
		if v.Name == "HomeServicePlan" {
			foundDeprecated = true
			if v.Number != 4 {
				t.Fatalf("Expected HomeServicePlan number=4, got %d", v.Number)
			}
			if !v.Deprecated {
				t.Fatalf("Expected HomeServicePlan deprecated=true")
			}
		}
	}
	if !foundDeprecated {
		t.Fatal("Expected to find enum value HomeServicePlan")
	}
}
