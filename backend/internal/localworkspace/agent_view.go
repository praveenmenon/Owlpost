package localworkspace

import (
	"sort"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

// AgentCollectionView is the agent-facing collection summary (no internal ids).
type AgentCollectionView struct {
	Name             string `json:"name"`
	Description      string `json:"description,omitempty"`
	RequestCount     int    `json:"requestCount"`
	HTTPRequestCount int    `json:"httpRequestCount"`
	RPCMethodCount   int    `json:"rpcMethodCount"`
	ProtosReady      bool   `json:"protosReady"`
	IsSample         bool   `json:"isSample,omitempty"`
}

// AgentVariableView describes one unresolved or resolved variable for agents.
type AgentVariableView struct {
	Name        string   `json:"name"`
	Description string   `json:"description,omitempty"`
	Enum        []string `json:"enum,omitempty"`
	Resolved    bool     `json:"resolved"`
}

// AgentRequestView is the agent-facing request summary (no internal ids).
type AgentRequestView struct {
	Name              string              `json:"name"`
	Transport         string              `json:"transport"`
	HTTPMethod        string              `json:"httpMethod"`
	MethodType        string              `json:"methodType,omitempty"`
	GrpcMethod        string              `json:"grpcMethod,omitempty"`
	URL               string              `json:"url"`
	ProtoMessage      string              `json:"protoMessage,omitempty"`
	ResponseType      string              `json:"responseType,omitempty"`
	HTTPBodyMode      string              `json:"httpBodyMode,omitempty"`
	Invocable         bool                `json:"invocable"`
	InvocableReason   string              `json:"invocableReason,omitempty"`
	RequiredVariables     []AgentVariableView `json:"requiredVariables"`
	ResolvedVariableNames []string            `json:"resolvedVariableNames,omitempty"`
}

// AgentRunResultView is the agent-facing run result (no raw bytes or byte counts).
type AgentRunResultView struct {
	OK               bool     `json:"ok"`
	Transport        string   `json:"transport"`
	MethodType       string   `json:"methodType,omitempty"`
	FailureKind      string   `json:"failureKind,omitempty"`
	ResolvedURL      string   `json:"resolvedUrl,omitempty"`
	GrpcTarget       string   `json:"grpcTarget,omitempty"`
	GrpcMethod       string   `json:"grpcMethod,omitempty"`
	VariablesApplied []string `json:"variablesApplied,omitempty"`
	GrpcStatus       int      `json:"grpcStatus,omitempty"`
	GrpcStatusName   string   `json:"grpcStatusName,omitempty"`
	GrpcMessage      string   `json:"grpcMessage,omitempty"`
	IsDemo           bool     `json:"isDemo,omitempty"`
	ErrorMessage     string   `json:"errorMessage,omitempty"`
	Status           int      `json:"status,omitempty"`
	Decoded          string   `json:"decoded,omitempty"`
	DecodeError      string   `json:"decodeError,omitempty"`
	DurationMs       int64    `json:"durationMs,omitempty"`
}

// AgentCollectionRunEntry is one entry in a collection smoke run for agents.
type AgentCollectionRunEntry struct {
	RequestName string              `json:"requestName"`
	OK          bool                `json:"ok"`
	Error       string              `json:"error,omitempty"`
	Result      *AgentRunResultView `json:"result,omitempty"`
}

// SummarizeCollectionsForAgent builds agent-facing collection list output.
func SummarizeCollectionsForAgent(cols []Collection) []AgentCollectionView {
	out := make([]AgentCollectionView, 0, len(cols))
	for _, col := range cols {
		view := AgentCollectionView{
			Name:         col.Name,
			Description:  col.Description,
			RequestCount: len(col.Requests),
			IsSample:     col.IsSample,
		}
		if col.Stats != nil {
			view.HTTPRequestCount = col.Stats.HTTPRequestCount
			view.RPCMethodCount = col.Stats.RPCMethodCount
			view.ProtosReady = col.Stats.ProtosReady
		}
		out = append(out, view)
	}
	return out
}

// SummarizeRequestForAgent builds an agent-facing request summary.
// regErr is the error from loading protos when reg is nil (e.g. parse/merge failure).
func SummarizeRequestForAgent(col *Collection, req *SavedRequest, cfg EnvConfig, reg *registry.Service, regErr error) AgentRequestView {
	inv, reason := Invocable(req, reg, regErr)
	if inv {
		if ok, why := CheckImportedHostTrust(col, req, cfg); !ok {
			inv, reason = false, why
		}
	}
	res := ResolveOrAsk(col, req, cfg)

	transport := "HTTP"
	grpcMethod := strings.TrimSpace(req.GrpcFullMethod)
	if grpcMethod != "" {
		transport = "gRPC"
	}

	httpMethod := strings.ToUpper(strings.TrimSpace(req.Method))
	if httpMethod == "" {
		httpMethod = "GET"
	}

	methodType := lookupRPCMethodType(reg, grpcMethod)
	if methodType == "" && strings.TrimSpace(req.MethodType) != "" {
		methodType = strings.ToUpper(strings.TrimSpace(req.MethodType))
	}

	required := make([]AgentVariableView, 0, len(res.RequiredInputs))
	for _, ri := range res.RequiredInputs {
		required = append(required, AgentVariableView{
			Name:        ri.Name,
			Description: ri.Description,
			Enum:        ri.Enum,
			Resolved:    false,
		})
	}

	resolvedNames := sortedResolvedVariableNames(res.DiskResolved)

	return AgentRequestView{
		Name:                  req.Name,
		Transport:             transport,
		HTTPMethod:            httpMethod,
		MethodType:            methodType,
		GrpcMethod:            strings.TrimPrefix(grpcMethod, "/"),
		URL:                   req.URL,
		ProtoMessage:          req.ProtoMessage,
		ResponseType:          req.ResponseType,
		HTTPBodyMode:          req.HTTPBodyMode,
		Invocable:             inv,
		InvocableReason:       reason,
		RequiredVariables:     required,
		ResolvedVariableNames: resolvedNames,
	}
}

// AgentCollectionRunFromResults maps internal run results to agent-facing entries.
func AgentCollectionRunFromResults(results []RunCollectionResult) []AgentCollectionRunEntry {
	out := make([]AgentCollectionRunEntry, 0, len(results))
	for _, r := range results {
		entry := AgentCollectionRunEntry{
			RequestName: r.RequestName,
			OK:          r.OK,
			Error:       r.Error,
		}
		if r.Run != nil {
			entry.Result = BuildAgentRunResult(AgentRunInput{
				SavedReq: r.Run.SavedReq,
				RunReq:   r.Run.RunReq,
				Result:   r.Run.Result,
				IsDemo:   r.Run.IsDemo,
				VarNames: r.Run.VarNames,
			})
		}
		out = append(out, entry)
	}
	return out
}

func sortedResolvedVariableNames(resolved map[string]string) []string {
	if len(resolved) == 0 {
		return nil
	}
	names := make([]string, 0, len(resolved))
	for name := range resolved {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func lookupRPCMethodType(reg *registry.Service, grpcFullMethod string) string {
	grpcFullMethod = strings.TrimSpace(grpcFullMethod)
	if grpcFullMethod == "" || reg == nil {
		return ""
	}
	full := strings.TrimPrefix(grpcFullMethod, "/")
	methods, err := reg.ListRPCMethods()
	if err != nil {
		return ""
	}
	for _, m := range methods {
		if m.FullMethod == full || "/"+m.FullMethod == grpcFullMethod {
			return m.MethodType
		}
	}
	return ""
}
