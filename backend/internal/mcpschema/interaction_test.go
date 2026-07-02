package mcpschema_test

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/mcpschema"
)

func TestInteractionTags(t *testing.T) {
	cases := []struct {
		methodType string
		call       mcpschema.CallType
		model      mcpschema.InteractionModel
	}{
		{"UNARY", mcpschema.CallTypeUnary, mcpschema.InteractionAtomic},
		{"SERVER_STREAMING", mcpschema.CallTypeServer, mcpschema.InteractionCollect},
		{"CLIENT_STREAMING", mcpschema.CallTypeClient, mcpschema.InteractionBatch},
		{"BIDI_STREAMING", mcpschema.CallTypeBidi, mcpschema.InteractionSession},
	}
	for _, tc := range cases {
		if got := mcpschema.CallTypeFromMethod(tc.methodType); got != tc.call {
			t.Errorf("%s callType: got %q want %q", tc.methodType, got, tc.call)
		}
		if got := mcpschema.InteractionModelFromMethod(tc.methodType); got != tc.model {
			t.Errorf("%s model: got %q want %q", tc.methodType, got, tc.model)
		}
	}
}
