package mcp

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localapi"
	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/sidecarhttp"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestLoadCollectionRegistry_ProtoParseFailure(t *testing.T) {
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	collection := `{
  "version": 1,
  "id": "bad-proto",
  "name": "Bad Proto",
  "requests": [{"id": "r1", "name": "Unary", "url": "localhost:50051", "grpcFullMethod": "demo.v1.UserService/GetUser"}]
}`
	if err := os.WriteFile(filepath.Join(colDir, "bad-proto.json"), []byte(collection), 0o644); err != nil {
		t.Fatal(err)
	}
	protoDir := filepath.Join(colDir, "bad-proto", "protos")
	if err := os.MkdirAll(protoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(protoDir, "bad.proto"), []byte("this is not valid proto syntax"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)

	state := sidecarhttp.NewState(obs.NewLogger())
	svc := NewService(state)

	reg, _, loadErr := svc.loadCollectionRegistry("bad-proto")
	if loadErr == nil {
		t.Fatal("expected proto load error")
	}
	if reg != nil {
		t.Fatal("expected nil registry on load failure")
	}

	col, err := localworkspace.GetCollectionByName(home, "Bad Proto")
	if err != nil {
		t.Fatalf("GetCollectionByName: %v", err)
	}
	view := localworkspace.SummarizeRequestForAgent(col, &col.Requests[0], localworkspace.EnvConfig{}, reg, loadErr)
	if view.Invocable {
		t.Fatal("expected not invocable")
	}
	if view.InvocableReason == "" || view.InvocableReason == "proto registry not loaded" {
		t.Fatalf("expected actual load error in invocableReason, got %q", view.InvocableReason)
	}
}

func TestLoadCollectionRegistry_HTTPOnlyCollection(t *testing.T) {
	home := t.TempDir()
	collection := `{
  "version": 1,
  "id": "http-only",
  "name": "HTTP Only",
  "requests": [{"id": "r1", "name": "Ping", "method": "GET", "url": "https://example.com"}]
}`
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(colDir, "http-only.json"), []byte(collection), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)

	state := sidecarhttp.NewState(obs.NewLogger())
	svc := NewService(state)
	col := &localworkspace.Collection{ID: "http-only", Name: "HTTP Only"}

	reg, run, err := svc.loadRegistryForCollection(col)
	if err != nil {
		t.Fatalf("loadRegistryForCollection: %v", err)
	}
	if reg == nil {
		t.Fatal("expected empty registry service")
	}
	if run == nil {
		t.Fatal("expected runner service")
	}
}

func TestLoadCollectionRegistry_ClearsStaleProtos(t *testing.T) {
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}
	withProtos := `{
  "version": 1,
  "id": "grpc-col",
  "name": "gRPC Collection",
  "requests": []
}`
	httpOnly := `{
  "version": 1,
  "id": "http-only",
  "name": "HTTP Only",
  "requests": []
}`
	if err := os.WriteFile(filepath.Join(colDir, "grpc-col.json"), []byte(withProtos), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(colDir, "http-only.json"), []byte(httpOnly), 0o644); err != nil {
		t.Fatal(err)
	}
	protoDir := filepath.Join(colDir, "grpc-col", "protos")
	if err := os.MkdirAll(protoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(protoDir, "demo.proto"), []byte(`syntax = "proto3"; package demo.v1;
service UserService { rpc GetUser(GetUserRequest) returns (GetUserResponse); }
message GetUserRequest { string id = 1; } message GetUserResponse { string id = 1; }`), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("OWLPOST_HOME", home)

	state := sidecarhttp.NewState(obs.NewLogger())
	svc := NewService(state)

	grpcCol := &localworkspace.Collection{ID: "grpc-col"}
	reg, _, err := svc.loadRegistryForCollection(grpcCol)
	if err != nil {
		t.Fatalf("load grpc collection: %v", err)
	}
	methods, err := reg.ListRPCMethods()
	if err != nil || len(methods) == 0 {
		t.Fatalf("expected grpc methods loaded, err=%v methods=%d", err, len(methods))
	}

	httpCol := &localworkspace.Collection{ID: "http-only"}
	reg, _, err = svc.loadRegistryForCollection(httpCol)
	if err != nil {
		t.Fatalf("load http-only collection: %v", err)
	}
	methods, err = reg.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods on empty registry: %v", err)
	}
	if len(methods) != 0 {
		t.Fatalf("expected stale registry cleared, got methods=%#v", methods)
	}
}

func TestLoadRegistryForCollection_ConcurrentCollections(t *testing.T) {
	home := t.TempDir()
	colDir := filepath.Join(home, "collections")
	if err := os.MkdirAll(colDir, 0o755); err != nil {
		t.Fatal(err)
	}

	writeCollection := func(id, protoContent string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(colDir, id+".json"), []byte(`{
  "version": 1,
  "id": "`+id+`",
  "name": "`+id+`",
  "requests": []
}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if protoContent == "" {
			return
		}
		protoDir := filepath.Join(colDir, id, "protos")
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(protoDir, id+".proto"), []byte(protoContent), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	writeCollection("alpha", `syntax = "proto3"; package alpha.v1;
service AlphaService { rpc GetAlpha(AlphaRequest) returns (AlphaResponse); }
message AlphaRequest { string id = 1; } message AlphaResponse { string id = 1; }`)
	writeCollection("beta", `syntax = "proto3"; package beta.v1;
service BetaService { rpc GetBeta(BetaRequest) returns (BetaResponse); }
message BetaRequest { string id = 1; } message BetaResponse { string id = 1; }`)
	t.Setenv("OWLPOST_HOME", home)

	state := sidecarhttp.NewState(obs.NewLogger())
	svc := NewService(state)

	type want struct {
		fullMethod   string
		messageType  string
		methodCount  int
	}
	expectations := map[string]want{
		"alpha": {fullMethod: "alpha.v1.AlphaService/GetAlpha", messageType: "alpha.v1.AlphaRequest", methodCount: 1},
		"beta":  {fullMethod: "beta.v1.BetaService/GetBeta", messageType: "beta.v1.BetaRequest", methodCount: 1},
	}

	const iterations = 64
	var wg sync.WaitGroup
	errCh := make(chan error, iterations*2)
	for i := 0; i < iterations; i++ {
		for _, id := range []string{"alpha", "beta"} {
			wg.Add(1)
			go func(id string) {
				defer wg.Done()
				col := &localworkspace.Collection{ID: id}
				reg, run, err := svc.loadRegistryForCollection(col)
				if err != nil {
					errCh <- err
					return
				}
				exp := expectations[id]
				methods, err := reg.ListRPCMethods()
				if err != nil {
					errCh <- err
					return
				}
				if len(methods) != exp.methodCount {
					t.Errorf("collection %s: expected %d rpc methods, got %d", id, exp.methodCount, len(methods))
					return
				}
				if len(methods) > 0 && methods[0].FullMethod != exp.fullMethod {
					t.Errorf("collection %s: expected %s, got %s", id, exp.fullMethod, methods[0].FullMethod)
					return
				}
				_, err = localapi.EncodeBody(run, localapi.EncodeRequest{
					MessageType: exp.messageType,
					Fields:      []types.BodyField{{Path: "id", Value: "x"}},
				})
				if err != nil {
					t.Errorf("collection %s: runner encode with registry message type: %v", id, err)
				}
			}(id)
		}
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatal(err)
	}
}
