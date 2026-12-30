package localapi

import (
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

func TestFlattenMessageFields_NestedPaths(t *testing.T) {
	reg, err := registry.NewEphemeralFromVirtualFS(map[string][]byte{
		"test.proto": []byte(localapiTestProto),
	}, obs.NewLogger())
	if err != nil {
		t.Fatalf("registry: %v", err)
	}

	fields, err := FlattenMessageFields(reg, "localapi.test.SampleRequest")
	if err != nil {
		t.Fatalf("FlattenMessageFields: %v", err)
	}
	if len(fields) == 0 {
		t.Fatal("expected fields")
	}

	paths := make(map[string]bool)
	for _, f := range fields {
		p, _ := f["path"].(string)
		paths[p] = true
	}
	if !paths["id"] {
		t.Fatalf("missing id path in %v", fields)
	}
	if !paths["event.text"] && !paths["event.status"] {
		t.Fatalf("expected nested event paths in %v", fields)
	}
}

func TestFlattenMessageFields_UnknownMessage(t *testing.T) {
	reg, err := registry.NewEphemeralFromVirtualFS(map[string][]byte{
		"test.proto": []byte(localapiTestProto),
	}, obs.NewLogger())
	if err != nil {
		t.Fatalf("registry: %v", err)
	}
	_, err = FlattenMessageFields(reg, "localapi.test.DoesNotExist")
	if err == nil {
		t.Fatal("expected error for unknown message")
	}
	if !strings.Contains(err.Error(), "localapi.test.DoesNotExist") {
		t.Fatalf("expected FQN in error, got %v", err)
	}
}
