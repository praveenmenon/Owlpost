package registry

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/rs/zerolog"
)

// ---------------------------------------------------------------------------
// Category A: Registration and parsing tests
// ---------------------------------------------------------------------------

func TestRegistryService(t *testing.T) {
	registry := NewService()

	t.Run("NewService", func(t *testing.T) {
		if registry == nil {
			t.Error("Expected registry service, got nil")
		}
	})

	t.Run("ListMessageTypesEmpty", func(t *testing.T) {
		messageTypes, err := registry.ListMessageTypes()
		if err != nil {
			t.Errorf("Failed to list message types: %v", err)
		}
		if len(messageTypes) != 0 {
			t.Errorf("Expected 0 message types initially, got %d", len(messageTypes))
		}
	})

	t.Run("GetMessageDescriptorNotFound", func(t *testing.T) {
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

func TestTransitiveWKTDependencies(t *testing.T) {
	service := NewService()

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

func TestProto2Syntax(t *testing.T) {
	service := NewService()

	testProto := `
syntax = "proto2";
package legacy;

message LegacyMessage {
  required string id = 1;
  optional string name = 2;
  optional int32 count = 3 [default = 42];
  repeated string tags = 4;
}
`

	fileContents := map[string][]byte{
		"legacy.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("Proto2 file should parse: %v", err)
	}

	types, err := service.ListMessageTypes()
	if err != nil {
		t.Fatalf("ListMessageTypes failed: %v", err)
	}

	found := false
	for _, tp := range types {
		if tp == "legacy.LegacyMessage" {
			found = true
		}
	}
	if !found {
		t.Errorf("Expected legacy.LegacyMessage in types, got: %v", types)
	}
}

func TestProtobufEditions(t *testing.T) {
	service := NewService()

	testProto := `
edition = "2023";
package edtest;

message EditionMessage {
  string name = 1;
  int32 value = 2;
}
`

	fileContents := map[string][]byte{
		"edition.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("Protobuf Editions file should parse: %v", err)
	}

	types, err := service.ListMessageTypes()
	if err != nil {
		t.Fatalf("ListMessageTypes failed: %v", err)
	}

	found := false
	for _, tp := range types {
		if tp == "edtest.EditionMessage" {
			found = true
		}
	}
	if !found {
		t.Errorf("Expected edtest.EditionMessage in types, got: %v", types)
	}
}

func TestRegisterFromVirtualFS_EmptyMap(t *testing.T) {
	service := NewService()
	err := service.RegisterFromVirtualFS(map[string][]byte{})
	if err == nil {
		t.Fatal("Expected error for empty map")
	}
}

func TestNewEphemeralFromVirtualFS_Isolated(t *testing.T) {
	logger := zerolog.New(nil).Level(zerolog.Disabled)
	filesA := map[string][]byte{
		"a.proto": []byte(`syntax = "proto3"; package pkgA; message MsgA { string x = 1; }`),
	}
	filesB := map[string][]byte{
		"b.proto": []byte(`syntax = "proto3"; package pkgB; message MsgB { string x = 1; }`),
	}
	regA, err := NewEphemeralFromVirtualFS(filesA, logger)
	if err != nil {
		t.Fatalf("NewEphemeralFromVirtualFS A failed: %v", err)
	}
	regB, err := NewEphemeralFromVirtualFS(filesB, logger)
	if err != nil {
		t.Fatalf("NewEphemeralFromVirtualFS B failed: %v", err)
	}
	typesA, _ := regA.ListMessageTypes()
	typesB, _ := regB.ListMessageTypes()
	assertContains(t, typesA, "pkgA.MsgA")
	assertContains(t, typesB, "pkgB.MsgB")
	for _, tp := range typesA {
		if tp == "pkgB.MsgB" {
			t.Fatal("regA must not contain pkgB.MsgB")
		}
	}
	for _, tp := range typesB {
		if tp == "pkgA.MsgA" {
			t.Fatal("regB must not contain pkgA.MsgA")
		}
	}
}

func TestRegisterFromVirtualFS_InvalidProto(t *testing.T) {
	service := NewService()
	err := service.RegisterFromVirtualFS(map[string][]byte{
		"bad.proto": []byte(`syntax = "proto3"; message Broken { INVALID }`),
	})
	if err == nil {
		t.Fatal("Expected error for invalid proto")
	}
}

func TestRegisterFromVirtualFS_DuplicateRegistration(t *testing.T) {
	service := NewService()

	files := map[string][]byte{
		"dup.proto": []byte(`syntax = "proto3"; package dup; message Msg { string x = 1; }`),
	}

	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("First registration failed: %v", err)
	}

	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("Second registration failed: %v", err)
	}

	types, _ := service.ListMessageTypes()
	count := 0
	for _, tp := range types {
		if tp == "dup.Msg" {
			count++
		}
	}
	if count != 1 {
		t.Errorf("Expected exactly 1 occurrence of dup.Msg, got %d", count)
	}
}

func TestRegisterFromVirtualFS_IdenticalFileUnderTwoPaths(t *testing.T) {
	service := NewService()

	common := "syntax = \"proto3\";\npackage common;\nmessage HealthCheckDetail { string status = 1; }\n"
	files := map[string][]byte{
		// Flat global upload plus the same file inside a collection tree:
		// compiling both would define common.HealthCheckDetail twice.
		"common.proto":                []byte(common),
		"proto/common/common.proto":   []byte(common),
		"proto/rpctest/rpctest.proto": []byte("syntax = \"proto3\";\npackage rpctest;\nimport \"common/common.proto\";\nservice RpcTestService { rpc Check(common.HealthCheckDetail) returns (common.HealthCheckDetail); }\n"),
	}

	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed for byte-identical duplicate paths: %v", err)
	}

	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}
	if len(methods) != 1 {
		t.Fatalf("Expected 1 RPC method, got %d", len(methods))
	}
}

func TestRegisterFromVirtualFS_IdenticalContentDifferentBasenames(t *testing.T) {
	service := NewService()

	common := "syntax = \"proto3\";\npackage common;\nmessage Shared { string status = 1; }\n"
	files := map[string][]byte{
		// Sorted-first canonical is alpha.proto; zeta.proto is dropped as a
		// byte-identical duplicate. Imports naming zeta.proto (the dropped
		// basename) must still resolve through the alias.
		"alpha.proto": []byte(common),
		"zeta.proto":  []byte(common),
		"svc.proto":   []byte("syntax = \"proto3\";\npackage svc;\nimport \"zeta.proto\";\nservice Svc { rpc Get(common.Shared) returns (common.Shared); }\n"),
	}

	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed for identical content under different basenames: %v", err)
	}
	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}
	if len(methods) != 1 {
		t.Fatalf("Expected 1 RPC method, got %d", len(methods))
	}
}

func TestRegisterFromVirtualFS_SameBasenameDifferentContentExactImports(t *testing.T) {
	service := NewService()

	files := map[string][]byte{
		"a/types.proto": []byte("syntax = \"proto3\";\npackage a;\nmessage AType { string x = 1; }\n"),
		"b/types.proto": []byte("syntax = \"proto3\";\npackage b;\nmessage BType { string y = 1; }\n"),
		// Explicit exact-path imports must bind to their own files, never
		// be rewritten to the sorted-first same-basename file.
		"svc.proto": []byte("syntax = \"proto3\";\npackage svc;\nimport \"a/types.proto\";\nimport \"b/types.proto\";\nservice Svc { rpc GetA(a.AType) returns (a.AType); rpc GetB(b.BType) returns (b.BType); }\n"),
	}

	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed for same-basename files: %v", err)
	}
	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}
	if len(methods) != 2 {
		t.Fatalf("Expected 2 RPC methods, got %d", len(methods))
	}
	types, err := service.ListMessageTypes()
	if err != nil {
		t.Fatalf("ListMessageTypes failed: %v", err)
	}
	var sawA, sawB bool
	for _, tp := range types {
		if tp == "a.AType" {
			sawA = true
		}
		if tp == "b.BType" {
			sawB = true
		}
	}
	if !sawA || !sawB {
		t.Fatalf("expected both a.AType and b.BType, got %v", types)
	}
}

func TestRegisterFromVirtualFS_DuplicateSymbolDifferentContentFails(t *testing.T) {
	service := NewService()

	// Same package+symbol, differing content, different paths/basename:
	// not a "same logical file" clash, so compilation must fail loudly
	// instead of silently picking one copy.
	files := map[string][]byte{
		"one.proto": []byte("syntax = \"proto3\";\npackage common;\nmessage HealthCheckDetail { string status = 1; }\n"),
		"two.proto": []byte("syntax = \"proto3\";\npackage common;\nmessage HealthCheckDetail { string status = 1; string extra = 2; }\n"),
	}

	err := service.RegisterFromVirtualFS(files)
	if err == nil {
		t.Fatal("Expected duplicate-symbol error for non-identical colliding files")
	}
	if !strings.Contains(err.Error(), "HealthCheckDetail") {
		t.Fatalf("error should name the duplicate symbol, got: %v", err)
	}
}

func TestRegisterFromVirtualFS_PackagelessProto(t *testing.T) {
	service := NewService()
	err := service.RegisterFromVirtualFS(map[string][]byte{
		"nopackage.proto": []byte(`syntax = "proto3"; message Standalone { string x = 1; }`),
	})
	if err != nil {
		t.Fatalf("Packageless proto should register: %v", err)
	}
	types, _ := service.ListMessageTypes()
	found := false
	for _, tp := range types {
		if strings.Contains(tp, "Standalone") {
			found = true
		}
	}
	if !found {
		t.Errorf("Expected Standalone message in types, got: %v", types)
	}
}

func TestRegisterFromVirtualFS_EmptyMessage(t *testing.T) {
	service := NewService()
	err := service.RegisterFromVirtualFS(map[string][]byte{
		"empty_msg.proto": []byte(`syntax = "proto3"; package emp; message Empty {}`),
	})
	if err != nil {
		t.Fatalf("Empty message should register: %v", err)
	}
}

func TestRegisterFromVirtualFS_PublicImport(t *testing.T) {
	service := NewService()
	files := map[string][]byte{
		"b.proto": []byte(`syntax = "proto3"; package pub; message Base { string id = 1; }`),
		"a.proto": []byte(`syntax = "proto3"; package pub; import public "b.proto";`),
		"c.proto": []byte(`syntax = "proto3"; package pub; import "a.proto"; message User { Base base = 1; }`),
	}
	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("Public import should work: %v", err)
	}
}

func TestRegisterFromVirtualFS_CyclicImport(t *testing.T) {
	service := NewService()
	files := map[string][]byte{
		"x.proto": []byte(`syntax = "proto3"; package cyc; import "y.proto"; message X { string a = 1; }`),
		"y.proto": []byte(`syntax = "proto3"; package cyc; import "x.proto"; message Y { string b = 1; }`),
	}
	err := service.RegisterFromVirtualFS(files)
	if err == nil {
		t.Fatal("Expected error for cyclic imports")
	}
}

func TestRegisterFromVirtualFS_CustomOptions(t *testing.T) {
	service := NewService()
	files := map[string][]byte{
		"opts.proto": []byte(`
syntax = "proto3";
package opts;
import "google/protobuf/descriptor.proto";
extend google.protobuf.MessageOptions {
  string my_option = 50000;
}
message Annotated {
  option (my_option) = "hello";
  string name = 1;
}
`),
	}
	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("Custom options should register: %v", err)
	}
}

func TestRegisterFromVirtualFS_Extensions(t *testing.T) {
	service := NewService()
	files := map[string][]byte{
		"ext.proto": []byte(`
syntax = "proto2";
package ext;
message Base {
  required string id = 1;
  extensions 100 to 200;
}
extend Base {
  optional string extra = 100;
}
`),
	}
	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("Extensions should register: %v", err)
	}
}

func TestRegisterFromVirtualFS_Reserved(t *testing.T) {
	service := NewService()
	files := map[string][]byte{
		"reserved.proto": []byte(`
syntax = "proto3";
package res;
message WithReserved {
  reserved 2, 15, 9 to 11;
  reserved "foo", "bar";
  string name = 1;
  int32 count = 3;
}
`),
	}
	if err := service.RegisterFromVirtualFS(files); err != nil {
		t.Fatalf("Reserved fields should register: %v", err)
	}
}

func TestRegisterFromVirtualFS_LargeFile(t *testing.T) {
	service := NewService()
	var b strings.Builder
	b.WriteString("syntax = \"proto3\";\npackage large;\nmessage Big {\n")
	for i := 1; i <= 120; i++ {
		b.WriteString("  string f")
		b.WriteString(itoa(i))
		b.WriteString(" = ")
		b.WriteString(itoa(i))
		b.WriteString(";\n")
	}
	b.WriteString("}\n")

	err := service.RegisterFromVirtualFS(map[string][]byte{
		"large.proto": []byte(b.String()),
	})
	if err != nil {
		t.Fatalf("Large proto file should register: %v", err)
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	s := ""
	for n > 0 {
		s = string(rune('0'+n%10)) + s
		n /= 10
	}
	return s
}

// ---------------------------------------------------------------------------
// Category B: Directory and reload tests
// ---------------------------------------------------------------------------

func TestRegisterDirectory(t *testing.T) {
	service := NewService()

	dir := t.TempDir()
	writeProto(t, dir, "a.proto", `syntax = "proto3"; package dirtest; message A { string x = 1; }`)
	writeProto(t, dir, "b.proto", `syntax = "proto3"; package dirtest; message B { int32 y = 1; }`)

	if err := service.RegisterRoot(dir, nil); err != nil {
		t.Fatalf("RegisterRoot failed: %v", err)
	}

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "dirtest.A")
	assertContains(t, types, "dirtest.B")
}

func TestRegisterDirectoryNestedImports(t *testing.T) {
	service := NewService()

	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "common"), 0755)
	os.MkdirAll(filepath.Join(dir, "service"), 0755)

	writeProto(t, filepath.Join(dir, "common"), "types.proto", `syntax = "proto3"; package common; message ID { string value = 1; }`)
	writeProto(t, filepath.Join(dir, "service"), "api.proto", `
syntax = "proto3";
package svc;
import "common/types.proto";
message Request { common.ID id = 1; }
`)

	if err := service.RegisterRoot(dir, nil); err != nil {
		t.Fatalf("RegisterRoot with nested imports failed: %v", err)
	}

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "svc.Request")
	assertContains(t, types, "common.ID")
}

func TestRegisterDirectoryEmpty(t *testing.T) {
	service := NewService()
	dir := t.TempDir()
	err := service.RegisterRoot(dir, nil)
	if err == nil {
		t.Fatal("Expected error for empty directory")
	}
}

func TestRegisterDirectoryNonProtoFiles(t *testing.T) {
	service := NewService()
	dir := t.TempDir()

	os.WriteFile(filepath.Join(dir, "readme.txt"), []byte("hello"), 0644)
	os.WriteFile(filepath.Join(dir, "data.json"), []byte("{}"), 0644)
	writeProto(t, dir, "real.proto", `syntax = "proto3"; package mix; message Real { string x = 1; }`)

	if err := service.RegisterRoot(dir, nil); err != nil {
		t.Fatalf("RegisterRoot failed: %v", err)
	}

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "mix.Real")
	// Count user types only (exclude google.protobuf.*)
	userTypes := 0
	for _, tp := range types {
		if !strings.HasPrefix(tp, "google.protobuf.") {
			userTypes++
		}
	}
	if userTypes != 1 {
		t.Errorf("Expected exactly 1 user type, got %d", userTypes)
	}
}

func TestRegisterDirectoryWithIncludePaths(t *testing.T) {
	service := NewService()

	mainDir := t.TempDir()
	includeDir := t.TempDir()

	writeProto(t, includeDir, "dep.proto", `syntax = "proto3"; package dep; message Dep { string v = 1; }`)
	writeProto(t, includeDir, "unused.proto", `syntax = "proto3"; package unused; message Unused { int32 n = 1; }`)

	writeProto(t, mainDir, "main.proto", `
syntax = "proto3";
package main;
import "dep.proto";
message Main { dep.Dep d = 1; }
`)

	if err := service.RegisterRoot(mainDir, []string{includeDir}); err != nil {
		t.Fatalf("RegisterRoot with include paths failed: %v", err)
	}

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "main.Main")

	for _, tp := range types {
		if tp == "unused.Unused" {
			t.Errorf("Include-path-only proto 'unused.Unused' should not appear in ListMessageTypes")
		}
	}
}

func TestRegisterDirectory_PreferTargetOverIdenticalInclude(t *testing.T) {
	// Reviewer scenario: directory's only file is byte-identical to an
	// include-path file whose name sorts first. Without prefer-target
	// canonicalization, the include path wins and targetFDs is empty
	// ("no user proto files found").
	service := NewService()
	mainDir := t.TempDir()
	includeDir := t.TempDir()
	identical := `syntax = "proto3"; package common; message Shared { string status = 1; }`
	writeProto(t, includeDir, "alpha.proto", identical)
	writeProto(t, mainDir, "zeta.proto", identical)

	if err := service.RegisterRoot(mainDir, []string{includeDir}); err != nil {
		t.Fatalf("RegisterRoot with identical include should prefer the target: %v", err)
	}
	types, err := service.ListMessageTypes()
	if err != nil {
		t.Fatal(err)
	}
	assertContains(t, types, "common.Shared")
}

func TestListRPCMethods_CustomOptions(t *testing.T) {
	service := NewService()

	proto := `
syntax = "proto3";
package opttest;
message Req {}
message Resp {}
service Svc {
  rpc DoIt(Req) returns (Resp);
}
`
	err := service.RegisterFromVirtualFS(map[string][]byte{
		"opts.proto": []byte(proto),
	})
	if err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}
	if len(methods) == 0 {
		t.Fatal("Expected at least 1 RPC method")
	}

	found := false
	for _, m := range methods {
		if m.MethodName == "DoIt" && m.ServiceName == "Svc" {
			found = true
			if m.FullMethod != "opttest.Svc/DoIt" {
				t.Errorf("Expected fullMethod 'opttest.Svc/DoIt', got '%s'", m.FullMethod)
			}
			if m.InputType != "opttest.Req" {
				t.Errorf("Expected inputType 'opttest.Req', got '%s'", m.InputType)
			}
			if m.OutputType != "opttest.Resp" {
				t.Errorf("Expected outputType 'opttest.Resp', got '%s'", m.OutputType)
			}
			if m.MethodType != "UNARY" {
				t.Errorf("Expected methodType 'UNARY', got '%s'", m.MethodType)
			}
		}
	}
	if !found {
		t.Error("RPC method 'DoIt' not found in ListRPCMethods results")
	}
}

func TestReloadDescriptors_NilRepo(t *testing.T) {
	service := NewService()
	err := service.ReloadDescriptors()
	if err != nil {
		t.Fatalf("ReloadDescriptors with nil repo should return nil: %v", err)
	}
}

func TestReloadDescriptors_ClearsOldState(t *testing.T) {
	service := NewService()

	service.RegisterFromVirtualFS(map[string][]byte{
		"old.proto": []byte(`syntax = "proto3"; package old; message OldMsg { string x = 1; }`),
	})

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "old.OldMsg")

	// Simulate a reload by re-registering with different content
	service.RegisterFromVirtualFS(map[string][]byte{
		"new.proto": []byte(`syntax = "proto3"; package newpkg; message NewMsg { string y = 1; }`),
	})

	types2, _ := service.ListMessageTypes()
	assertContains(t, types2, "newpkg.NewMsg")
}

// ---------------------------------------------------------------------------
// Category C: Lookup method tests
// ---------------------------------------------------------------------------

func TestListRPCMethodsEmpty(t *testing.T) {
	service := NewService()

	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}
	if len(methods) != 0 {
		t.Errorf("Expected 0 RPC methods initially, got %d", len(methods))
	}
}

func TestListRPCMethodsFromVirtualFS(t *testing.T) {
	service := NewService()

	testProto := `
syntax = "proto3";
package test.v1;

message CreateRequest { string name = 1; }
message CreateResponse { string id = 1; }
message ListRequest { int32 page_size = 1; }
message Item { string id = 1; string name = 2; }
message ChatMsg { string text = 1; }
message BulkRequest { repeated string ids = 1; }
message BulkResponse { int32 count = 1; }

service TestService {
  rpc Create (CreateRequest) returns (CreateResponse);
  rpc ListItems (ListRequest) returns (stream Item);
  rpc BulkCreate (stream BulkRequest) returns (BulkResponse);
  rpc Chat (stream ChatMsg) returns (stream ChatMsg);
}
`

	fileContents := map[string][]byte{
		"test_service.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}

	if len(methods) != 4 {
		t.Fatalf("Expected 4 RPC methods, got %d", len(methods))
	}

	byName := make(map[string]*RPCMethodInfo)
	for _, m := range methods {
		byName[m.MethodName] = &RPCMethodInfo{m.ServiceName, m.FullMethod, m.InputType, m.OutputType, m.MethodType, m.IsClientStream, m.IsServerStream, m.SourceProto}
	}

	// Unary
	m := byName["Create"]
	if m == nil {
		t.Fatal("Expected to find method Create")
	}
	if m.ServiceName != "TestService" {
		t.Errorf("Expected ServiceName TestService, got %s", m.ServiceName)
	}
	if m.FullMethod != "test.v1.TestService/Create" {
		t.Errorf("Expected FullMethod test.v1.TestService/Create, got %s", m.FullMethod)
	}
	if m.InputType != "test.v1.CreateRequest" {
		t.Errorf("Expected InputType test.v1.CreateRequest, got %s", m.InputType)
	}
	if m.OutputType != "test.v1.CreateResponse" {
		t.Errorf("Expected OutputType test.v1.CreateResponse, got %s", m.OutputType)
	}
	if m.MethodType != "UNARY" {
		t.Errorf("Expected MethodType UNARY, got %s", m.MethodType)
	}
	if m.IsClientStream || m.IsServerStream {
		t.Error("Unary method should not be streaming")
	}
	if m.SourceProto != "test_service.proto" {
		t.Errorf("Expected SourceProto test_service.proto, got %s", m.SourceProto)
	}

	// Server Streaming
	m = byName["ListItems"]
	if m == nil {
		t.Fatal("Expected to find method ListItems")
	}
	if m.MethodType != "SERVER_STREAMING" {
		t.Errorf("Expected MethodType SERVER_STREAMING, got %s", m.MethodType)
	}

	// Client Streaming
	m = byName["BulkCreate"]
	if m == nil {
		t.Fatal("Expected to find method BulkCreate")
	}
	if m.MethodType != "CLIENT_STREAMING" {
		t.Errorf("Expected MethodType CLIENT_STREAMING, got %s", m.MethodType)
	}

	// Bidi Streaming
	m = byName["Chat"]
	if m == nil {
		t.Fatal("Expected to find method Chat")
	}
	if m.MethodType != "BIDI_STREAMING" {
		t.Errorf("Expected MethodType BIDI_STREAMING, got %s", m.MethodType)
	}
	if !m.IsClientStream || !m.IsServerStream {
		t.Error("Bidi streaming should have both client and server stream")
	}
}

type RPCMethodInfo struct {
	ServiceName    string
	FullMethod     string
	InputType      string
	OutputType     string
	MethodType     string
	IsClientStream bool
	IsServerStream bool
	SourceProto    string
}

func TestListRPCMethodsMultipleServices(t *testing.T) {
	service := NewService()

	testProto := `
syntax = "proto3";
package multi;

message Req { string name = 1; }
message Resp { string id = 1; }

service ServiceA {
  rpc MethodA (Req) returns (Resp);
}

service ServiceB {
  rpc MethodB (Req) returns (Resp);
  rpc MethodC (Req) returns (stream Resp);
}
`

	fileContents := map[string][]byte{
		"multi_service.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}

	if len(methods) != 3 {
		t.Fatalf("Expected 3 RPC methods, got %d", len(methods))
	}

	serviceNames := make(map[string]string)
	for _, m := range methods {
		serviceNames[m.MethodName] = m.ServiceName
	}

	if serviceNames["MethodA"] != "ServiceA" {
		t.Errorf("MethodA should belong to ServiceA, got %s", serviceNames["MethodA"])
	}
	if serviceNames["MethodB"] != "ServiceB" {
		t.Errorf("MethodB should belong to ServiceB, got %s", serviceNames["MethodB"])
	}
}

func TestListRPCMethodsNoServices(t *testing.T) {
	service := NewService()

	testProto := `
syntax = "proto3";
package nosvc;
message Msg { string name = 1; }
`

	fileContents := map[string][]byte{
		"no_service.proto": []byte(testProto),
	}

	if err := service.RegisterFromVirtualFS(fileContents); err != nil {
		t.Fatalf("RegisterFromVirtualFS failed: %v", err)
	}

	methods, err := service.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods failed: %v", err)
	}

	if len(methods) != 0 {
		t.Errorf("Expected 0 RPC methods for proto without services, got %d", len(methods))
	}
}

func TestListMessageTypes_SingleFile(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"single.proto": []byte(`syntax = "proto3"; package single; message A {} message B {} message C {}`),
	})

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "single.A")
	assertContains(t, types, "single.B")
	assertContains(t, types, "single.C")
}

func TestListMessageTypes_MultipleFiles(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"f1.proto": []byte(`syntax = "proto3"; package pkg1; message X { string a = 1; }`),
		"f2.proto": []byte(`syntax = "proto3"; package pkg2; message Y { string b = 1; }`),
	})

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "pkg1.X")
	assertContains(t, types, "pkg2.Y")
}

func TestListMessageTypes_NestedMessages(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"nested.proto": []byte(`
syntax = "proto3";
package nest;
message Outer {
  string name = 1;
  message Inner { string value = 1; }
  Inner inner = 2;
}
`),
	})

	types, _ := service.ListMessageTypes()
	assertContains(t, types, "nest.Outer")
}

func TestGetMessageDescriptor_Found(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"desc.proto": []byte(`syntax = "proto3"; package dp; message Foo { string bar = 1; }`),
	})

	desc, err := service.GetMessageDescriptor("dp.Foo")
	if err != nil {
		t.Fatalf("GetMessageDescriptor failed: %v", err)
	}
	if string(desc.FullName()) != "dp.Foo" {
		t.Errorf("Expected FullName dp.Foo, got %s", desc.FullName())
	}
}

func TestGetMessageDescriptor_AfterReRegistration(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"re.proto": []byte(`syntax = "proto3"; package re; message Foo { string a = 1; }`),
	})

	service.RegisterFromVirtualFS(map[string][]byte{
		"re.proto": []byte(`syntax = "proto3"; package re; message Foo { string a = 1; int32 b = 2; }`),
	})

	desc, err := service.GetMessageDescriptor("re.Foo")
	if err != nil {
		t.Fatalf("GetMessageDescriptor failed: %v", err)
	}
	if desc.Fields().Len() != 2 {
		t.Errorf("Expected 2 fields after re-registration, got %d", desc.Fields().Len())
	}
}

func TestGetMessageFields_SimpleMessage(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"simple.proto": []byte(`
syntax = "proto3";
package sf;
message Simple {
  string name = 1;
  int32 count = 2;
  bool active = 3;
}
`),
	})

	fields, err := service.GetMessageFields("sf.Simple")
	if err != nil {
		t.Fatalf("GetMessageFields failed: %v", err)
	}
	if len(fields) != 3 {
		t.Fatalf("Expected 3 fields, got %d", len(fields))
	}

	byName := make(map[string]map[string]interface{})
	for _, f := range fields {
		byName[f["name"].(string)] = f
	}

	if byName["name"]["type"] != "string" {
		t.Errorf("Expected name type string, got %v", byName["name"]["type"])
	}
	if byName["count"]["type"] != "int32" {
		t.Errorf("Expected count type int32, got %v", byName["count"]["type"])
	}
	if byName["active"]["type"] != "bool" {
		t.Errorf("Expected active type bool, got %v", byName["active"]["type"])
	}
}

func TestGetMessageFields_AllScalarTypes(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"scalars.proto": []byte(`
syntax = "proto3";
package sc;
message AllScalars {
  double f1 = 1;     float f2 = 2;
  int32 f3 = 3;      int64 f4 = 4;
  uint32 f5 = 5;     uint64 f6 = 6;
  sint32 f7 = 7;     sint64 f8 = 8;
  fixed32 f9 = 9;    fixed64 f10 = 10;
  sfixed32 f11 = 11; sfixed64 f12 = 12;
  bool f13 = 13;     string f14 = 14;
  bytes f15 = 15;
}
`),
	})

	fields, err := service.GetMessageFields("sc.AllScalars")
	if err != nil {
		t.Fatalf("GetMessageFields failed: %v", err)
	}
	if len(fields) != 15 {
		t.Fatalf("Expected 15 fields, got %d", len(fields))
	}
}

func TestGetMessageFields_NestedMessageField(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"nested_field.proto": []byte(`
syntax = "proto3";
package nf;
message Inner { string val = 1; }
message Outer { Inner child = 1; }
`),
	})

	fields, err := service.GetMessageFields("nf.Outer")
	if err != nil {
		t.Fatalf("GetMessageFields failed: %v", err)
	}
	if len(fields) != 1 {
		t.Fatalf("Expected 1 field, got %d", len(fields))
	}
	if fields[0]["message"] != true {
		t.Error("Expected message=true for nested field")
	}
	if fields[0]["messageType"] != "nf.Inner" {
		t.Errorf("Expected messageType nf.Inner, got %v", fields[0]["messageType"])
	}
}

func TestGetMessageFields_RepeatedField(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"rep.proto": []byte(`syntax = "proto3"; package rp; message R { repeated string items = 1; }`),
	})

	fields, _ := service.GetMessageFields("rp.R")
	if fields[0]["repeated"] != true {
		t.Error("Expected repeated=true")
	}
}

func TestGetMessageFields_MapField(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"mapf.proto": []byte(`syntax = "proto3"; package mp; message M { map<string, int32> data = 1; }`),
	})

	fields, _ := service.GetMessageFields("mp.M")
	if len(fields) != 1 {
		t.Fatalf("Expected 1 field, got %d", len(fields))
	}
	// Maps are message fields (MapEntry synthetic message) in protobuf
	if fields[0]["message"] != true {
		t.Error("Expected map field message=true")
	}
}

func TestGetMessageFields_OneofField(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"oneof.proto": []byte(`
syntax = "proto3";
package oo;
message Msg {
  oneof contact {
    string email = 1;
    string phone = 2;
  }
}
`),
	})

	fields, _ := service.GetMessageFields("oo.Msg")
	for _, f := range fields {
		if f["oneof"] != true {
			t.Errorf("Expected oneof=true for field %s", f["name"])
		}
		if f["oneofName"] != "contact" {
			t.Errorf("Expected oneofName=contact for field %s, got %v", f["name"], f["oneofName"])
		}
	}
}

func TestGetMessageFields_EnumField(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"enumf.proto": []byte(`
syntax = "proto3";
package ef;
enum Color { RED = 0; GREEN = 1; BLUE = 2; }
message Msg { Color color = 1; }
`),
	})

	fields, _ := service.GetMessageFields("ef.Msg")
	if len(fields) != 1 {
		t.Fatalf("Expected 1 field, got %d", len(fields))
	}
	if fields[0]["enum"] != true {
		t.Error("Expected enum=true")
	}
	if fields[0]["enumName"] != "Color" {
		t.Errorf("Expected enumName=Color, got %v", fields[0]["enumName"])
	}
}

func TestGetMessageFields_DeprecatedField(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"dep.proto": []byte(`syntax = "proto3"; package dep; message M { string old = 1 [deprecated=true]; }`),
	})

	fields, _ := service.GetMessageFields("dep.M")
	if fields[0]["deprecated"] != true {
		t.Error("Expected deprecated=true")
	}
}

func TestGetComprehensiveMessageFields_DotNotation(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"dot.proto": []byte(`
syntax = "proto3";
package dot;
message Address { string street = 1; string city = 2; }
message Person { string name = 1; Address address = 2; }
`),
	})

	fields, err := service.GetComprehensiveMessageFields("dot.Person")
	if err != nil {
		t.Fatalf("GetComprehensiveMessageFields failed: %v", err)
	}

	paths := make(map[string]bool)
	for _, f := range fields {
		paths[f["path"].(string)] = true
	}

	if !paths["name"] {
		t.Error("Expected path 'name'")
	}
	if !paths["address"] {
		t.Error("Expected path 'address'")
	}
	if !paths["address.street"] {
		t.Error("Expected path 'address.street'")
	}
	if !paths["address.city"] {
		t.Error("Expected path 'address.city'")
	}
}

func TestGetComprehensiveMessageFields_WKTNotExpanded(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"wktnx.proto": []byte(`
syntax = "proto3";
package wktnx;
import "google/protobuf/wrappers.proto";
message Msg { google.protobuf.StringValue wrapper = 1; }
`),
	})

	fields, _ := service.GetComprehensiveMessageFields("wktnx.Msg")
	for _, f := range fields {
		path := f["path"].(string)
		if strings.HasPrefix(path, "wrapper.") {
			t.Errorf("StringValue should not be expanded, but found path: %s", path)
		}
	}
}

func TestGetComprehensiveMessageFields_TimestampExpanded(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"tsexp.proto": []byte(`
syntax = "proto3";
package tsexp;
import "google/protobuf/timestamp.proto";
message Msg { google.protobuf.Timestamp ts = 1; }
`),
	})

	fields, _ := service.GetComprehensiveMessageFields("tsexp.Msg")
	paths := make(map[string]bool)
	for _, f := range fields {
		paths[f["path"].(string)] = true
	}
	if !paths["ts.seconds"] {
		t.Error("Expected Timestamp to be expanded with ts.seconds")
	}
	if !paths["ts.nanos"] {
		t.Error("Expected Timestamp to be expanded with ts.nanos")
	}
}

func TestGetComprehensiveMessageFields_CircularReference(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"circ.proto": []byte(`
syntax = "proto3";
package circ;
message Node { string val = 1; Node child = 2; }
`),
	})

	fields, err := service.GetComprehensiveMessageFields("circ.Node")
	if err != nil {
		t.Fatalf("GetComprehensiveMessageFields failed: %v", err)
	}
	// Should not panic or infinite loop. The visited set prevents recursion.
	if len(fields) < 2 {
		t.Errorf("Expected at least 2 fields (val, child), got %d", len(fields))
	}
}

func TestGetComprehensiveMessageFields_DeeplyNested(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"deep.proto": []byte(`
syntax = "proto3";
package deep;
message D { string leaf = 1; }
message C { D d = 1; }
message B { C c = 1; }
message A { B b = 1; }
`),
	})

	fields, _ := service.GetComprehensiveMessageFields("deep.A")
	paths := make(map[string]bool)
	for _, f := range fields {
		paths[f["path"].(string)] = true
	}
	if !paths["b.c.d.leaf"] {
		t.Error("Expected deeply nested path b.c.d.leaf")
	}
}

func TestGetFileDescriptor_Found(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"findme.proto": []byte(`syntax = "proto3"; package fm; message M { string x = 1; }`),
	})

	fd, err := service.GetFileDescriptor("findme.proto")
	if err != nil {
		t.Fatalf("GetFileDescriptor failed: %v", err)
	}
	if fd == nil {
		t.Fatal("Expected non-nil file descriptor")
	}
}

func TestGetFileDescriptor_NotFound(t *testing.T) {
	service := NewService()
	_, err := service.GetFileDescriptor("nonexistent.proto")
	if err == nil {
		t.Fatal("Expected error for non-existent file")
	}
}

// ---------------------------------------------------------------------------
// Category D: Schema service tests
// ---------------------------------------------------------------------------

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

	if len(schema.Oneofs) != 1 {
		t.Errorf("Expected 1 oneof group, got %d", len(schema.Oneofs))
	}
	if len(schema.Oneofs) > 0 && schema.Oneofs[0].Name != "contact" {
		t.Errorf("Expected oneof named 'contact', got %q", schema.Oneofs[0].Name)
	}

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

func TestSchemaService_SimpleMessage(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"ss.proto": []byte(`syntax = "proto3"; package ss; message M { string name = 1; int32 count = 2; bool active = 3; }`),
	})

	schema, err := schemaService.GetMessageSchema("ss.M")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}
	if len(schema.Fields) != 3 {
		t.Fatalf("Expected 3 fields, got %d", len(schema.Fields))
	}
}

func TestSchemaService_MapField(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"sm.proto": []byte(`
syntax = "proto3";
package sm;
message Val { string data = 1; }
message M { map<string, Val> items = 1; }
`),
	})

	schema, err := schemaService.GetMessageSchema("sm.M")
	if err != nil {
		t.Fatalf("GetMessageSchema failed: %v", err)
	}
	if schema.Fields[0].Map == nil {
		t.Fatal("Expected map schema for items field")
	}
	if schema.Fields[0].Map.KeyKind != "string" {
		t.Errorf("Expected map key kind string, got %s", schema.Fields[0].Map.KeyKind)
	}
	if schema.Fields[0].Map.ValueKind != "message" {
		t.Errorf("Expected map value kind message, got %s", schema.Fields[0].Map.ValueKind)
	}
}

func TestSchemaService_OneofGroup(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"so.proto": []byte(`
syntax = "proto3";
package so;
message M {
  oneof contact { string email = 1; string phone = 2; int32 fax = 3; }
}
`),
	})

	schema, _ := schemaService.GetMessageSchema("so.M")
	if len(schema.Oneofs) != 1 {
		t.Fatalf("Expected 1 oneof, got %d", len(schema.Oneofs))
	}
	if schema.Oneofs[0].Name != "contact" {
		t.Errorf("Expected oneof name 'contact', got %q", schema.Oneofs[0].Name)
	}
	if len(schema.Oneofs[0].Fields) != 3 {
		t.Errorf("Expected 3 fields in oneof, got %d", len(schema.Oneofs[0].Fields))
	}
}

func TestSchemaService_RepeatedField(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"sr.proto": []byte(`
syntax = "proto3";
package sr;
message Item { string name = 1; }
message M { repeated Item items = 1; }
`),
	})

	schema, _ := schemaService.GetMessageSchema("sr.M")
	if schema.Fields[0].Cardinality != "repeated" {
		t.Errorf("Expected cardinality repeated, got %s", schema.Fields[0].Cardinality)
	}
}

func TestSchemaService_EnumField(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"se.proto": []byte(`
syntax = "proto3";
package se;
enum Status { UNKNOWN = 0; ACTIVE = 1; INACTIVE = 2; }
message M { Status status = 1; }
`),
	})

	schema, _ := schemaService.GetMessageSchema("se.M")
	if schema.Fields[0].Enum == nil {
		t.Fatal("Expected enum schema")
	}
	if len(schema.Fields[0].Enum.Values) != 3 {
		t.Errorf("Expected 3 enum values, got %d", len(schema.Fields[0].Enum.Values))
	}
}

func TestSchemaService_Proto3Optional(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"sopt.proto": []byte(`syntax = "proto3"; package sopt; message M { optional string name = 1; }`),
	})

	schema, _ := schemaService.GetMessageSchema("sopt.M")
	if schema.Fields[0].Cardinality != "optional" {
		t.Errorf("Expected cardinality optional, got %s", schema.Fields[0].Cardinality)
	}
	if len(schema.Oneofs) != 0 {
		t.Errorf("Expected 0 oneofs (synthetic should be hidden), got %d", len(schema.Oneofs))
	}
}

func TestSchemaService_NestedMessage(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	service.RegisterFromVirtualFS(map[string][]byte{
		"sn.proto": []byte(`
syntax = "proto3";
package sn;
message Inner { string val = 1; }
message Outer { Inner inner = 1; }
`),
	})

	schema, _ := schemaService.GetMessageSchema("sn.Outer")
	if schema.Fields[0].MessageFQMN == nil || *schema.Fields[0].MessageFQMN != "sn.Inner" {
		t.Errorf("Expected MessageFQMN sn.Inner, got %v", schema.Fields[0].MessageFQMN)
	}
}

func TestSchemaService_MessageNotFound(t *testing.T) {
	service := NewService()
	schemaService := NewSchemaService(service)
	_, err := schemaService.GetMessageSchema("nonexistent.Msg")
	if err == nil {
		t.Fatal("Expected error for non-existent message")
	}
}

func TestSchemaService_AllWKTs(t *testing.T) {
	service := NewService()
	schemaService := service.GetSchemaService()

	wkts := map[string]string{
		"google.protobuf.Timestamp":   "Timestamp",
		"google.protobuf.Duration":    "Duration",
		"google.protobuf.Empty":       "Empty",
		"google.protobuf.Struct":      "Struct",
		"google.protobuf.Value":       "Value",
		"google.protobuf.ListValue":   "ListValue",
		"google.protobuf.NullValue":   "NullValue",
		"google.protobuf.Any":         "Any",
		"google.protobuf.FieldMask":   "FieldMask",
		"google.protobuf.BoolValue":   "Wrapper",
		"google.protobuf.BytesValue":  "Wrapper",
		"google.protobuf.DoubleValue": "Wrapper",
		"google.protobuf.FloatValue":  "Wrapper",
		"google.protobuf.Int32Value":  "Wrapper",
		"google.protobuf.Int64Value":  "Wrapper",
		"google.protobuf.UInt32Value": "Wrapper",
		"google.protobuf.UInt64Value": "Wrapper",
		"google.protobuf.StringValue": "Wrapper",
	}

	for fqmn, expectedType := range wkts {
		wkt := schemaService.detectWellKnownType(fqmn)
		if wkt == nil {
			t.Errorf("Expected WKT detection for %s, got nil", fqmn)
			continue
		}
		if wkt.Type != expectedType {
			t.Errorf("Expected WKT type %q for %s, got %q", expectedType, fqmn, wkt.Type)
		}
	}
}

// ---------------------------------------------------------------------------
// Category G: Concurrency tests
// ---------------------------------------------------------------------------

func TestConcurrentRegistration(t *testing.T) {
	service := NewService()
	var wg sync.WaitGroup

	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			pkg := strings.Replace("pkg_X", "X", func() string {
				s := ""
				for v := n; v >= 0; v-- {
					if v == n {
						s = string(rune('a' + n%26))
					}
				}
				return s
			}(), 1)
			content := `syntax = "proto3"; package ` + pkg + `; message M { string x = 1; }`
			_ = service.RegisterFromVirtualFS(map[string][]byte{
				pkg + ".proto": []byte(content),
			})
		}(i)
	}

	wg.Wait()

	// Just verify no panic and types are queryable
	types, err := service.ListMessageTypes()
	if err != nil {
		t.Fatalf("ListMessageTypes failed: %v", err)
	}
	if len(types) == 0 {
		t.Error("Expected at least one type after concurrent registration")
	}
}

func TestConcurrentReadDuringRegistration(t *testing.T) {
	service := NewService()
	service.RegisterFromVirtualFS(map[string][]byte{
		"seed.proto": []byte(`syntax = "proto3"; package seed; message S { string x = 1; }`),
	})

	var wg sync.WaitGroup
	done := make(chan struct{})

	// Reader goroutine
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-done:
				return
			default:
				service.ListMessageTypes()
				service.GetMessageDescriptor("seed.S")
			}
		}
	}()

	// Writer goroutine
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 20; i++ {
			service.RegisterFromVirtualFS(map[string][]byte{
				"seed.proto": []byte(`syntax = "proto3"; package seed; message S { string x = 1; }`),
			})
		}
		close(done)
	}()

	wg.Wait()
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func writeProto(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0644); err != nil {
		t.Fatalf("Failed to write %s: %v", name, err)
	}
}

func assertContains(t *testing.T, slice []string, item string) {
	t.Helper()
	for _, s := range slice {
		if s == item {
			return
		}
	}
	t.Errorf("Expected %q in %v", item, slice)
}
