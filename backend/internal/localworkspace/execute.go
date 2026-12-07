package localworkspace

import (
	"fmt"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/demo"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

// Invocable reports whether MCP v1 may run this saved request (unary HTTP or unary gRPC).
// regErr is the error from loading protos when reg is nil (e.g. parse/merge failure).
func Invocable(req *SavedRequest, reg *registry.Service, regErr error) (bool, string) {
	if req == nil {
		return false, "request is nil"
	}
	grpcMethod := strings.TrimSpace(req.GrpcFullMethod)
	if grpcMethod == "" {
		return true, ""
	}
	if reg == nil {
		if regErr != nil {
			return false, regErr.Error()
		}
		return false, "proto registry not loaded"
	}
	full := strings.TrimPrefix(grpcMethod, "/")
	methods, err := reg.ListRPCMethods()
	if err != nil {
		return false, err.Error()
	}
	for _, m := range methods {
		if m.FullMethod != full && "/"+m.FullMethod != grpcMethod {
			continue
		}
		return invocableForMethodType(m.MethodType)
	}
	return false, "grpc method not found in loaded protos"
}

func invocableForMethodType(methodType string) (bool, string) {
	switch methodType {
	case "UNARY":
		return true, ""
	case "SERVER_STREAMING", "CLIENT_STREAMING", "BIDI_STREAMING":
		return false, fmt.Sprintf("streaming RPC (%s) not yet supported via MCP", methodType)
	default:
		return false, fmt.Sprintf("unsupported gRPC RPC type %q", methodType)
	}
}

// SummarizeRequest builds list_requests entry including runSchema from ResolveOrAsk.
func SummarizeRequest(col *Collection, req *SavedRequest, cfg EnvConfig, reg *registry.Service) RequestSummary {
	inv, reason := Invocable(req, reg, nil)
	if inv {
		if ok, why := CheckImportedHostTrust(col, req, cfg); !ok {
			inv, reason = false, why
		}
	}
	res := ResolveOrAsk(col, req, cfg)
	return RequestSummary{
		ID:              req.ID,
		Name:            req.Name,
		Method:          req.Method,
		URL:             req.URL,
		GrpcFullMethod:  req.GrpcFullMethod,
		Invocable:       inv,
		InvocableReason: reason,
		RunSchema:       res.RunSchema,
	}
}

// ExecuteSavedRequest runs one saved request after variable finalization.
func ExecuteSavedRequest(
	col *Collection,
	req *SavedRequest,
	agentVars map[string]string,
	cfg EnvConfig,
	reg *registry.Service,
	run *runner.Service,
) (*SavedRequestRun, error) {
	if inv, reason := Invocable(req, reg, nil); !inv {
		return nil, fmt.Errorf("request not invocable: %s", reason)
	}
	res := ResolveOrAsk(col, req, cfg)
	vars, err := FinalizeVariables(res, agentVars)
	if err != nil {
		return nil, err
	}
	runReq, err := SavedRequestToRunReq(col, req, vars, reg)
	if err != nil {
		return nil, err
	}
	if ok, reason := AssertImportedExecutionHost(col, runReq.URL); !ok {
		return nil, fmt.Errorf("request not invocable: %s", reason)
	}
	if col != nil && col.ImportedFrom != nil {
		runReq.CheckRedirect = RedirectChecker(col.ImportedFrom.TrustedHosts)
	}
	varNames := sortedVarNames(vars)
	out := &SavedRequestRun{
		SavedReq: req,
		RunReq:   runReq,
		VarNames: varNames,
	}
	if demo.IsDemoURL(runReq.URL) {
		out.IsDemo = true
		out.Result, err = demo.GenerateMockResponse(run, runReq)
		return out, err
	}
	out.Result, err = run.Run(runReq)
	if err != nil {
		out.Result = HTTPRunErrorResult(err)
		return out, nil
	}
	return out, nil
}

// RunCollectionResult is one entry in a collection smoke run.
type RunCollectionResult struct {
	RequestID   string           `json:"requestId"`
	RequestName string           `json:"requestName"`
	OK          bool             `json:"ok"`
	Error       string           `json:"error,omitempty"`
	Run         *SavedRequestRun `json:"-"`
}

// ExecuteCollection runs all invocable requests sequentially; continues on failure.
func ExecuteCollection(
	col *Collection,
	agentVars map[string]string,
	cfg EnvConfig,
	reg *registry.Service,
	run *runner.Service,
) []RunCollectionResult {
	out := make([]RunCollectionResult, 0, len(col.Requests))
	for i := range col.Requests {
		req := &col.Requests[i]
		entry := RunCollectionResult{RequestID: req.ID, RequestName: req.Name}
		savedRun, err := ExecuteSavedRequest(col, req, agentVars, cfg, reg, run)
		if err != nil {
			entry.Error = err.Error()
		} else {
			entry.Run = savedRun
			view := BuildAgentRunResult(AgentRunInput{
				SavedReq: savedRun.SavedReq,
				RunReq:   savedRun.RunReq,
				Result:   savedRun.Result,
				IsDemo:   savedRun.IsDemo,
				VarNames: savedRun.VarNames,
			})
			entry.OK = view != nil && view.OK
		}
		out = append(out, entry)
	}
	return out
}
