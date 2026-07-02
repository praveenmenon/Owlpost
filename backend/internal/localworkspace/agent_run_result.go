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
		DurationMs: res.NetworkDurationMs,
	}
	if len(in.VarNames) > 0 {
		view.VariablesApplied = append([]string(nil), in.VarNames...)
	}
	safeURL := agentSafeResolvedURL(in)
	if safeURL != "" {
		view.ResolvedURL = safeURL
	}

	transport := "HTTP"
	if in.SavedReq != nil && strings.TrimSpace(in.SavedReq.GrpcFullMethod) != "" {
		transport = "gRPC"
		view.GrpcMethod = strings.TrimPrefix(strings.TrimSpace(in.SavedReq.GrpcFullMethod), "/")
		if safeURL != "" {
			view.GrpcTarget = agentSafeGrpcTarget(safeURL)
			if in.RunReq != nil {
				if mt := strings.TrimSpace(in.RunReq.MethodType); mt != "" {
					view.MethodType = strings.ToUpper(mt)
				}
			}
		}
	}
	view.Transport = transport

	if in.IsDemo {
		view.IsDemo = true
	}

	if transport == "gRPC" {
		populateGrpcRunView(view, in, res)
	} else {
		populateHTTPRunView(view, in, res)
	}
	return view
}

// agentSafeResolvedURL returns the request URL for agent-facing output without
// interpolated secret values. Prefer the saved template; redact applied values
// only when no template is available.
func agentSafeResolvedURL(in AgentRunInput) string {
	if in.SavedReq != nil {
		if u := strings.TrimSpace(in.SavedReq.URL); u != "" {
			return u
		}
	}
	if in.RunReq == nil {
		return ""
	}
	return redactVariableValues(in.RunReq.URL, in.RunReq.Variables)
}

// agentSafeGrpcTarget returns a dial target for agent output without secret values.
func agentSafeGrpcTarget(safeURL string) string {
	if target := parseGrpcTarget(safeURL); target != "" {
		return target
	}
	return strings.TrimSpace(safeURL)
}

// redactVariableValues replaces applied variable values in s with {{name}} placeholders.
func redactVariableValues(s string, vars map[string]string) string {
	if s == "" || len(vars) == 0 {
		return s
	}
	type pair struct {
		name  string
		value string
	}
	pairs := make([]pair, 0, len(vars))
	for name, value := range vars {
		if value == "" {
			continue
		}
		pairs = append(pairs, pair{name: name, value: value})
	}
	sort.Slice(pairs, func(i, j int) bool {
		return len(pairs[i].value) > len(pairs[j].value)
	})
	for _, p := range pairs {
		s = strings.ReplaceAll(s, p.value, "{{"+p.name+"}}")
	}
	return s
}

// agentSafeErrorText redacts secret variable values from runner error strings.
func agentSafeErrorText(s string, in AgentRunInput) string {
	if s == "" {
		return s
	}
	var vars map[string]string
	runURL := ""
	if in.RunReq != nil {
		vars = in.RunReq.Variables
		runURL = strings.TrimSpace(in.RunReq.URL)
	}
	out := redactVariableValues(s, vars)
	safeURL := agentSafeResolvedURL(in)
	if runURL != "" && safeURL != "" && runURL != safeURL {
		out = strings.ReplaceAll(out, runURL, safeURL)
	}
	return out
}

func populateGrpcRunView(view *AgentRunResultView, in AgentRunInput, res *runner.RunRes) {
	view.GrpcStatus = res.GrpcStatus
	view.GrpcMessage = agentSafeErrorText(res.GrpcMessage, in)
	view.GrpcStatusName = codes.Code(res.GrpcStatus).String()
	if res.Status != 0 {
		view.Status = res.Status
	}

	if res.DecodeError != "" {
		view.OK = false
		view.Decoded = ""
		view.DecodeError = agentSafeErrorText(res.DecodeError, in)
		view.FailureKind = "decode"
		view.ErrorMessage = view.DecodeError
		return
	}

	if res.GrpcStatus != 0 {
		view.OK = false
		view.Decoded = ""
		view.FailureKind = grpcFailureKind(res.GrpcStatus)
		view.ErrorMessage = grpcErrorMessage(res.GrpcStatus, view.GrpcMessage)
		return
	}

	view.OK = true
	view.Decoded = res.Decoded
}

// HTTPRunErrorResult maps a runner.Run HTTP error into a structured RunRes for agent views.
func HTTPRunErrorResult(err error) *runner.RunRes {
	if err == nil {
		return nil
	}
	return &runner.RunRes{RunError: err.Error()}
}

func populateHTTPRunView(view *AgentRunResultView, in AgentRunInput, res *runner.RunRes) {
	if res.RunError != "" {
		view.OK = false
		view.Decoded = ""
		view.FailureKind = httpFailureKind(res.RunError)
		view.ErrorMessage = agentSafeErrorText(res.RunError, in)
		return
	}

	view.Status = res.Status

	if res.DecodeError != "" {
		view.OK = false
		view.Decoded = ""
		view.DecodeError = agentSafeErrorText(res.DecodeError, in)
		view.FailureKind = "decode"
		view.ErrorMessage = view.DecodeError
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

func httpFailureKind(runError string) string {
	lower := strings.ToLower(runError)
	switch {
	case strings.Contains(lower, "failed to execute request"),
		strings.Contains(lower, "http request failed"),
		strings.Contains(lower, "failed to read response body"),
		strings.Contains(lower, "connection refused"),
		strings.Contains(lower, "no such host"),
		strings.Contains(lower, "timeout"),
		strings.Contains(lower, "deadline exceeded"),
		strings.Contains(lower, "connection reset"):
		return "connection"
	default:
		return "request"
	}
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
