package runner

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// readTestProto reads a proto file from the repository's test_protos directory.
func readTestProto(t *testing.T, rel string) []byte {
	t.Helper()
	// Tests in this package run from backend/internal/runner, so go up 3 levels
	base := filepath.Join("..", "..", "..", "test_protos", "sample_proto_test_files")
	path := filepath.Join(base, rel)
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read test proto %s: %v", path, err)
	}
	return b
}

// setupRegistryForPaymentMethod registers the sample payment method protos into a registry service.
func setupRegistryForPaymentMethod(t *testing.T) *registry.Service {
	t.Helper()
	reg := registry.NewService()

	files := map[string][]byte{
		// Provide flat filenames; RegisterFromVirtualFS rewrites imports to these actual filenames
		"payment3_common.proto": readTestProto(t, "payment3_common.proto"),
		"common.proto":          readTestProto(t, "common.proto"),
		// The main file under test
		"payment3_paymentmethod.proto": readTestProto(t, "payment3_paymentmethod.proto"),
	}

	if err := reg.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("failed to register protos: %v", err)
	}
	return reg
}

func TestEncodeProtobufBody_TimestampMapConverted(t *testing.T) {
	reg := setupRegistryForPaymentMethod(t)
	svc := NewService(reg)

	// Construct a minimal but representative body with google.protobuf.Timestamp fields
	body := map[string]interface{}{
		"paymentMethod": map[string]interface{}{
			"paymentMethodID":  "pm_test",
			"includedInWallet": true,
			"brand":            "HSA",
			"details": map[string]interface{}{
				"type":   "PayPal",
				"paypal": map[string]interface{}{"email": "a@b.com"},
			},
			// DatabaseRecord has several timestamps; exercise at least one
			"db": map[string]interface{}{
				"createdAt": map[string]interface{}{"seconds": 6, "nanos": 7},
				"deletedAt": map[string]interface{}{"seconds": 0, "nanos": 0},
			},
			"processor": map[string]interface{}{
				"processor": "Braintree",
				"braintree": map[string]interface{}{"nonce": "n_123"},
			},
		},
	}

	// Encode; should succeed and not raise the previous protojson syntax error
	bytes, err := svc.encodeProtobufBody("payment3_paymentmethodpb.CreateUpdatePaymentMethodRequest", body, nil)
	if err != nil {
		t.Fatalf("encodeProtobufBody failed: %v", err)
	}
	if len(bytes) == 0 {
		t.Fatalf("encodeProtobufBody returned empty payload")
	}

	// Decode back to JSON using the service helper and ensure Timestamp is RFC3339 string
	jsonStr, err := svc.decodeProtobufResponse("payment3_paymentmethodpb.CreateUpdatePaymentMethodRequest", bytes)
	if err != nil {
		t.Fatalf("decodeProtobufResponse failed: %v", err)
	}

	// Expect RFC3339Nano representation for 6s + 7ns since epoch (spacing may vary)
	if !strings.Contains(jsonStr, "1970-01-01T00:00:06.000000007Z") {
		t.Fatalf("expected RFC3339 timestamp in JSON, got: %s", jsonStr)
	}
}

func TestEncodeProtobufBody_TimestampNestedStripeCauDate(t *testing.T) {
	reg := setupRegistryForPaymentMethod(t)
	svc := NewService(reg)

	body := map[string]interface{}{
		"paymentMethod": map[string]interface{}{
			"paymentMethodID":  "pm_test",
			"includedInWallet": true,
			"brand":            "HSA",
			"details": map[string]interface{}{
				"type":   "PayPal",
				"paypal": map[string]interface{}{"email": "a@b.com"},
			},
			"processor": map[string]interface{}{
				"processor": "Stripe",
				"stripe": map[string]interface{}{
					"cauDate": map[string]interface{}{"seconds": 6, "nanos": 7},
				},
			},
		},
	}

	bytes, err := svc.encodeProtobufBody("payment3_paymentmethodpb.CreateUpdatePaymentMethodRequest", body, nil)
	if err != nil {
		t.Fatalf("encodeProtobufBody failed: %v", err)
	}
	if len(bytes) == 0 {
		t.Fatalf("encodeProtobufBody returned empty payload")
	}

	jsonStr, err := svc.decodeProtobufResponse("payment3_paymentmethodpb.CreateUpdatePaymentMethodRequest", bytes)
	if err != nil {
		t.Fatalf("decodeProtobufResponse failed: %v", err)
	}

	if !strings.Contains(jsonStr, "1970-01-01T00:00:06.000000007Z") {
		t.Fatalf("expected RFC3339 cauDate in JSON, got: %s", jsonStr)
	}
}

func TestEncodeProtobufBody_StringCoercionForNumbers(t *testing.T) {
	reg := setupRegistryForPaymentMethod(t)
	svc := NewService(reg)

	// contractID is a string in proto. Provide it as a number and ensure it is coerced.
	body := map[string]interface{}{
		"paymentMethod": map[string]interface{}{
			"paymentMethodID": "pm_test",
			"brand":           "HSA",
			"details": map[string]interface{}{
				"type":   "PayPal",
				"paypal": map[string]interface{}{"email": "a@b.com"},
			},
			"owner": map[string]interface{}{
				"ownerIdentity": map[string]interface{}{
					"type": "ContractIdentityType",
					"contractIdentity": map[string]interface{}{
						"contractID": 123456788,
					},
				},
			},
		},
	}

	bytes, err := svc.encodeProtobufBody("payment3_paymentmethodpb.CreateUpdatePaymentMethodRequest", body, nil)
	if err != nil {
		t.Fatalf("encodeProtobufBody failed: %v", err)
	}
	if len(bytes) == 0 {
		t.Fatalf("encodeProtobufBody returned empty payload")
	}

	jsonStr, err := svc.decodeProtobufResponse("payment3_paymentmethodpb.CreateUpdatePaymentMethodRequest", bytes)
	if err != nil {
		t.Fatalf("decodeProtobufResponse failed: %v", err)
	}

	// Be tolerant of pretty-print spacing
	if !(strings.Contains(jsonStr, "\"contractID\"") && strings.Contains(jsonStr, "\"123456788\"")) {
		t.Fatalf("expected numeric contractID to be coerced to string, got: %s", jsonStr)
	}
}

// ---------------------------------------------------------------------------
// Category F: Runner integration tests for encode/decode round-trips
// ---------------------------------------------------------------------------

func setupSimpleRegistry(t *testing.T, protoContent string) *registry.Service {
	t.Helper()
	reg := registry.NewService()
	if err := reg.RegisterFromVirtualFS(map[string][]byte{
		"test.proto": []byte(protoContent),
	}); err != nil {
		t.Fatalf("failed to register proto: %v", err)
	}
	return reg
}

func TestEncodeDecodeProtobuf_EmptyMessage(t *testing.T) {
	reg := setupSimpleRegistry(t, `syntax = "proto3"; package rt; message Empty {}`)
	svc := NewService(reg)

	encoded, err := svc.encodeProtobufBody("rt.Empty", map[string]interface{}{}, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.Empty", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "{") {
		t.Errorf("Expected JSON object, got: %s", decoded)
	}
}

func TestEncodeDecodeProtobuf_RepeatedField(t *testing.T) {
	reg := setupSimpleRegistry(t, `syntax = "proto3"; package rt; message M { repeated string items = 1; }`)
	svc := NewService(reg)

	body := map[string]interface{}{
		"items": []interface{}{"a", "b", "c"},
	}
	encoded, err := svc.encodeProtobufBody("rt.M", body, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.M", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "\"a\"") || !strings.Contains(decoded, "\"b\"") || !strings.Contains(decoded, "\"c\"") {
		t.Errorf("Expected array items in decoded JSON, got: %s", decoded)
	}
}

func TestEncodeDecodeProtobuf_NestedMessage(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
message Inner { string val = 1; }
message Outer { Inner child = 1; }
`)
	svc := NewService(reg)

	body := map[string]interface{}{
		"child": map[string]interface{}{"val": "hello"},
	}
	encoded, err := svc.encodeProtobufBody("rt.Outer", body, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.Outer", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "hello") {
		t.Errorf("Expected nested value in decoded JSON, got: %s", decoded)
	}
}

func TestEncodeDecodeProtobuf_EnumField(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
enum Color { RED = 0; GREEN = 1; BLUE = 2; }
message M { Color color = 1; }
`)
	svc := NewService(reg)

	body := map[string]interface{}{
		"color": "GREEN",
	}
	encoded, err := svc.encodeProtobufBody("rt.M", body, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.M", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "GREEN") {
		t.Errorf("Expected enum name GREEN in decoded JSON, got: %s", decoded)
	}
}

func TestEncodeDecodeProtobuf_OneofField(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
message M {
  oneof contact { string email = 1; string phone = 2; }
}
`)
	svc := NewService(reg)

	body := map[string]interface{}{
		"email": "test@example.com",
	}
	encoded, err := svc.encodeProtobufBody("rt.M", body, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.M", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "test@example.com") {
		t.Errorf("Expected oneof email in decoded JSON, got: %s", decoded)
	}
	if strings.Contains(decoded, "phone") {
		t.Errorf("phone should not appear when email is set, got: %s", decoded)
	}
}

func TestCleanBodyForProtobufWithDescriptor_OneofSnakeVsCamelOrdering(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
message M {
  oneof choice {
    string foo_bar = 1;
    string baz = 2;
  }
}
`)
	svc := NewService(reg)
	msgDesc, err := reg.GetMessageDescriptor("rt.M")
	if err != nil {
		t.Fatalf("get descriptor failed: %v", err)
	}

	body := map[string]interface{}{
		"baz":     "older-other-field",
		"foo_bar": "older-snake",
		"fooBar":  "newer-camel",
	}
	originalFields := []types.BodyField{
		{Path: "baz", Value: "older-other-field"},
		{Path: "foo_bar", Value: "older-snake"},
		{Path: "fooBar", Value: "newer-camel"},
	}

	cleanedAny := svc.cleanBodyForProtobufWithDescriptor(msgDesc, body, originalFields)
	cleaned, ok := cleanedAny.(map[string]interface{})
	if !ok {
		t.Fatalf("expected cleaned body map, got %T", cleanedAny)
	}

	if _, exists := cleaned["baz"]; exists {
		t.Fatalf("expected baz to be pruned from oneof, got cleaned=%v", cleaned)
	}
	if _, exists := cleaned["foo_bar"]; exists {
		t.Fatalf("expected older snake_case key to be pruned, got cleaned=%v", cleaned)
	}
	if v, exists := cleaned["fooBar"]; !exists || v != "newer-camel" {
		t.Fatalf("expected newer camelCase oneof key to be kept, got cleaned=%v", cleaned)
	}
}

func TestCleanBodyForProtobufWithDescriptor_OneofSingleFieldPrunesDuplicateKeyVariants(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
message M {
  oneof choice {
    string foo_bar = 1;
    string baz = 2;
  }
}
`)
	svc := NewService(reg)
	msgDesc, err := reg.GetMessageDescriptor("rt.M")
	if err != nil {
		t.Fatalf("get descriptor failed: %v", err)
	}

	body := map[string]interface{}{
		"foo_bar": "older-snake",
		"fooBar":  "newer-camel",
	}
	originalFields := []types.BodyField{
		{Path: "foo_bar", Value: "older-snake"},
		{Path: "fooBar", Value: "newer-camel"},
	}

	cleanedAny := svc.cleanBodyForProtobufWithDescriptor(msgDesc, body, originalFields)
	cleaned, ok := cleanedAny.(map[string]interface{})
	if !ok {
		t.Fatalf("expected cleaned body map, got %T", cleanedAny)
	}

	if _, exists := cleaned["foo_bar"]; exists {
		t.Fatalf("expected snake_case variant to be pruned when camelCase is newer, got cleaned=%v", cleaned)
	}
	if v, exists := cleaned["fooBar"]; !exists || v != "newer-camel" {
		t.Fatalf("expected camelCase variant to be kept, got cleaned=%v", cleaned)
	}
}

func TestCleanBodyForProtobufWithDescriptor_OneofProtoPathIndexIgnoredWhenProtoKeyAbsent(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
message M {
  oneof choice {
    string foo_bar = 1;
    string baz = 2;
  }
}
`)
	svc := NewService(reg)
	msgDesc, err := reg.GetMessageDescriptor("rt.M")
	if err != nil {
		t.Fatalf("get descriptor failed: %v", err)
	}

	body := map[string]interface{}{
		"fooBar": "older-camel",
		"baz":    "newer-baz",
	}
	originalFields := []types.BodyField{
		{Path: "fooBar", Value: "older-camel"},
		{Path: "baz", Value: "newer-baz"},
		// Unrelated path that only shares proto-name prefix; must NOT bias selection.
		{Path: "foo_bar_extra", Value: "noise"},
	}

	cleanedAny := svc.cleanBodyForProtobufWithDescriptor(msgDesc, body, originalFields)
	cleaned, ok := cleanedAny.(map[string]interface{})
	if !ok {
		t.Fatalf("expected cleaned body map, got %T", cleanedAny)
	}

	if _, exists := cleaned["fooBar"]; exists {
		t.Fatalf("expected fooBar to be pruned because baz is latest among present oneof fields, got cleaned=%v", cleaned)
	}
	if v, exists := cleaned["baz"]; !exists || v != "newer-baz" {
		t.Fatalf("expected baz to be kept as latest oneof field, got cleaned=%v", cleaned)
	}
}

func TestEncodeDecodeProtobuf_BoolAndBytes(t *testing.T) {
	reg := setupSimpleRegistry(t, `syntax = "proto3"; package rt; message M { bool flag = 1; bytes data = 2; }`)
	svc := NewService(reg)

	body := map[string]interface{}{
		"flag": true,
		"data": "aGVsbG8=", // base64 of "hello"
	}
	encoded, err := svc.encodeProtobufBody("rt.M", body, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.M", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "true") {
		t.Errorf("Expected bool true in decoded JSON, got: %s", decoded)
	}
}

func TestEncodeDecodeProtobuf_Duration(t *testing.T) {
	reg := setupSimpleRegistry(t, `
syntax = "proto3";
package rt;
import "google/protobuf/duration.proto";
message M { google.protobuf.Duration timeout = 1; }
`)
	svc := NewService(reg)

	body := map[string]interface{}{
		"timeout": "5s",
	}
	encoded, err := svc.encodeProtobufBody("rt.M", body, nil)
	if err != nil {
		t.Fatalf("encode failed: %v", err)
	}

	decoded, err := svc.decodeProtobufResponse("rt.M", encoded)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if !strings.Contains(decoded, "5s") {
		t.Errorf("Expected duration string in decoded JSON, got: %s", decoded)
	}
}
