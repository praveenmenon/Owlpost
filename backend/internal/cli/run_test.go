package cli

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
	"google.golang.org/protobuf/types/known/anypb"
)

func TestRunUnarySuccessAndMetadata(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer {{API_TOKEN}}"
  x-request-id: "req-1"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"user-1"}`})
	protoDir := filepath.Join(root, "proto")
	var gotAuth, gotID string
	md := methodFromDisk(t, protoDir, demoGetUserRPC)
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		gotAuth = incomingAuth(ctx)
		idField := req.ProtoReflect().Descriptor().Fields().ByName("user_id")
		gotID = req.ProtoReflect().Get(idField).String()
		return echoGetUser(md)(ctx, req)
	}, nil)

	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures,
		"--target", "http://" + addr,
		"--var", "API_TOKEN=" + testCanary,
		"--output", "json",
	}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	if gotID != "user-1" {
		t.Errorf("id=%q", gotID)
	}
	if gotAuth != "Bearer "+testCanary {
		t.Errorf("auth=%q", gotAuth)
	}
	requireNotContains(t, stdout, testCanary)
	requireNotContains(t, stderr, testCanary)
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if !rep.OK || rep.Fixtures[0].Status != "OK" {
		t.Fatalf("report=%+v", rep)
	}
	if len(rep.Fixtures[0].Response) > 0 {
		t.Fatal("response body printed without --show-response")
	}
}

func TestRunShowResponse(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"user-1"}`,
	})
	addr, _ := startGetUserServer(t, filepath.Join(root, "proto"), nil, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--show-response", "--output", "json",
	}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "ada")
	requireContains(t, stdout, `"response"`)
}

func TestRunShowResponseAny(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-any.json
    rpc: demo.v1.UserService/GetAny
`, map[string]string{"get-any.json": `{"userId":"1"}`})
	md := methodFromDisk(t, filepath.Join(root, "proto"), "demo.v1.UserService/GetAny")
	widgetDesc := md.ParentFile().Messages().ByName("Widget")
	if widgetDesc == nil {
		t.Fatal("missing Widget message")
	}
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		widget := dynamicpb.NewMessage(widgetDesc)
		widget.Set(widgetDesc.Fields().ByName("id"), protoreflect.ValueOfString("w1"))
		widget.Set(widgetDesc.Fields().ByName("label"), protoreflect.ValueOfString("any-body-widget"))
		packed, err := anypb.New(widget)
		if err != nil {
			return nil, err
		}
		resp := dynamicpb.NewMessage(md.Output())
		resp.Set(md.Output().Fields().ByName("payload"), protoreflect.ValueOfMessage(packed.ProtoReflect()))
		return resp, nil
	}, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--show-response", "--output", "json",
	}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "any-body-widget")
	requireContains(t, stdout, "demo.v1.Widget")
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if len(rep.Fixtures) != 1 || len(rep.Fixtures[0].Response) == 0 {
		t.Fatalf("response dropped: %+v", rep.Fixtures)
	}
}

func TestMarshalResponseUnknownAnySurfacesError(t *testing.T) {
	root, _ := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	reg, err := compileRegistry(&fixture.Manifest{Dir: filepath.Join(root, "proto"), ProtoPaths: []string{"."}})
	if err != nil {
		t.Fatal(err)
	}
	md, err := reg.GetMethodDescriptor("demo.v1.UserService/GetAny")
	if err != nil {
		t.Fatal(err)
	}
	resp := dynamicpb.NewMessage(md.Output())
	unknown := &anypb.Any{TypeUrl: "type.googleapis.com/demo.v1.DoesNotExist", Value: []byte{0x0a, 0x01, 0x78}}
	resp.Set(md.Output().Fields().ByName("payload"), protoreflect.ValueOfMessage(unknown.ProtoReflect()))
	raw, err := marshalResponse(reg, resp)
	if err == nil {
		t.Fatal("expected marshal error for unknown Any type")
	}
	if raw != nil {
		t.Fatalf("dropped-body fallback returned %s", raw)
	}
}

func TestRunShowResponseEncodeFailureMarksNotOK(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-any.json
    rpc: demo.v1.UserService/GetAny
`, map[string]string{"get-any.json": `{"userId":"1"}`})
	md := methodFromDisk(t, filepath.Join(root, "proto"), "demo.v1.UserService/GetAny")
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		resp := dynamicpb.NewMessage(md.Output())
		unknown := &anypb.Any{TypeUrl: "type.googleapis.com/demo.v1.DoesNotExist", Value: []byte{0x0a, 0x01, 0x78}}
		resp.Set(md.Output().Fields().ByName("payload"), protoreflect.ValueOfMessage(unknown.ProtoReflect()))
		return resp, nil
	}, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--show-response", "--output", "json",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if len(rep.Fixtures) != 1 {
		t.Fatalf("fixtures=%+v", rep.Fixtures)
	}
	it := rep.Fixtures[0]
	if it.OK == nil || *it.OK {
		t.Fatalf("want ok=false, got %+v", it)
	}
	requireContains(t, it.Error, "encode response")
}

func TestRunUnexpectedStatusExit1(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"missing"}`,
	})
	md := methodFromDisk(t, filepath.Join(root, "proto"), demoGetUserRPC)
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		return nil, status.Error(codes.Internal, "boom "+testCanary)
	}, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--output", "json",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "INTERNAL")
	requireNotContains(t, stdout, testCanary)
	requireNotContains(t, stderr, testCanary)
	requireNotContains(t, stdout, "boom")
}

func TestRunExpectedNotFound(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
    expect: NOT_FOUND
`, map[string]string{"get-user.json": `{"userId":"missing"}`})
	md := methodFromDisk(t, filepath.Join(root, "proto"), demoGetUserRPC)
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		return nil, status.Error(codes.NotFound, "nope")
	}, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--output", "json",
	}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "NOT_FOUND")
}

func TestRunUnavailableFailsUnlessExpected(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://127.0.0.1:1", "--timeout", "1s", "--output", "json",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "error")
}

func TestRunCustomCA(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	opt, caPEM := tlsServerOpt(t)
	addr, _ := startGetUserServer(t, filepath.Join(root, "proto"), nil, opt)
	caPath := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(caPath, caPEM, 0o644); err != nil {
		t.Fatal(err)
	}
	target := "https://" + addr
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", target, "--cacert", caPath, "--timeout", "5s",
	}, nil)
	if code != ExitOK {
		t.Fatalf("with CA code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	_, stderr, code = execCLI(t, nil, []string{
		"run", fixtures, "--target", target, "--timeout", "3s",
	}, nil)
	if code != ExitFail && code != ExitUsage {
		t.Fatalf("without CA code=%d stderr=%s", code, stderr)
	}
	if code == ExitOK {
		t.Fatal("expected TLS failure without CA")
	}
}

func TestRunTimeout(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	md := methodFromDisk(t, filepath.Join(root, "proto"), demoGetUserRPC)
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		select {
		case <-time.After(2 * time.Second):
			return echoGetUser(md)(ctx, req)
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--timeout", "400ms", "--output", "json",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "DEADLINE_EXCEEDED")
}

func TestRunInterruptStopsBatch(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), twoFixtureManifest(), map[string]string{
		"get-user.json":    `{"userId":"1"}`,
		"create-user.json": `{"name":"ada"}`,
	})
	md := methodFromDisk(t, filepath.Join(root, "proto"), demoGetUserRPC)
	started := make(chan struct{})
	var calls atomic.Int32
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		calls.Add(1)
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	}, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		<-started
		cancel()
	}()
	_, stderr, code := execCLI(t, ctx, []string{
		"run", fixtures, "--target", "http://" + addr, "--timeout", "5s",
	}, nil)
	if code != ExitInterrupt {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
	if calls.Load() != 1 {
		t.Fatalf("calls=%d, want 1 (stopped the batch)", calls.Load())
	}
}

func TestRunPrepareFailureSendsZeroCalls(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), twoFixtureManifest(), map[string]string{
		"get-user.json":    `{"userId":"1"}`,
		"create-user.json": `{"name":"ada"}`,
	})
	protoPath := filepath.Join(root, "proto", "demo.proto")
	changed := `syntax = "proto3";
package demo.v1;
message GetUserRequest { string user_id = 1; }
message GetUserResponse { string user_id = 1; string name = 2; }
message CreateUserRequest { string display_name = 1; }
message CreateUserResponse { string user_id = 1; }
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
}
`
	if err := os.WriteFile(protoPath, []byte(changed), 0o644); err != nil {
		t.Fatal(err)
	}
	addr, calls := startGetUserServer(t, filepath.Join(root, "proto"), nil, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--output", "json",
	}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	if calls.Load() != 0 {
		t.Fatalf("server received %d calls, want 0", calls.Load())
	}
	requireContains(t, stdout, "create-user.json")
}

func TestRunPlaintextAuthNonLoopbackRefused(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer {{API_TOKEN}}"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"1"}`})
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures,
		"--target", "http://192.0.2.1:443",
		"--var", "API_TOKEN=" + testCanary,
		"--timeout", "1s",
	}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout+stderr, "allow-plaintext")
	requireNotContains(t, stdout+stderr, testCanary)
}

func TestRunPlaintextAuthLoopbackAllowed(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer tok"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"1"}`})
	addr, _ := startGetUserServer(t, filepath.Join(root, "proto"), nil, nil)
	_, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr,
	}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestRunAllowPlaintextNonLoopback(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
metadata:
  authorization: "Bearer tok"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{"get-user.json": `{"userId":"1"}`})
	_, stderr, code := execCLI(t, nil, []string{
		"run", fixtures,
		"--target", "http://192.0.2.1:1",
		"--allow-plaintext",
		"--timeout", "200ms",
		"--output", "json",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stderr=%s (want dial failure after allowing plaintext)", code, stderr)
	}
}

func TestRunConnectionErrorShown(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://127.0.0.1:1", "--timeout", "1s",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	combined := stdout + stderr
	if combined == "" {
		t.Fatal("expected connection error text")
	}
	requireNotContains(t, combined, "nil")
}

func TestRunTargetFromEnvFile(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	addr, _ := startGetUserServer(t, filepath.Join(root, "proto"), nil, nil)
	envPath := filepath.Join(fixtures, "staging.env.yml")
	if err := os.WriteFile(envPath, []byte("target: http://"+addr+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, stderr, code := execCLI(t, nil, []string{"run", fixtures, "--env-file", envPath}, nil)
	if code != ExitOK {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
}

func TestRunContinueAfterFailedCall(t *testing.T) {
	root, fixtures := writeFixtureDir(t, demoProto(t), `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
  - payload: get-user-2.json
    rpc: demo.v1.UserService/GetUser
`, map[string]string{
		"get-user.json":   `{"userId":"missing"}`,
		"get-user-2.json": `{"userId":"ok"}`,
	})
	md := methodFromDisk(t, filepath.Join(root, "proto"), demoGetUserRPC)
	var n atomic.Int32
	addr := startTestServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		i := n.Add(1)
		if i == 1 {
			return nil, status.Error(codes.NotFound, "missing")
		}
		return echoGetUser(md)(ctx, req)
	}, nil)
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://" + addr, "--output", "json",
	}, nil)
	if code != ExitFail {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	if n.Load() != 2 {
		t.Fatalf("calls=%d, want 2", n.Load())
	}
	var rep report
	if err := json.Unmarshal([]byte(stdout), &rep); err != nil {
		t.Fatal(err)
	}
	if len(rep.Fixtures) != 2 {
		t.Fatalf("fixtures=%+v", rep.Fixtures)
	}
}

func TestRunMalformedCacertExit2(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	caPath := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(caPath, []byte("-----BEGIN CERTIFICATE-----\nM\n-----END CERTIFICATE-----\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	stdout, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "https://127.0.0.1:1", "--cacert", caPath, "--timeout", "1s", "--output", "json",
	}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stdout=%s stderr=%s", code, stdout, stderr)
	}
	requireContains(t, stdout, "cacert")
}

func TestRunCacertRequiresHTTPS(t *testing.T) {
	_, fixtures := writeFixtureDir(t, demoProto(t), defaultManifest(), map[string]string{
		"get-user.json": `{"userId":"1"}`,
	})
	caPath := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(caPath, []byte("-----BEGIN CERTIFICATE-----\nM\n-----END CERTIFICATE-----\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, stderr, code := execCLI(t, nil, []string{
		"run", fixtures, "--target", "http://127.0.0.1:1", "--cacert", caPath,
	}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d stderr=%s", code, stderr)
	}
	requireContains(t, stderr, "https://")
}
