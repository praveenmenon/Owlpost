package cli

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestValidateValidAndJSON(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"abc"}`,
	})

	stdout, stderr, code := execCLI(t, nil, []string{"validate", fixtures}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "get-user.json")
	requireContains(t, stdout, "valid")

	stdout, stderr, code = execCLI(t, nil, []string{"validate", fixtures, "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("json code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatalf("json: %v\n%s", err, stdout)
	}
	if !rep.OK || len(rep.Fixtures) != 1 || rep.Fixtures[0].Status != "valid" {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateFlagsAfterPath(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", fixtures, "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, `"ok": true`)
}

func TestValidateSinglePayload(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), twoFixtureManifest(), map[string]string{
		"get-user.json":    `{"userId":"abc"}`,
		"create-user.json": `{"name":"ada"}`,
	})
	payload := filepath.Join(fixtures, "get-user.json")
	stdout, stderr, code := execCLI(t, nil, []string{"validate", payload, "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if len(rep.Fixtures) != 1 || rep.Fixtures[0].Payload != "get-user.json" {
		t.Fatalf("fixtures=%+v", rep.Fixtures)
	}
}

func TestValidateUnresolvedFailsWithoutAllowPartial(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"{{USER_ID}}"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", fixtures, "--output", "json"}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "error")

	stdout, stderr, code = execCLI(t, nil, []string{"validate", fixtures, "--allow-partial", "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("partial code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if len(rep.Fixtures) != 1 || rep.Fixtures[0].Status != "partial" {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateUnresolvedMetadataDoesNotFail(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer {{API_TOKEN}}"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"abc"}`})
	_, stderr, code := execCLI(t, nil, []string{"validate", fixtures}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestValidateLiteralAuthWarning(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer literal-token"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"abc"}`})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", fixtures}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stderr, "literal value")
}

func TestValidateBadPayloadExit2(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"notAField":"x"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", fixtures, "--output", "json"}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "get-user.json")
	requireContains(t, stdout, demoGetUserRPC)
}

func TestValidateVarFromEnvAndFlag(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"{{USER_ID}}"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", fixtures}, []string{"OWLPOST_VAR_USER_ID=abc"})
	if code != ExitOK {
		t.Fatalf("env var code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	stdout, stderr, code = execCLI(t, nil, []string{"validate", fixtures, "--var", "USER_ID=abc"}, []string{"USER_ID=wrong"})
	if code != ExitOK {
		t.Fatalf("flag var code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
}

func TestValidateSecretCanaryNotInErrors(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"` + testCanary + `","notAField":true}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{
		"validate", fixtures, "--var", "TOKEN=" + testCanary, "--output", "json",
	}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireNotContains(t, stdout, testCanary)
	requireNotContains(t, stderr, testCanary)
}

func TestValidateUnknownFlagOnRunShape(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"abc"}`,
	})
	_, stderr, code := execCLI(t, nil, []string{"run", fixtures, "--allow-partial", "--target", "http://127.0.0.1:1"}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestValidateDoesNotNeedNetwork(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"abc"}`,
	})
	// Point HOME at a temp dir and do not pass a target; validate must not dial.
	t.Setenv("HOME", t.TempDir())
	_, stderr, code := execCLI(t, nil, []string{"validate", fixtures}, []string{"HOME=" + t.TempDir()})
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestValidateReportsAllFailures(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), twoFixtureManifest(), map[string]string{
		"get-user.json":    `{"notAField":1}`,
		"create-user.json": `{"alsoMissing":1}`,
	})
	stdout, _, code := execCLI(t, nil, []string{"validate", fixtures, "--output", "json"}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s", code, stdout)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if len(rep.Fixtures) != 2 {
		t.Fatalf("want 2 failures, got %+v", rep.Fixtures)
	}
}

func TestLocateNestedPayload(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/demo.proto": demoProto(t),
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: nested/get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"fixtures/nested/get-user.json": `{"userId":"abc"}`,
	})
	payload := filepath.Join(root, "fixtures", "nested", "get-user.json")
	_, stderr, code := execCLI(t, nil, []string{"validate", payload}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestValidateMissingManifest(t *testing.T) {
	dir := t.TempDir()
	_, stderr, code := execCLI(t, nil, []string{"validate", dir}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d", code)
	}
	requireContains(t, stderr, "owlpost.yaml")
}

func TestEnvFileVarsUsedOnValidate(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"{{USER_ID}}"}`,
	})
	envPath := filepath.Join(fixtures, "dev.yml")
	if err := os.WriteFile(envPath, []byte("variables:\n  USER_ID: abc\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, stderr, code := execCLI(t, nil, []string{"validate", fixtures, "--env-file", envPath}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestValidateMultipleProtoPathRoots(t *testing.T) {
	root := writeTree(t, map[string]string{
		"protoA/a.proto": `syntax = "proto3";
package a.v1;
message PingRequest { string id = 1; }
message PingResponse { string id = 1; }
service A { rpc Ping(PingRequest) returns (PingResponse); }
`,
		"protoB/b.proto": `syntax = "proto3";
package b.v1;
message PongRequest { string id = 1; }
message PongResponse { string id = 1; }
service B { rpc Pong(PongRequest) returns (PongResponse); }
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../protoA
  - ../protoB
fixtures:
  - payload: a.json
    rpc: a.v1.A/Ping
  - payload: b.json
    rpc: b.v1.B/Pong
`,
		"fixtures/a.json": `{"id":"a"}`,
		"fixtures/b.json": `{"id":"b"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || len(rep.Fixtures) != 2 {
		t.Fatalf("report=%+v", rep)
	}
	if rep.Fixtures[0].Status != "valid" || rep.Fixtures[1].Status != "valid" {
		t.Fatalf("fixtures=%+v", rep.Fixtures)
	}
}

func TestValidateFileProtoPathResolvesSiblingImport(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/common.proto": `syntax = "proto3";
package demo.v1;
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
`,
		"proto/service.proto": `syntax = "proto3";
package demo.v1;
import "common.proto";
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../proto/service.proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"fixtures/get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || len(rep.Fixtures) != 1 || rep.Fixtures[0].Status != "valid" {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateFileProtoPathIgnoresNestedJunk(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/common.proto": `syntax = "proto3";
package demo.v1;
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
`,
		"proto/service.proto": `syntax = "proto3";
package demo.v1;
import "common.proto";
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`,
		"proto/nested/broken.proto": "this is not a proto file\n",
		"proto/google/protobuf/any.proto": `syntax = "proto3";
package google.protobuf;
message Any { string type_url = 1; bytes value = 2; }
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../proto/service.proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"fixtures/get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || len(rep.Fixtures) != 1 || rep.Fixtures[0].Status != "valid" {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateShadowedProtoPathKeepsEarlierRoot(t *testing.T) {
	root := writeTree(t, map[string]string{
		"protoA/shared.proto": `syntax = "proto3";
package a.v1;
message PingRequest { string id = 1; }
message PingResponse { string id = 1; }
`,
		"protoA/a.proto": `syntax = "proto3";
package a.v1;
import "shared.proto";
service A { rpc Ping(PingRequest) returns (PingResponse); }
`,
		"protoB/shared.proto": `syntax = "proto3";
package b.v1;
message Unused { string x = 1; }
`,
		"protoB/b.proto": `syntax = "proto3";
package b.v1;
message PongRequest { string id = 1; }
message PongResponse { string id = 1; }
service B { rpc Pong(PongRequest) returns (PongResponse); }
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../protoA
  - ../protoB
fixtures:
  - payload: a.json
    rpc: a.v1.A/Ping
  - payload: b.json
    rpc: b.v1.B/Pong
`,
		"fixtures/a.json": `{"id":"a"}`,
		"fixtures/b.json": `{"id":"b"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || len(rep.Fixtures) != 2 {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateNestedFileProtoPathImportFromAncestor(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/common.proto": `syntax = "proto3";
package demo.v1;
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
`,
		"proto/api/service.proto": `syntax = "proto3";
package demo.v1;
import "common.proto";
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../proto/api/service.proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"fixtures/get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || len(rep.Fixtures) != 1 || rep.Fixtures[0].Status != "valid" {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateFileProtoPathOutsideFixtureParent(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/common.proto": `syntax = "proto3";
package demo.v1;
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
`,
		"proto/api/service.proto": `syntax = "proto3";
package demo.v1;
import "common.proto";
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`,
		"apps/svc/fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../../../proto/api/service.proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"apps/svc/fixtures/get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "apps", "svc", "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
}

func TestValidateTransitiveImportUsesDepDirectory(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/api/service.proto": `syntax = "proto3";
package demo.v1;
import "vendor/dep.proto";
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`,
		"vendor/dep.proto": `syntax = "proto3";
package demo.v1;
import "helper.proto";
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
`,
		"vendor/helper.proto": `syntax = "proto3";
package demo.v1;
message UnusedHelper { int32 n = 1; }
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../proto/api/service.proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"fixtures/get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
}

func TestValidateSameLineAndCommentedImports(t *testing.T) {
	root := writeTree(t, map[string]string{
		"proto/common.proto": `syntax = "proto3";
package demo.v1;
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
`,
		"proto/broken.proto": "this is not a proto file\n",
		"proto/service.proto": `syntax = "proto3"; package demo.v1; import "common.proto";
/* import "broken.proto"; */
// import "broken.proto";
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../proto/service.proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`,
		"fixtures/get-user.json": `{"userId":"abc"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
}

func TestValidateListedFilesSameBasenameBothCompile(t *testing.T) {
	root := writeTree(t, map[string]string{
		"protoA/svc.proto": `syntax = "proto3";
package a.v1;
message PingRequest { string id = 1; }
message PingResponse { string id = 1; }
service A { rpc Ping(PingRequest) returns (PingResponse); }
`,
		"protoB/svc.proto": `syntax = "proto3";
package b.v1;
message PongRequest { string id = 1; }
message PongResponse { string id = 1; }
service B { rpc Pong(PongRequest) returns (PongResponse); }
`,
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../protoA/svc.proto
  - ../protoB/svc.proto
fixtures:
  - payload: a.json
    rpc: a.v1.A/Ping
  - payload: b.json
    rpc: b.v1.B/Pong
`,
		"fixtures/a.json": `{"id":"a"}`,
		"fixtures/b.json": `{"id":"b"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || len(rep.Fixtures) != 2 {
		t.Fatalf("report=%+v", rep)
	}
}

func TestValidateShadowedFileDoesNotLoadLaterDir(t *testing.T) {
	root := writeTree(t, map[string]string{
		"protoA/svc.proto": `syntax = "proto3";
package a.v1;
import "dep.proto";
message PingRequest { string id = 1; }
message PingResponse { string id = 1; }
service A { rpc Ping(PingRequest) returns (PingResponse); }
`,
		"protoA/dep.proto": `syntax = "proto3";
package a.v1;
`,
		"protoB/svc.proto": `syntax = "proto3";
package b.v1;
import "dep.proto";
message PongRequest { string id = 1; }
message PongResponse { string id = 1; }
service B { rpc Pong(PongRequest) returns (PongResponse); }
`,
		"protoB/dep.proto": "this is not a proto file\n",
		"fixtures/owlpost.yaml": `version: 1
protoPaths:
  - ../protoA/svc.proto
  - ../protoB/svc.proto
fixtures:
  - payload: a.json
    rpc: a.v1.A/Ping
  - payload: b.json
    rpc: b.v1.B/Pong
`,
		"fixtures/a.json": `{"id":"a"}`,
		"fixtures/b.json": `{"id":"b"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{"validate", filepath.Join(root, "fixtures"), "--output", "json"}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
}

func TestValidateInterrupt(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"abc"}`,
	})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	stdout, stderr, code := execCLI(t, ctx, []string{"validate", fixtures, "--output", "json"}, nil)
	if code != ExitInterrupt {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "interrupted")
}
