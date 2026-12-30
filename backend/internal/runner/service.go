package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/dotpath"
	"github.com/praveenmenon/Owlpost/backend/internal/interpolate"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

// Service provides HTTP request execution with Protobuf support
type Service struct {
	registry *registry.Service
	logger   zerolog.Logger
	client   *http.Client
}

// NewService creates a new runner service
func NewService(registry *registry.Service) *Service {
	return &Service{
		registry: registry,
		client:   &http.Client{},
	}
}

// Run executes an HTTP request according to the RunReq specification.
// When RequestId starts with "rpc::", runs a native gRPC unary call instead of HTTP
// so the server receives the gRPC protocol (same as grpcurl).
func (s *Service) Run(req *RunReq) (*RunRes, error) {
	s.logger.Info().
		Str("method", req.Method).
		Str("url", req.URL).
		Msg("Executing request")

	if strings.HasPrefix(req.RequestId, "rpc::") {
		return s.runGrpc(req)
	}

	// Build request context (includes protobuf encoding if applicable)
	encodeStart := time.Now()
	ctx, err := s.buildRequestContext(req)
	encodeDurationMs := time.Since(encodeStart).Milliseconds()
	if err != nil {
		return nil, fmt.Errorf("failed to build request context: %w", err)
	}

	// Execute HTTP request (measure network time only, excluding encode/decode)
	networkStart := time.Now()
	resp, err := s.executeRequest(ctx)
	networkDurationMs := time.Since(networkStart).Milliseconds()
	if err != nil {
		return nil, fmt.Errorf("failed to execute request: %w", err)
	}

	// Process response (includes protobuf decoding if applicable)
	decodeStart := time.Now()
	result, err := s.processResponse(resp, req.ResponseType, req.ErrorResponseType, req.HttpBodyMode)
	decodeDurationMs := time.Since(decodeStart).Milliseconds()
	if err != nil {
		return nil, fmt.Errorf("failed to process response: %w", err)
	}

	result.NetworkDurationMs = networkDurationMs
	result.EncodeDurationMs = encodeDurationMs
	result.DecodeDurationMs = decodeDurationMs
	result.RequestHeaderBytes, result.RequestBodyBytes = requestSizesFromContext(ctx)
	return result, nil
}

// requestSizesFromContext returns the byte size of the request headers and body as would be sent.
func requestSizesFromContext(ctx *RequestContext) (headerBytes, bodyBytes int64) {
	for k, v := range ctx.Headers {
		headerBytes += int64(len(k) + len(": \r\n") + len(v))
	}
	if ctx.Body == nil {
		return headerBytes, 0
	}
	switch b := ctx.Body.(type) {
	case []byte:
		bodyBytes = int64(len(b))
	case string:
		bodyBytes = int64(len(b))
	default:
		jsonBytes, err := json.Marshal(ctx.Body)
		if err != nil {
			return headerBytes, 0
		}
		bodyBytes = int64(len(jsonBytes))
	}
	return headerBytes, bodyBytes
}

// buildRequestContext builds the request context from RunReq
func (s *Service) buildRequestContext(req *RunReq) (*RequestContext, error) {
	// Merge variables (collection -> environment -> request)
	mergedVars := req.Variables
	if mergedVars == nil {
		mergedVars = make(map[string]string)
	}

	// Interpolate URL and headers
	interpolatedURL := interpolate.String(req.URL, mergedVars)
	interpolatedHeaders := interpolate.Deep(req.Headers, mergedVars).(map[string]string)

	var body interface{}
	mode := strings.ToLower(strings.TrimSpace(req.HttpBodyMode))
	if mode == "" {
		mode = "protobuf"
	}

	if mode == "json" {
		rawJSON := interpolate.String(req.RawJSONBody, mergedVars)
		if strings.TrimSpace(rawJSON) != "" {
			var parsed interface{}
			if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
				return nil, fmt.Errorf("invalid raw JSON body: %w", err)
			}
			body = rawJSON
		}
	} else {
		// Build body from dot-path fields for protobuf/non-json modes.
		if len(req.Body) > 0 {
			fields := make([]interface{}, len(req.Body))
			for i, field := range req.Body {
				fields[i] = map[string]interface{}{
					"path":  field.Path,
					"value": field.Value,
				}
			}
			bodyMap, err := dotpath.BuildFromFields(fields)
			if err != nil {
				return nil, fmt.Errorf("failed to build body from fields: %w", err)
			}
			body = bodyMap
		}

		if req.ProtoMessage != "" && body != nil {
			// Encode body as Protobuf if specified.
			if bodyMap, ok := body.(map[string]interface{}); ok {
				bodyJSON, _ := json.MarshalIndent(bodyMap, "", "  ")
				s.logger.Debug().
					Str("messageType", req.ProtoMessage).
					Str("body", string(bodyJSON)).
					Msg("Building protobuf body")
			}

			encodedBody, err := s.encodeProtobufBody(req.ProtoMessage, body, req.Body)
			if err != nil {
				return nil, fmt.Errorf("failed to encode protobuf body: %w", err)
			}
			body = encodedBody
		}
	}

	// Set default headers
	if interpolatedHeaders == nil {
		interpolatedHeaders = make(map[string]string)
	}

	// Set Content-Type based on body type
	if mode == "json" {
		if _, ok := interpolatedHeaders["Content-Type"]; !ok {
			if _, lower := interpolatedHeaders["content-type"]; !lower {
				interpolatedHeaders["Content-Type"] = "application/json"
			}
		}
	} else if req.ProtoMessage != "" {
		interpolatedHeaders["Content-Type"] = "application/x-protobuf"
	} else if body != nil {
		interpolatedHeaders["Content-Type"] = "application/json"
	}

	// Set Accept header for protobuf responses
	if mode == "json" {
		if _, ok := interpolatedHeaders["Accept"]; !ok {
			if _, lower := interpolatedHeaders["accept"]; !lower {
				interpolatedHeaders["Accept"] = "application/json, */*"
			}
		}
	} else if req.ResponseType != "" || req.ErrorResponseType != "" {
		if _, ok := interpolatedHeaders["Accept"]; !ok {
			if _, lower := interpolatedHeaders["accept"]; !lower {
				interpolatedHeaders["Accept"] = "application/x-protobuf, application/octet-stream"
			}
		}
	}

	// Set timeout
	timeout := req.TimeoutSeconds
	if timeout <= 0 {
		timeout = DefaultRequestTimeoutSec
	}

	return &RequestContext{
		Method:            req.Method,
		URL:               interpolatedURL,
		Headers:           interpolatedHeaders,
		Body:              body,
		TimeoutSeconds:    timeout,
		ProtoMessage:      req.ProtoMessage,
		ResponseType:      req.ResponseType,
		ErrorResponseType: req.ErrorResponseType,
		CheckRedirect:     req.CheckRedirect,
	}, nil
}

// encodeProtobufBody encodes a JSON body as Protobuf
func (s *Service) encodeProtobufBody(messageType string, body interface{}, originalFields []types.BodyField) ([]byte, error) {
	// Get message descriptor
	msgDesc, err := s.registry.GetMessageDescriptor(messageType)
	if err != nil {
		return nil, fmt.Errorf("message descriptor not found: %s", messageType)
	}
	return s.encodeProtobufFromDescriptor(msgDesc, body, originalFields)
}

func (s *Service) encodeProtobufFromDescriptor(msgDesc protoreflect.MessageDescriptor, body interface{}, originalFields []types.BodyField) ([]byte, error) {
	// Clean up the body to handle potential oneof conflicts using the descriptor and original field order
	cleanedBody := s.cleanBodyForProtobufWithDescriptor(msgDesc, body, originalFields)

	// Debug: Log the cleaned body structure before JSON marshaling
	if bodyMap, ok := cleanedBody.(map[string]interface{}); ok {
		// Check the last4 field specifically
		if details, ok := bodyMap["paymentMethod"].(map[string]interface{}); ok {
			if cc, ok := details["details"].(map[string]interface{}); ok {
				if ccDetails, ok := cc["cc"].(map[string]interface{}); ok {
					if last4, exists := ccDetails["last4"]; exists {
						s.logger.Debug().
							Str("field", "last4").
							Interface("value", last4).
							Str("type", fmt.Sprintf("%T", last4)).
							Msg("last4 field before JSON marshaling")
					}
				}
			}
		}
	}

	// Create dynamic message
	dynamicMsg := dynamicpb.NewMessage(msgDesc)

	// Transform well-known types (e.g., google.protobuf.Timestamp) from UI-friendly
	// representations into protojson-compatible encodings before JSON marshaling
	if m, ok := cleanedBody.(map[string]interface{}); ok {
		s.transformWellKnownTypesForJSON(msgDesc, m)
		// Additionally coerce value types to expected protobuf kinds (e.g., numbers -> strings)
		s.coerceJSONTypesToProtoKinds(msgDesc, m)
	}

	// Convert cleaned body to JSON bytes
	jsonBytes, err := json.Marshal(cleanedBody)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal body to JSON: %w", err)
	}

	// Debug: Log the JSON string to see what was actually marshaled
	s.logger.Debug().
		Str("jsonString", string(jsonBytes)).
		Msg("JSON string after marshaling")

	// Unmarshal JSON into dynamic message with more permissive options
	unmarshalOpts := protojson.UnmarshalOptions{
		DiscardUnknown: true, // Allow unknown fields
		AllowPartial:   true, // Allow partial messages
	}
	if err := unmarshalOpts.Unmarshal(jsonBytes, dynamicMsg); err != nil {
		// If unmarshaling fails, provide a helpful error message
		// Common causes: type mismatches (e.g., object where string expected), oneof conflicts, invalid enum values
		return nil, fmt.Errorf("failed to encode protobuf: %w. Common causes: invalid field types (e.g., object/array where string/number expected), conflicting oneof values, or invalid enum values. Check that all field types match the protobuf schema", err)
	}

	// Marshal to protobuf bytes
	protoBytes, err := proto.Marshal(dynamicMsg)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal protobuf: %w", err)
	}

	return protoBytes, nil
}

// cleanBodyForProtobufWithDescriptor cleans up the body to handle potential oneof conflicts
// by pruning multiple members of the same oneof, keeping the last-set one based on the
// order of original dot-path fields.
func (s *Service) cleanBodyForProtobufWithDescriptor(md protoreflect.MessageDescriptor, body interface{}, originalFields []types.BodyField) interface{} {
	if bodyMap, ok := body.(map[string]interface{}); ok {
		cleaned := make(map[string]interface{})

		// Process fields in a deterministic order to handle conflicts
		keys := make([]string, 0, len(bodyMap))
		for k := range bodyMap {
			keys = append(keys, k)
		}
		// Sort keys for deterministic processing
		sort.Strings(keys)

		// First copy as-is
		for _, key := range keys {
			cleaned[key] = bodyMap[key]
		}

		// Prune oneof conflicts at this level
		pruneOneofConflicts(md, cleaned, "", originalFields)

		// Recurse into nested message fields
		for i := 0; i < md.Fields().Len(); i++ {
			fd := md.Fields().Get(i)
			jsonName := fd.JSONName()
			val, exists := cleaned[jsonName]
			if !exists {
				continue
			}
			if fd.Kind() == protoreflect.MessageKind {
				if isFreeFormJSONWKT(fd.Message()) && !fd.IsMap() {
					continue
				}
				if fd.IsMap() {
					mapValueFd := fd.MapValue()
					if mapValueFd.Kind() == protoreflect.MessageKind && isFreeFormJSONWKT(mapValueFd.Message()) {
						continue
					}
				}
				childMd := fd.Message()
				// Map value
				if childMap, ok := val.(map[string]interface{}); ok {
					cleaned[jsonName] = s.cleanBodyForProtobufWithDescriptor(childMd, childMap, originalFields)
				} else if arr, ok := val.([]interface{}); ok {
					// Recurse for each element if it's a map
					for idx, item := range arr {
						if itemMap, ok := item.(map[string]interface{}); ok {
							arr[idx] = s.cleanBodyForProtobufWithDescriptor(childMd, itemMap, originalFields)
						}
					}
					cleaned[jsonName] = arr
				}
			}
		}

		return cleaned
	}

	return body
}

// transformWellKnownTypesForJSON walks the body using the descriptor and converts well-known
// types into the JSON shapes expected by protojson. Currently handles google.protobuf.Timestamp
// by turning {seconds, nanos} objects into RFC3339 strings. Operates in-place on m.
func (s *Service) transformWellKnownTypesForJSON(md protoreflect.MessageDescriptor, m map[string]interface{}) {
	for i := 0; i < md.Fields().Len(); i++ {
		fd := md.Fields().Get(i)
		jsonName := fd.JSONName()
		protoName := string(fd.Name()) // Original proto field name (snake_case)
		val, exists := m[jsonName]
		// Fallback: try proto field name if JSON name not found (handles snake_case keys from dot paths)
		if !exists {
			val, exists = m[protoName]
			if exists {
				// Update map to use JSON name for consistency
				delete(m, protoName)
				m[jsonName] = val
			}
		}
		if !exists {
			continue
		}

		if fd.Kind() == protoreflect.MessageKind {
			childMd := fd.Message()
			fullName := string(childMd.FullName())

			if isFreeFormJSONWKT(childMd) && !fd.IsMap() {
				continue
			}

			// Handle google.protobuf.Timestamp
			if fullName == "google.protobuf.Timestamp" {
				switch vv := val.(type) {
				case map[string]interface{}:
					m[jsonName] = timestampObjectToRFC3339(vv)
				case []interface{}:
					for idx, item := range vv {
						if itemMap, ok := item.(map[string]interface{}); ok {
							vv[idx] = timestampObjectToRFC3339(itemMap)
						}
					}
					m[jsonName] = vv
				default:
					// Already a string or other type; leave as-is
				}
				continue
			}

			// Check if this is a map field
			if fd.IsMap() {
				// For map fields, iterate over map values and transform each value
				mapValueFd := fd.MapValue()
				if mapValueFd.Kind() == protoreflect.MessageKind {
					mapValueMd := mapValueFd.Message()
					if isFreeFormJSONWKT(mapValueMd) {
						continue
					}
					switch typed := val.(type) {
					case map[string]interface{}:
						if string(mapValueMd.FullName()) == "google.protobuf.Timestamp" {
							for mapKey, mapVal := range typed {
								if mapValMap, ok := mapVal.(map[string]interface{}); ok {
									typed[mapKey] = timestampObjectToRFC3339(mapValMap)
								}
							}
							m[jsonName] = typed
							continue
						}
						// Iterate over map entries and transform each value
						for mapKey, mapVal := range typed {
							if mapValMap, ok := mapVal.(map[string]interface{}); ok {
								s.transformWellKnownTypesForJSON(mapValueMd, mapValMap)
								typed[mapKey] = mapValMap
							}
						}
						m[jsonName] = typed
					}
				}
			} else {
				// Regular message field - recurse normally
				switch typed := val.(type) {
				case map[string]interface{}:
					s.transformWellKnownTypesForJSON(childMd, typed)
				case []interface{}:
					for idx, item := range typed {
						if itemMap, ok := item.(map[string]interface{}); ok {
							s.transformWellKnownTypesForJSON(childMd, itemMap)
							typed[idx] = itemMap
						}
					}
					m[jsonName] = typed
				}
			}
		}
	}
}

// coerceJSONTypesToProtoKinds walks the JSON-like map and coerces values to match the
// protobuf field kinds where safe/obvious. Currently:
// - For string fields, convert numeric and boolean inputs to their string representation.
func (s *Service) coerceJSONTypesToProtoKinds(md protoreflect.MessageDescriptor, m map[string]interface{}) {
	for i := 0; i < md.Fields().Len(); i++ {
		fd := md.Fields().Get(i)
		jsonName := fd.JSONName()
		protoName := string(fd.Name()) // Original proto field name (snake_case)
		val, exists := m[jsonName]
		// Fallback: try proto field name if JSON name not found (handles snake_case keys from dot paths)
		if !exists {
			val, exists = m[protoName]
			if exists {
				// Update map to use JSON name for consistency
				delete(m, protoName)
				m[jsonName] = val
			}
		}
		if !exists {
			continue
		}

		switch fd.Kind() {
		case protoreflect.StringKind:
			switch v := val.(type) {
			case []interface{}:
				// Repeated string: coerce each element
				for idx, item := range v {
					switch iv := item.(type) {
					case int, int32, int64, uint, uint32, uint64, float32, float64, bool:
						// Coerce primitive to string - this is safe and expected for string fields
						v[idx] = formatPrimitiveAsString(iv)
					case string:
						// Already a string, no coercion needed
					default:
						// Unsupported type - will fail during unmarshal, but we let it through
						// to get a more specific error from protojson
					}
				}
				m[jsonName] = v
			case int, int32, int64, uint, uint32, uint64, float32, float64, bool:
				// Coerce primitive to string - this is safe and expected for string fields
				m[jsonName] = formatPrimitiveAsString(v)
			case string:
				// Already a string, no coercion needed
			default:
				// Unsupported type (e.g., map, slice, etc.) - will fail during unmarshal
				// We don't coerce these as they're likely user errors
			}
		case protoreflect.MessageKind:
			childMd := fd.Message()
			if !fd.IsMap() && isFreeFormJSONWKT(childMd) {
				continue
			}
			// Check if this is a map field
			if fd.IsMap() {
				// For map fields, iterate over map values and coerce each value
				mapValueFd := fd.MapValue()
				if mapValueFd.Kind() == protoreflect.MessageKind {
					if isFreeFormJSONWKT(mapValueFd.Message()) {
						continue
					}
					mapValueMd := mapValueFd.Message()
					switch typed := val.(type) {
					case map[string]interface{}:
						// Iterate over map entries and coerce each value
						for mapKey, mapVal := range typed {
							if mapValMap, ok := mapVal.(map[string]interface{}); ok {
								s.coerceJSONTypesToProtoKinds(mapValueMd, mapValMap)
								typed[mapKey] = mapValMap
							}
						}
						m[jsonName] = typed
					}
				} else if mapValueFd.Kind() == protoreflect.StringKind {
					// Map with string values - coerce each value to string
					switch typed := val.(type) {
					case map[string]interface{}:
						for mapKey, mapVal := range typed {
							switch v := mapVal.(type) {
							case int, int32, int64, uint, uint32, uint64, float32, float64, bool:
								// Coerce primitive to string for map<string, string> values
								typed[mapKey] = formatPrimitiveAsString(v)
							case string:
								// Already a string, no coercion needed
							default:
								// Unsupported type - will fail during unmarshal with specific error
							}
						}
						m[jsonName] = typed
					}
				}
			} else {
				// Regular message field - recurse normally
				switch typed := val.(type) {
				case map[string]interface{}:
					s.coerceJSONTypesToProtoKinds(childMd, typed)
				case []interface{}:
					for idx, item := range typed {
						if itemMap, ok := item.(map[string]interface{}); ok {
							s.coerceJSONTypesToProtoKinds(childMd, itemMap)
							typed[idx] = itemMap
						}
					}
					m[jsonName] = typed
				}
			}
		}
	}
}

func isFreeFormJSONWKT(md protoreflect.MessageDescriptor) bool {
	if md == nil {
		return false
	}
	switch string(md.FullName()) {
	case "google.protobuf.Struct", "google.protobuf.Value", "google.protobuf.ListValue", "google.protobuf.Any":
		return true
	default:
		return false
	}
}

func timestampObjectToRFC3339(vv map[string]interface{}) string {
	seconds := extractInt64(vv["seconds"]) // default 0 if missing
	nanos := extractInt64(vv["nanos"])     // default 0 if missing
	if nanos < 0 {
		nanos = 0
	}
	if nanos > 999999999 {
		nanos = 999999999
	}
	return time.Unix(seconds, nanos).UTC().Format(time.RFC3339Nano)
}

// extractInt64 converts various numeric JSON representations into int64.
func extractInt64(v interface{}) int64 {
	switch t := v.(type) {
	case int:
		return int64(t)
	case int32:
		return int64(t)
	case int64:
		return t
	case float32:
		return int64(t)
	case float64:
		return int64(t)
	case string:
		if t == "" {
			return 0
		}
		var n int64
		_, err := fmt.Sscan(t, &n)
		if err == nil {
			return n
		}
		return 0
	default:
		return 0
	}
}

// formatPrimitiveAsString ensures numbers render without scientific notation and booleans as literals.
func formatPrimitiveAsString(v interface{}) string {
	switch t := v.(type) {
	case int:
		return fmt.Sprintf("%d", t)
	case int32:
		return fmt.Sprintf("%d", t)
	case int64:
		return fmt.Sprintf("%d", t)
	case uint:
		return fmt.Sprintf("%d", t)
	case uint32:
		return fmt.Sprintf("%d", t)
	case uint64:
		return fmt.Sprintf("%d", t)
	case float32:
		// Use 'f' with -1 precision to avoid scientific notation where possible
		return strconv.FormatFloat(float64(t), 'f', -1, 32)
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		if t {
			return "true"
		}
		return "false"
	default:
		return fmt.Sprint(v)
	}
}

// pruneOneofConflicts removes conflicting oneof members from the given map, keeping the last-set one
// based on the order in originalFields.
func pruneOneofConflicts(md protoreflect.MessageDescriptor, m map[string]interface{}, basePath string, originalFields []types.BodyField) {
	type oneofFieldPresence struct {
		jsonName      string
		protoName     string
		mapKeys       []string
		fieldIdx      int
		keepMapKey    string
		keepMapKeyIdx int
	}

	// Build a quick path order index for lookup
	orderedPaths := make([]string, len(originalFields))
	for i, bf := range originalFields {
		orderedPaths[i] = bf.Path
	}

	// For each oneof, find present members and keep the last one
	for i := 0; i < md.Oneofs().Len(); i++ {
		od := md.Oneofs().Get(i)
		present := make([]oneofFieldPresence, 0)
		for j := 0; j < od.Fields().Len(); j++ {
			fd := od.Fields().Get(j)
			jsonName := fd.JSONName()
			protoName := string(fd.Name())
			keys := make([]string, 0, 2)
			if _, exists := m[jsonName]; exists {
				keys = append(keys, jsonName)
			}
			if protoName != jsonName {
				if _, exists := m[protoName]; exists {
					keys = append(keys, protoName)
				}
			}
			if len(keys) == 0 {
				continue
			}

			fieldIdx := lastIndexWithPrefix(orderedPaths, joinPath(basePath, jsonName))
			if protoName != jsonName {
				if _, exists := m[protoName]; exists {
					protoFieldIdx := lastIndexWithPrefix(orderedPaths, joinPath(basePath, protoName))
					if protoFieldIdx > fieldIdx {
						fieldIdx = protoFieldIdx
					}
				}
			}

			keepMapKey := keys[0]
			keepMapKeyIdx := lastIndexWithPrefix(orderedPaths, joinPath(basePath, keepMapKey))
			for _, key := range keys[1:] {
				idx := lastIndexWithPrefix(orderedPaths, joinPath(basePath, key))
				if idx > keepMapKeyIdx {
					keepMapKey = key
					keepMapKeyIdx = idx
				}
			}

			present = append(present, oneofFieldPresence{
				jsonName:      jsonName,
				protoName:     protoName,
				mapKeys:       keys,
				fieldIdx:      fieldIdx,
				keepMapKey:    keepMapKey,
				keepMapKeyIdx: keepMapKeyIdx,
			})
		}
		if len(present) == 0 {
			continue
		}

		// Determine which to keep based on latest occurrence in originalPaths
		keep := present[0]
		for _, member := range present[1:] {
			if member.fieldIdx > keep.fieldIdx || (member.fieldIdx == keep.fieldIdx && member.keepMapKeyIdx > keep.keepMapKeyIdx) {
				keep = member
			}
		}

		for _, member := range present {
			for _, key := range member.mapKeys {
				if member.jsonName != keep.jsonName || key != keep.keepMapKey {
					delete(m, key)
				}
			}
		}
	}
}

func joinPath(base, key string) string {
	if base == "" {
		return key
	}
	return base + "." + key
}

func lastIndexWithPrefix(paths []string, prefix string) int {
	last := -1
	for i, p := range paths {
		if strings.HasPrefix(p, prefix) {
			last = i
		}
	}
	return last
}

// isLoopbackHost returns true if the given host resolves to a local loopback
// address (e.g., "localhost", "127.0.0.1", "::1").
func isLoopbackHost(host string) bool {
	// In case a host:port string is passed, strip the port
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	if host == "localhost" {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback()
	}
	return false
}

// executeRequest executes the HTTP request
func (s *Service) executeRequest(ctx *RequestContext) (*ResponseContext, error) {
	// Create HTTP request
	var bodyReader io.Reader
	if ctx.Body != nil {
		switch body := ctx.Body.(type) {
		case []byte:
			bodyReader = bytes.NewReader(body)
		case string:
			bodyReader = strings.NewReader(body)
		default:
			jsonBytes, err := json.Marshal(body)
			if err != nil {
				return nil, fmt.Errorf("failed to marshal body: %w", err)
			}
			bodyReader = bytes.NewReader(jsonBytes)
		}
	}

	httpReq, err := http.NewRequest(ctx.Method, ctx.URL, bodyReader)
	if err != nil {
		return nil, fmt.Errorf("failed to create HTTP request: %w", err)
	}

	// Set headers
	for key, value := range ctx.Headers {
		httpReq.Header.Set(key, value)
	}

	// Set timeout
	timeoutCtx, cancel := context.WithTimeout(context.Background(), time.Duration(ctx.TimeoutSeconds)*time.Second)
	defer cancel()
	httpReq = httpReq.WithContext(timeoutCtx)

	// Execute request
	// Bypass system HTTP proxy for localhost/loopback or when explicitly disabled.
	// This avoids failures when HTTP(S)_PROXY points to a non-running local proxy.
	bypassProxy := isLoopbackHost(httpReq.URL.Hostname()) || os.Getenv("DH_DISABLE_PROXY") == "1"
	client := s.client
	if bypassProxy {
		if defaultTransport, ok := http.DefaultTransport.(*http.Transport); ok {
			transport := defaultTransport.Clone()
			transport.Proxy = nil
			client = &http.Client{Transport: transport}
		}
	}
	if ctx.CheckRedirect != nil {
		cloned := *client
		cloned.CheckRedirect = ctx.CheckRedirect
		client = &cloned
	}

	s.logger.Debug().
		Str("host", httpReq.URL.Hostname()).
		Bool("bypassProxy", bypassProxy).
		Msg("Sending HTTP request")

	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("HTTP request failed: %w", err)
	}
	defer resp.Body.Close()

	// Read response body
	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("failed to read response body: %w", err)
	}

	// Build response context
	responseCtx := &ResponseContext{
		Status:      resp.StatusCode,
		Headers:     make(map[string]string),
		Body:        bodyBytes,
		ContentType: resp.Header.Get("Content-Type"),
	}

	// Copy headers
	for key, values := range resp.Header {
		if len(values) > 0 {
			responseCtx.Headers[key] = values[0]
		}
	}

	return responseCtx, nil
}

// processResponse processes the HTTP response
func (s *Service) processResponse(resp *ResponseContext, responseType string, errorResponseType string, httpBodyMode string) (*RunRes, error) {
	result := &RunRes{
		Status:  resp.Status,
		Headers: resp.Headers,
	}

	// Pick which message type to use for decoding: success 2xx -> responseType, else errorResponseType if provided
	selectedType := responseType
	if resp.Status < 200 || resp.Status >= 300 {
		if errorResponseType != "" {
			selectedType = errorResponseType
		}
	}

	// Always set the raw response body for reference
	result.Raw = string(resp.Body)

	if strings.EqualFold(strings.TrimSpace(httpBodyMode), "json") {
		if strings.Contains(strings.ToLower(resp.ContentType), "application/json") || strings.Contains(strings.ToLower(resp.ContentType), "+json") {
			var parsed interface{}
			if err := json.Unmarshal(resp.Body, &parsed); err != nil {
				result.DecodeError = err.Error()
				return result, nil
			}
			pretty, err := json.MarshalIndent(parsed, "", "  ")
			if err != nil {
				result.DecodeError = err.Error()
				return result, nil
			}
			result.Decoded = string(pretty)
		}
		return result, nil
	}

	// Try to decode protobuf response if specified
	if selectedType != "" && s.isProtobufResponse(resp.ContentType) {
		decoded, err := s.decodeProtobufResponse(selectedType, resp.Body)
		if err != nil {
			s.logger.Warn().Err(err).Msg("Failed to decode protobuf response, using raw")
			result.DecodeError = err.Error()
		} else {
			result.Decoded = decoded
			// Heuristic: decoded to an empty structure though body had content → likely wrong type
			trimmed := strings.TrimSpace(decoded)
			if len(resp.Body) > 0 && (trimmed == "{}" || trimmed == "[]") {
				result.DecodeError = "Decoded to an empty structure; the selected message type may be incorrect."
			}
		}
	}

	return result, nil
}

// isProtobufResponse checks if the response is a protobuf message
func (s *Service) isProtobufResponse(contentType string) bool {
	return strings.Contains(contentType, "application/x-protobuf") ||
		strings.Contains(contentType, "application/octet-stream")
}

// decodeProtobufResponse decodes a protobuf response to JSON
func (s *Service) decodeProtobufResponse(messageType string, bodyBytes []byte) (string, error) {
	// Get message descriptor
	msgDesc, err := s.registry.GetMessageDescriptor(messageType)
	if err != nil {
		return "", fmt.Errorf("message descriptor not found: %s", messageType)
	}

	// Create dynamic message
	dynamicMsg := dynamicpb.NewMessage(msgDesc)

	// Unmarshal protobuf bytes
	if err := proto.Unmarshal(bodyBytes, dynamicMsg); err != nil {
		return "", fmt.Errorf("failed to unmarshal protobuf: %w", err)
	}

	// Marshal to JSON
	marshalOpts := protojson.MarshalOptions{
		Multiline: true,
		Indent:    "  ",
	}
	jsonBytes, err := marshalOpts.Marshal(dynamicMsg)
	if err != nil {
		return "", fmt.Errorf("failed to marshal to JSON: %w", err)
	}

	return string(jsonBytes), nil
}

// SetLogger sets the logger for the service
func (s *Service) SetLogger(logger zerolog.Logger) {
	s.logger = logger
}

// EncodeBody encodes dot-path body fields into protobuf bytes for the given message type.
// It reuses the same cleaning, WKT transformation and coercion logic as normal request execution.
func (s *Service) EncodeBody(messageType string, fields []types.BodyField) ([]byte, error) {
	bodyMap, err := encodeBodyMap(fields)
	if err != nil {
		return nil, err
	}
	return s.encodeProtobufBody(messageType, bodyMap, fields)
}

// EncodeBodyDescriptor encodes fields using a message descriptor, including nested types
// that GetMessageDescriptor cannot look up by name.
func (s *Service) EncodeBodyDescriptor(msgDesc protoreflect.MessageDescriptor, fields []types.BodyField) ([]byte, error) {
	if msgDesc == nil {
		return nil, fmt.Errorf("message descriptor is nil")
	}
	bodyMap, err := encodeBodyMap(fields)
	if err != nil {
		return nil, err
	}
	return s.encodeProtobufFromDescriptor(msgDesc, bodyMap, fields)
}

func encodeBodyMap(fields []types.BodyField) (map[string]interface{}, error) {
	items := make([]interface{}, len(fields))
	for i, f := range fields {
		items[i] = map[string]interface{}{"path": f.Path, "value": f.Value}
	}
	bodyMap, err := dotpath.BuildFromFields(items)
	if err != nil {
		return nil, fmt.Errorf("failed to build body from fields: %w", err)
	}
	return bodyMap, nil
}

// DecodeBody decodes protobuf bytes for the given message type into indented JSON string.
func (s *Service) DecodeBody(messageType string, body []byte) (string, error) {
	return s.decodeProtobufResponse(messageType, body)
}
