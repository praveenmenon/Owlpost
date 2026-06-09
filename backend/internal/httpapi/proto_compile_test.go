package httpapi

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/rs/zerolog"
)

func testProtoCompileAPI(t *testing.T) *API {
	t.Helper()
	return &API{
		registry: registry.NewService(),
		logger:   zerolog.New(zerolog.NewTestWriter(t)).Level(zerolog.Disabled),
	}
}

func readTestProtoFile(t *testing.T, name string) []byte {
	t.Helper()
	path := filepath.Join("..", "..", "..", "test_protos", "sample_proto_test_files", name)
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read test proto %s: %v", name, err)
	}
	return b
}

func TestCompileProtoFileContents_MessageOnly(t *testing.T) {
	api := testProtoCompileAPI(t)
	content := `
syntax = "proto3";
package demo.v1;
import "google/protobuf/timestamp.proto";
message Hello { string name = 1; google.protobuf.Timestamp ts = 2; }
`
	result := api.compileProtoFileContents(map[string][]byte{
		"demo.proto": []byte(content),
	})
	if !result.OK {
		t.Fatalf("expected compile success, got error: %s issues=%+v", result.Error, result.Issues)
	}
}

func TestCompileProtoFileContents_MissingGlobalImport(t *testing.T) {
	api := testProtoCompileAPI(t)
	paymentMethod := readTestProtoFile(t, "payment3_paymentmethod.proto")
	paymentCommon := readTestProtoFile(t, "payment3_common.proto")

	result := api.compileProtoFileContents(map[string][]byte{
		"payment3_paymentmethod.proto": paymentMethod,
		"payment3_common.proto":        paymentCommon,
	})
	if result.OK {
		t.Fatal("expected compile failure when common/common.proto is missing")
	}
	if len(result.Missing) == 0 && len(result.Issues) == 0 {
		t.Fatalf("expected missing imports or issues, got: %s", result.Error)
	}
	foundCommon := false
	for _, m := range result.Missing {
		if m == "common/common.proto" || filepath.Base(m) == "common.proto" {
			foundCommon = true
			break
		}
	}
	if !foundCommon {
		for _, iss := range result.Issues {
			if iss.Missing == "common/common.proto" || filepath.Base(iss.Missing) == "common.proto" {
				foundCommon = true
				break
			}
		}
	}
	if !foundCommon {
		t.Fatalf("expected missing common/common.proto in result, missing=%v issues=%+v", result.Missing, result.Issues)
	}
}

func TestCompileProtoFileContents_BasenameResolvesCommonProto(t *testing.T) {
	api := testProtoCompileAPI(t)
	paymentMethod := readTestProtoFile(t, "payment3_paymentmethod.proto")
	paymentCommon := readTestProtoFile(t, "payment3_common.proto")
	commonProto := readTestProtoFile(t, "common.proto")

	result := api.compileProtoFileContents(map[string][]byte{
		"payment3_paymentmethod.proto": paymentMethod,
		"payment3_common.proto":        paymentCommon,
		"common.proto":                 commonProto,
	})
	if !result.OK {
		t.Fatalf("expected compile success with global common.proto basename, got: %s missing=%v", result.Error, result.Missing)
	}
}

func TestUniqueMissingImportsByBasename_DedupesPathAndBase(t *testing.T) {
	in := []string{"payment3_common.proto", "payment3_commonpb/payment3_common.proto"}
	out := uniqueMissingImportsByBasename(in)
	if len(out) != 1 {
		t.Fatalf("expected 1 unique missing import, got %v", out)
	}
	if filepath.Base(out[0]) != "payment3_common.proto" {
		t.Fatalf("expected payment3_common.proto basename, got %q", out[0])
	}
}

func TestParseProtoCompileErrors_FileNotFoundIncludesSourceFile(t *testing.T) {
	depErr := "failed to parse proto files: payment3_paymentmethod.proto:12:8: file not found: payment3_commonpb/payment3_common.proto"
	missing, issues := parseProtoCompileErrors(depErr)
	if len(issues) != 1 {
		t.Fatalf("expected 1 issue, got %d: %+v", len(issues), issues)
	}
	if issues[0].File != "payment3_paymentmethod.proto" {
		t.Fatalf("expected source file on issue, got File=%q", issues[0].File)
	}
	if issues[0].Missing != "payment3_commonpb/payment3_common.proto" {
		t.Fatalf("expected full missing path, got Missing=%q", issues[0].Missing)
	}
	if len(missing) != 1 {
		t.Fatalf("expected 1 deduped missing import, got %v", missing)
	}
	if filepath.Base(missing[0]) != "payment3_common.proto" {
		t.Fatalf("expected payment3_common.proto, got %v", missing)
	}
}

func TestCompileProtoFileContents_MissingPayment3CommonSetsSourceFile(t *testing.T) {
	api := testProtoCompileAPI(t)
	paymentMethod := readTestProtoFile(t, "payment3_paymentmethod.proto")
	commonProto := readTestProtoFile(t, "common.proto")

	result := api.compileProtoFileContents(map[string][]byte{
		"payment3_paymentmethod.proto": paymentMethod,
		"common.proto":                 commonProto,
	})
	if result.OK {
		t.Fatal("expected compile failure when payment3_common.proto is missing")
	}
	if len(result.Issues) == 0 {
		t.Fatalf("expected issues, got error=%s", result.Error)
	}
	if result.Issues[0].File != "payment3_paymentmethod.proto" {
		t.Fatalf("expected issue attributed to payment3_paymentmethod.proto, got %+v", result.Issues[0])
	}
}

func TestCompileProtoFileContents_EmptyMap(t *testing.T) {
	api := testProtoCompileAPI(t)
	result := api.compileProtoFileContents(map[string][]byte{})
	if !result.OK {
		t.Fatalf("expected OK for empty map, got: %s", result.Error)
	}
}
