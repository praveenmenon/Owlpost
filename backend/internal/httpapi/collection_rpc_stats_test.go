package httpapi

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
)

func TestCountPlainHTTPRequests(t *testing.T) {
	requests := []*types.Request{
		{ID: "1", GrpcFullMethod: ""},
		{ID: "2", GrpcFullMethod: "pkg.Service/Method"},
		{ID: "3", GrpcFullMethod: "   "},
		nil,
	}
	if got := countPlainHTTPRequests(requests); got != 2 {
		t.Fatalf("countPlainHTTPRequests() = %d, want 2", got)
	}
}

func TestBuildCollectionStats(t *testing.T) {
	requests := []*types.Request{
		{ID: "1"},
		{ID: "2", GrpcFullMethod: "pkg.S/M"},
	}
	stats := buildCollectionStats(requests, 5, true)
	if stats.HttpRequestCount != 1 {
		t.Fatalf("HttpRequestCount = %d, want 1", stats.HttpRequestCount)
	}
	if stats.RpcMethodCount != 5 {
		t.Fatalf("RpcMethodCount = %d, want 5", stats.RpcMethodCount)
	}
	if stats.ItemCount != 6 {
		t.Fatalf("ItemCount = %d, want 6", stats.ItemCount)
	}
	if !stats.ProtosReady {
		t.Fatal("expected protosReady true")
	}
}

func TestCountRPCMethodsForProtos_Empty(t *testing.T) {
	api := &API{logger: zerolog.Nop()}
	count, ready, err := api.countRPCMethodsForProtos(nil)
	if err != nil {
		t.Fatal(err)
	}
	if count != 0 || !ready {
		t.Fatalf("got count=%d ready=%v, want 0 true", count, ready)
	}
}

func TestCountRPCMethodsForProtos_DemoProto(t *testing.T) {
	path := filepath.Join("..", "..", "internal", "demo", "testdata", "demo.proto")
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read demo proto: %v", err)
	}
	api := &API{logger: zerolog.Nop()}
	count, ready, err := api.countRPCMethodsForProtos(map[string][]byte{
		"demo.proto": content,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !ready {
		t.Fatal("expected protosReady true")
	}
	if count < 1 {
		t.Fatalf("expected at least 1 RPC method, got %d", count)
	}
}

func TestCountRPCMethodsForProtos_InvalidProto(t *testing.T) {
	api := &API{logger: zerolog.Nop()}
	count, ready, err := api.countRPCMethodsForProtos(map[string][]byte{
		"bad.proto": []byte(`this is not valid proto syntax {{{`),
	})
	if err == nil {
		t.Fatal("expected compile error")
	}
	if count != 0 || ready {
		t.Fatalf("got count=%d ready=%v, want 0 false", count, ready)
	}
}

func TestRecomputeCollectionRPCStats_NoPool(t *testing.T) {
	api := &API{logger: zerolog.Nop(), pool: nil}
	if err := api.recomputeCollectionRPCStats(t.Context(), uuid.New(), "00000000-0000-0000-0000-000000000001"); err != nil {
		t.Fatalf("expected nil error without pool, got %v", err)
	}
}
