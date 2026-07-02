package mcpschema

import "github.com/praveenmenon/Owlpost/backend/internal/types"

// CallTypeFromMethod maps registry MethodType to mcpschema CallType.
func CallTypeFromMethod(methodType string) CallType {
	switch methodType {
	case "SERVER_STREAMING":
		return CallTypeServer
	case "CLIENT_STREAMING":
		return CallTypeClient
	case "BIDI_STREAMING":
		return CallTypeBidi
	default:
		return CallTypeUnary
	}
}

// InteractionModelFromMethod maps registry MethodType to agent interaction model.
func InteractionModelFromMethod(methodType string) InteractionModel {
	switch methodType {
	case "SERVER_STREAMING":
		return InteractionCollect
	case "CLIENT_STREAMING":
		return InteractionBatch
	case "BIDI_STREAMING":
		return InteractionSession
	default:
		return InteractionAtomic
	}
}

// TagsFromRPC derives call type and interaction model from an RPCMethod.
func TagsFromRPC(method *types.RPCMethod) (CallType, InteractionModel) {
	if method == nil {
		return CallTypeUnary, InteractionAtomic
	}
	return CallTypeFromMethod(method.MethodType), InteractionModelFromMethod(method.MethodType)
}
