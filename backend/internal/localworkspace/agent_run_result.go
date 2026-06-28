package localworkspace

import (
	"fmt"
	"net/url"
	"sort"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"google.golang.org/grpc/codes"
)

// AgentRunInput carries execution context for building an agent-facing run result.
type AgentRunInput struct {
	SavedReq *SavedRequest
	RunReq   *runner.RunReq
	Result   *runner.RunRes
	IsDemo   bool
	VarNames []string
}

// SavedRequestRun is the full outcome of ExecuteSavedRequest.
type SavedRequestRun struct {
	SavedReq *SavedRequest
	Result   *runner.RunRes
	RunReq   *runner.RunReq
	IsDemo   bool
	VarNames []string
}

// BuildAgentRunResult maps runner output and run context to a transport-aware agent view.
func BuildAgentRunResult(in AgentRunInput) *AgentRunResultView {
	if in.Result == nil {
		return nil
	}
	res := in.Result

	view := &AgentRunResultView{
		Status:     res.Status,
		DurationMs: res.NetworkDurationMs,
	}
	if len(in.VarNames) > 0 {
		view.VariablesApplied = append([]string(nil), in.VarNames...)
	}
	if in.RunReq != nil {
		view.ResolvedURL = in.RunReq.URL
	}

	transport := "HTTP"
	if in.SavedReq != nil && strings.TrimSpace(in.SavedReq.GrpcFullMethod) != "" {
		transport = "gRPC"
		view.GrpcMethod = strings.TrimPrefix(strings.TrimSpace(in.SavedReq.GrpcFullMethod), "/")
		if in.RunReq != nil {
			view.GrpcTarget = parseGrpcTarget(in.RunReq.URL)
			if mt := strings.TrimSpace(in.RunReq.MethodType); mt != "" {
				view.MethodType = strings.ToUpper(mt)
			}
		}
	}
	view.Transport = transport

	if in.IsDemo {
		view.IsDemo = true
	}

	if transport == "gRPC" {
		populateGrpcRunView(view, res)
	} else {
		populateHTTPRunView(view, res)
	}
	return view
}

func populateGrpcRunView(view *AgentRunResultView, res *runner.RunRes) {
	view.GrpcStatus = res.GrpcStatus
	view.GrpcMessage = res.GrpcMessage
	view.GrpcStatusName = codes.Code(res.GrpcStatus).String()

	if res.DecodeError != "" {
		view.OK = false
		view.Decoded = ""
		view.DecodeError = res.DecodeError
		view.FailureKind = "decode"
		view.ErrorMessage = res.DecodeError
		return
	}

	if res.GrpcStatus != 0 {
		view.OK = false
		view.Decoded = ""
		view.FailureKind = grpcFailureKind(res.GrpcStatus)
		view.ErrorMessage = grpcErrorMessage(res.GrpcStatus, res.GrpcMessage)
		return
	}

	view.OK = true
	view.Decoded = res.Decoded
}

func populateHTTPRunView(view *AgentRunResultView, res *runner.RunRes) {
	if res.DecodeError != "" {
		view.OK = false
		view.Decoded = ""
		view.DecodeError = res.DecodeError
		view.FailureKind = "decode"
		view.ErrorMessage = res.DecodeError
		return
	}

	if res.Status < 200 || res.Status >= 300 {
		view.OK = false
		view.Decoded = ""
		view.FailureKind = "http"
		view.ErrorMessage = fmt.Sprintf("HTTP %d", res.Status)
		return
	}

	view.OK = true
	view.Decoded = res.Decoded
}

func grpcFailureKind(grpcStatus int) string {
	if grpcStatus == int(codes.Unavailable) {
		return "connection"
	}
	return "rpc"
}

func grpcErrorMessage(grpcStatus int, grpcMessage string) string {
	name := codes.Code(grpcStatus).String()
	if grpcMessage != "" {
		return fmt.Sprintf("%d %s: %s", grpcStatus, name, grpcMessage)
	}
	return fmt.Sprintf("%d %s", grpcStatus, name)
}

func parseGrpcTarget(rawURL string) string {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return ""
	}
	if !strings.Contains(rawURL, "://") {
		rawURL = "http://" + rawURL
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	return u.Host
}

func sortedVarNames(vars map[string]string) []string {
	if len(vars) == 0 {
		return nil
	}
	names := make([]string, 0, len(vars))
	for k := range vars {
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}
