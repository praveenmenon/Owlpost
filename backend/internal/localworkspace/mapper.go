package localworkspace

import (
	"fmt"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/interpolate"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// SavedRequestToRunReq maps a saved collection request to runner.RunReq after variable interpolation.
func SavedRequestToRunReq(col *Collection, req *SavedRequest, vars map[string]string, reg *registry.Service) (*runner.RunReq, error) {
	if req == nil {
		return nil, fmt.Errorf("request is required")
	}

	url := interpolate.String(req.URL, vars)
	headers := make(map[string]string)
	for _, h := range req.Headers {
		key := strings.TrimSpace(h.Key)
		if key == "" {
			continue
		}
		headers[key] = interpolate.String(h.Value, vars)
	}

	body := make([]types.BodyField, 0, len(req.Body))
	for _, f := range req.Body {
		val := f.Value
		switch v := val.(type) {
		case string:
			val = interpolate.String(v, vars)
		default:
			val = interpolate.Deep(val, vars)
		}
		body = append(body, types.BodyField{Path: f.Path, Value: val})
	}

	mode := strings.ToLower(strings.TrimSpace(req.HTTPBodyMode))
	if mode == "" {
		mode = "protobuf"
	}
	rawJSON := interpolate.String(req.RawJSONBody, vars)

	runReq := &runner.RunReq{
		Method:            strings.ToUpper(strings.TrimSpace(req.Method)),
		URL:               url,
		HttpBodyMode:      mode,
		RawJSONBody:       rawJSON,
		ProtoMessage:      req.ProtoMessage,
		ResponseType:      req.ResponseType,
		ErrorResponseType: req.ErrorResponseType,
		Headers:           headers,
		Body:              body,
		TimeoutSeconds:    req.TimeoutSeconds,
		Variables:         vars,
		CollectionId:      col.ID,
	}

	grpcMethod := strings.TrimSpace(req.GrpcFullMethod)
	if grpcMethod != "" {
		runReq.RequestId = "rpc::" + strings.TrimPrefix(grpcMethod, "/")
		runReq.MethodType = strings.ToUpper(strings.TrimSpace(req.MethodType))
		if runReq.MethodType == "" && reg != nil {
			runReq.MethodType = lookupMethodType(reg, runReq.RequestId)
		}
		if runReq.MethodType == "" {
			runReq.MethodType = "UNARY"
		}
	} else {
		runReq.RequestId = req.ID
	}

	if runReq.Method == "" {
		runReq.Method = "GET"
	}
	return runReq, nil
}

func lookupMethodType(reg *registry.Service, requestID string) string {
	full := strings.TrimPrefix(requestID, "rpc::")
	methods, err := reg.ListRPCMethods()
	if err != nil {
		return ""
	}
	for _, m := range methods {
		if m.FullMethod == full || "/"+m.FullMethod == full {
			return m.MethodType
		}
	}
	return ""
}
