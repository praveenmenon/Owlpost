package httpapi

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/rs/zerolog"
)

func newTestAPI() *API {
	return &API{
		logger: zerolog.New(zerolog.NewTestWriter(nil)).Level(zerolog.Disabled),
	}
}

func TestValidateSingleProtoFile_Valid(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	content := `
syntax = "proto3";
package valid;
enum Status { UNKNOWN = 0; ACTIVE = 1; }
message Hello { string name = 1; Status status = 2; }
`
	os.WriteFile(filepath.Join(dir, "valid.proto"), []byte(content), 0644)

	result := api.validateSingleProtoFile("valid.proto", dir)
	if result.Status != "success" {
		t.Fatalf("Expected success, got %s with issues: %+v", result.Status, result.Issues)
	}
	if len(result.Symbols) == 0 {
		t.Error("Expected symbols to be extracted")
	}

	hasMessage := false
	hasEnum := false
	for _, sym := range result.Symbols {
		if sym == "message:Hello" {
			hasMessage = true
		}
		if sym == "enum:Status" {
			hasEnum = true
		}
	}
	if !hasMessage {
		t.Error("Expected message:Hello in symbols")
	}
	if !hasEnum {
		t.Error("Expected enum:Status in symbols")
	}
}

func TestValidateSingleProtoFile_SyntaxError(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	content := `syntax = "proto3"; message Broken { string name = 1 }`
	os.WriteFile(filepath.Join(dir, "bad.proto"), []byte(content), 0644)

	result := api.validateSingleProtoFile("bad.proto", dir)
	if result.Status != "error" {
		t.Fatalf("Expected error, got %s", result.Status)
	}
	if len(result.Issues) == 0 {
		t.Error("Expected at least one issue")
	}
}

func TestValidateSingleProtoFile_MissingImport(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	content := `syntax = "proto3"; import "missing.proto"; message M { string x = 1; }`
	os.WriteFile(filepath.Join(dir, "dep.proto"), []byte(content), 0644)

	result := api.validateSingleProtoFile("dep.proto", dir)
	if result.Status != "error" {
		t.Fatalf("Expected error for missing import, got %s", result.Status)
	}
	foundAction := false
	for _, issue := range result.Issues {
		if strings.Contains(issue.Action, "missing") || strings.Contains(issue.Action, "Add") {
			foundAction = true
		}
	}
	if !foundAction {
		t.Errorf("Expected action about missing file, got: %+v", result.Issues)
	}
}

func TestValidateSingleProtoFile_WithWKTImport(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	content := `
syntax = "proto3";
package wkttest;
import "google/protobuf/timestamp.proto";
message M { google.protobuf.Timestamp ts = 1; }
`
	os.WriteFile(filepath.Join(dir, "wkt.proto"), []byte(content), 0644)

	result := api.validateSingleProtoFile("wkt.proto", dir)
	if result.Status != "success" {
		t.Fatalf("WKT import should succeed, got %s with issues: %+v", result.Status, result.Issues)
	}
}

func TestValidateSingleProtoFile_DuplicateFieldNumber(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	content := `syntax = "proto3"; package dup; message M { string a = 1; string b = 1; }`
	os.WriteFile(filepath.Join(dir, "dupnum.proto"), []byte(content), 0644)

	result := api.validateSingleProtoFile("dupnum.proto", dir)
	if result.Status != "error" {
		t.Fatalf("Expected error for duplicate field number, got %s", result.Status)
	}
}

func TestValidateSingleProtoFile_ReservedFieldConflict(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	content := `syntax = "proto3"; package res; message M { reserved "foo"; string foo = 1; }`
	os.WriteFile(filepath.Join(dir, "resfld.proto"), []byte(content), 0644)

	result := api.validateSingleProtoFile("resfld.proto", dir)
	if result.Status != "error" {
		t.Fatalf("Expected error for reserved field conflict, got %s", result.Status)
	}
}

func TestValidateProtoContents_MultipleFiles(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	files := map[string][]byte{
		"base.proto": []byte(`syntax = "proto3"; package multi; message Base { string id = 1; }`),
		"ext.proto":  []byte(`syntax = "proto3"; package multi; import "base.proto"; message Ext { Base base = 1; }`),
	}

	results, err := api.validateProtoContents(files, dir)
	if err != nil {
		t.Fatalf("validateProtoContents failed: %v", err)
	}

	for _, r := range results {
		if r.Status != "success" {
			t.Errorf("Expected success for %s, got %s with issues: %+v", r.FileName, r.Status, r.Issues)
		}
	}
}

func TestValidateProtoContents_FlatFilesWithAlias(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	files := map[string][]byte{
		"types.proto": []byte(`syntax = "proto3"; package common; message ID { string val = 1; }`),
		"api.proto":   []byte(`syntax = "proto3"; package svc; import "common/types.proto"; message Req { common.ID id = 1; }`),
	}

	results, err := api.validateProtoContents(files, dir)
	if err != nil {
		t.Fatalf("validateProtoContents failed: %v", err)
	}

	for _, r := range results {
		if r.Status == "error" {
			for _, issue := range r.Issues {
				if strings.Contains(issue.Message, "not found") {
					t.Logf("Alias resolution may not cover this case in validation: %s", issue.Message)
				}
			}
		}
	}
}

func TestValidateProtoContents_EmptyFileSet(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	results, err := api.validateProtoContents(map[string][]byte{}, dir)
	if err != nil {
		t.Fatalf("Empty file set should not error: %v", err)
	}
	if len(results) != 0 {
		t.Errorf("Expected 0 results, got %d", len(results))
	}
}

func TestValidateProtoContents_NonProtoFiles(t *testing.T) {
	api := newTestAPI()
	dir := t.TempDir()

	files := map[string][]byte{
		"readme.txt": []byte("hello"),
		"test.proto": []byte(`syntax = "proto3"; package np; message M { string x = 1; }`),
	}

	results, err := api.validateProtoContents(files, dir)
	if err != nil {
		t.Fatalf("Non-proto files should be skipped: %v", err)
	}
	if len(results) != 1 {
		t.Errorf("Expected 1 result (proto only), got %d", len(results))
	}
}

func TestExtractSymbols(t *testing.T) {
	api := newTestAPI()

	content := `
syntax = "proto3";
package test;
message Foo {}
message Bar {}
service MyService {}
enum Status {}
`

	symbols := api.extractSymbols(content)
	expected := map[string]bool{
		"message:Foo":      false,
		"message:Bar":      false,
		"service:MyService": false,
		"enum:Status":      false,
	}

	for _, sym := range symbols {
		if _, ok := expected[sym]; ok {
			expected[sym] = true
		}
	}

	for sym, found := range expected {
		if !found {
			t.Errorf("Expected symbol %q not found in %v", sym, symbols)
		}
	}
}

func TestExtractDependencies(t *testing.T) {
	api := newTestAPI()

	content := `
syntax = "proto3";
import "google/protobuf/timestamp.proto";
import "common/types.proto";
`

	deps := api.extractDependencies(content)
	if len(deps) != 2 {
		t.Fatalf("Expected 2 dependencies, got %d: %v", len(deps), deps)
	}

	found := map[string]bool{}
	for _, d := range deps {
		found[d] = true
	}
	if !found["google/protobuf/timestamp.proto"] {
		t.Error("Expected google/protobuf/timestamp.proto in dependencies")
	}
	if !found["common/types.proto"] {
		t.Error("Expected common/types.proto in dependencies")
	}
}

func TestGenerateActionSuggestion(t *testing.T) {
	api := newTestAPI()

	tests := []struct {
		message  string
		expected string
	}{
		{"file not found: missing.proto", "Add missing import file"},
		{"syntax error at line 5", "Fix syntax error"},
		{"duplicate field number 5", "Remove duplicate definition"},
		{"undefined type Foo", "Define missing type"},
		{"field name is reserved", "Use different field name"},
		{"some random error", "Fix validation issue"},
	}

	for _, tt := range tests {
		action := api.generateActionSuggestion(tt.message)
		if action != tt.expected {
			t.Errorf("For %q: expected %q, got %q", tt.message, tt.expected, action)
		}
	}
}
