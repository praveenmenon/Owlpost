package mcpschema_test

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

func testRegistry(t *testing.T, files map[string]string) *registry.Service {
	t.Helper()
	contents := make(map[string][]byte, len(files))
	for k, v := range files {
		contents[k] = []byte(v)
	}
	reg, err := registry.NewEphemeralFromVirtualFS(contents, obs.NewLogger())
	if err != nil {
		t.Fatalf("NewEphemeralFromVirtualFS: %v", err)
	}
	return reg
}

func schemaProps(t *testing.T, schema mcpschema.JSONSchema) map[string]any {
	t.Helper()
	props, ok := schema["properties"].(map[string]any)
	if !ok {
		t.Fatalf("expected properties on schema: %#v", schema)
	}
	return props
}
