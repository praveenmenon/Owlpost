package demo

import (
	"encoding/base64"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/localapi"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

var demoPathRe = regexp.MustCompile(`(?i)/api/demo/`)

const demoGrpcHost = "demo.local"

func isDemoGrpcHost(host string) bool {
	return strings.EqualFold(strings.TrimSpace(host), demoGrpcHost)
}

// IsDemoURL reports whether the URL targets an in-process demo mock endpoint.
func IsDemoURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	if u, err := url.Parse(trimmed); err == nil && u != nil {
		if demoPathRe.MatchString(u.Path) {
			return true
		}
		if isDemoGrpcHost(u.Hostname()) {
			return true
		}
	}
	return demoPathRe.MatchString(trimmed)
}

func grpcFullMethodFromDemoURL(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil || !isDemoGrpcHost(u.Hostname()) {
		return ""
	}
	return strings.Trim(strings.TrimPrefix(u.Path, "/"), "/")
}

// GenerateMockResponse returns a static protobuf mock for demo URLs (no network I/O).
func GenerateMockResponse(reqRunner *runner.Service, req *runner.RunReq) (*runner.RunRes, error) {
	requestProtoB64 := ""
	if strings.TrimSpace(req.ProtoMessage) != "" && len(req.Body) > 0 {
		encodedReq, err := reqRunner.EncodeBody(req.ProtoMessage, req.Body)
		if err != nil {
			if req.ErrorResponseType != "" {
				errorFields := localapi.GenerateErrorResponseFields(req.ErrorResponseType, err.Error())
				errorBytes, encodeErr := reqRunner.EncodeBody(req.ErrorResponseType, errorFields)
				if encodeErr == nil {
					errorB64 := base64.StdEncoding.EncodeToString(errorBytes)
					decoded, _ := reqRunner.DecodeBody(req.ErrorResponseType, errorBytes)
					return &runner.RunRes{
						Status: 400,
						Headers: map[string]string{
							"Content-Type":     "application/x-protobuf",
							"X-Error-Response": "true",
						},
						Decoded: decoded,
						Raw:     "base64:" + errorB64,
					}, nil
				}
			}
			return nil, err
		}
		requestProtoB64 = base64.StdEncoding.EncodeToString(encodedReq)
	}

	if expected := expectedRequestType(req.URL, req.Method); expected != "" && req.ProtoMessage != "" && req.ProtoMessage != expected {
		errFields := []types.BodyField{
			{Path: "message", Value: fmt.Sprintf("This endpoint expects %s but received %s", expected, req.ProtoMessage)},
			{Path: "code", Value: "INVALID_REQUEST_TYPE"},
			{Path: "details", Value: []any{
				fmt.Sprintf("Expected: %s", expected),
				fmt.Sprintf("Got: %s", req.ProtoMessage),
				"Change the Request Message Type in the Protobuf Configuration tab",
			}},
			{Path: "metadata.demo", Value: "true"},
		}
		errorType := "demo.v1.ErrorResponse"
		encodedErr, encErr := reqRunner.EncodeBody(errorType, errFields)
		if encErr == nil {
			errB64 := base64.StdEncoding.EncodeToString(encodedErr)
			decoded, _ := reqRunner.DecodeBody(errorType, encodedErr)
			return &runner.RunRes{
				Status: 400,
				Headers: map[string]string{
					"Content-Type":     "application/x-protobuf",
					"X-Demo-Response":  "true",
					"X-Error-Response": "true",
				},
				Decoded: decoded,
				Raw:     "base64:" + errB64,
			}, nil
		}
	}

	status := 200
	respType := strings.TrimSpace(req.ResponseType)
	if respType == "" {
		respType = defaultDemoResponseType(req.URL)
	}

	fields := generateMockFieldsForType(respType, req, requestProtoB64)

	encodedResp, err := reqRunner.EncodeBody(respType, fields)
	if err != nil {
		return nil, err
	}
	respB64 := base64.StdEncoding.EncodeToString(encodedResp)

	decoded, decErr := reqRunner.DecodeBody(respType, encodedResp)
	decodeError := ""
	if decErr != nil {
		decodeError = decErr.Error()
	}

	return &runner.RunRes{
		Status: status,
		Headers: map[string]string{
			"Content-Type":    "application/x-protobuf",
			"X-Demo-Response": "true",
			"X-Demo-Type":     respType,
		},
		Decoded:     decoded,
		Raw:         "base64:" + respB64,
		DecodeError: decodeError,
	}, nil
}

func defaultDemoResponseType(rawURL string) string {
	if fm := grpcFullMethodFromDemoURL(rawURL); fm != "" {
		if strings.HasSuffix(fm, "/GetUser") {
			return "demo.v1.GetUserResponse"
		}
		if strings.HasSuffix(fm, "/CreateUser") {
			return "demo.v1.CreateUserResponse"
		}
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil {
		return "demo.v1.CreateUserResponse"
	}
	p := u.Path
	if strings.Contains(p, "/api/demo/users/list") {
		return "demo.v1.ListUsersResponse"
	}
	if strings.Contains(p, "/api/demo/users/") {
		return "demo.v1.GetUserResponse"
	}
	return "demo.v1.CreateUserResponse"
}

func extractBodyValue(body []types.BodyField, path string) (interface{}, bool) {
	for _, f := range body {
		if f.Path == path {
			return f.Value, true
		}
	}
	return nil, false
}

func bodyStringOr(body []types.BodyField, path, fallback string) string {
	if v, ok := extractBodyValue(body, path); ok {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
	}
	return fallback
}

func bodyNumericOr(body []types.BodyField, path string, fallback interface{}) interface{} {
	if v, ok := extractBodyValue(body, path); ok {
		switch v.(type) {
		case float64, int, int64, int32, uint32, uint64:
			return v
		case string:
		}
	}
	return fallback
}

func bodyBoolOr(body []types.BodyField, path string, fallback bool) bool {
	if v, ok := extractBodyValue(body, path); ok {
		if b, ok := v.(bool); ok {
			return b
		}
	}
	return fallback
}

func bodySliceOr(body []types.BodyField, path string, fallback []any) []any {
	if v, ok := extractBodyValue(body, path); ok {
		if s, ok := v.([]any); ok && len(s) > 0 {
			return s
		}
	}
	return fallback
}

func bodyHas(body []types.BodyField, path string) bool {
	_, ok := extractBodyValue(body, path)
	return ok
}

func bodyIntOr(body []types.BodyField, path string, fallback int) int {
	if v, ok := extractBodyValue(body, path); ok {
		switch n := v.(type) {
		case float64:
			return int(math.Round(n))
		case int:
			return n
		case int64:
			return int(n)
		case int32:
			return int(n)
		}
	}
	return fallback
}

func expectedRequestType(rawURL, method string) string {
	if fm := grpcFullMethodFromDemoURL(rawURL); fm != "" {
		switch {
		case strings.HasSuffix(fm, "/CreateUser"):
			return "demo.v1.CreateUserRequest"
		case strings.HasSuffix(fm, "/GetUser"):
			return "demo.v1.GetUserRequest"
		case strings.HasSuffix(fm, "/StreamUsers"):
			return "demo.v1.ListUsersRequest"
		case strings.HasSuffix(fm, "/BatchCreateUsers"):
			return "demo.v1.CreateUserRequest"
		case strings.HasSuffix(fm, "/WatchUser"):
			return "demo.v1.WatchUserRequest"
		}
	}
	u, _ := url.Parse(strings.TrimSpace(rawURL))
	if u == nil {
		return ""
	}
	p := u.Path
	switch {
	case strings.Contains(p, "/api/demo/users/list"):
		return "demo.v1.ListUsersRequest"
	case strings.Contains(p, "/api/demo/users/") && strings.EqualFold(method, "PUT"):
		return "demo.v1.UpdateUserRequest"
	case strings.Contains(p, "/api/demo/users") && strings.EqualFold(method, "POST"):
		return "demo.v1.CreateUserRequest"
	default:
		return ""
	}
}

func generateMockFieldsForType(responseType string, req *runner.RunReq, requestProtoB64 string) []types.BodyField {
	nowSec := time.Now().Unix()

	switch strings.TrimSpace(responseType) {
	case "demo.v1.CreateUserResponse":
		b := req.Body
		userID := bodyStringOr(b, "user.id", "user-123")
		fields := []types.BodyField{
			{Path: "user_id", Value: userID},
			{Path: "status", Value: "success"},
			{Path: "created_user.id", Value: userID},
			{Path: "created_user.first_name", Value: bodyStringOr(b, "user.first_name", "John")},
			{Path: "created_user.last_name", Value: bodyStringOr(b, "user.last_name", "Doe")},
			{Path: "created_user.email", Value: bodyStringOr(b, "user.email", "john@example.com")},
			{Path: "created_user.age", Value: bodyNumericOr(b, "user.age", 30)},
			{Path: "created_user.user_id", Value: bodyNumericOr(b, "user.user_id", int64(9007199254740991))},
			{Path: "created_user.score", Value: bodyNumericOr(b, "user.score", 1337)},
			{Path: "created_user.points", Value: bodyNumericOr(b, "user.points", int64(9007199254740990))},
			{Path: "created_user.signed_score", Value: bodyNumericOr(b, "user.signed_score", -42)},
			{Path: "created_user.signed_points", Value: bodyNumericOr(b, "user.signed_points", int64(-1234567))},
			{Path: "created_user.fixed_id", Value: bodyNumericOr(b, "user.fixed_id", 4294967295)},
			{Path: "created_user.fixed_ts", Value: bodyNumericOr(b, "user.fixed_ts", int64(9007199254740991))},
			{Path: "created_user.sfixed_value", Value: bodyNumericOr(b, "user.sfixed_value", 2147483647)},
			{Path: "created_user.sfixed_large", Value: bodyNumericOr(b, "user.sfixed_large", int64(9007199254740991))},
			{Path: "created_user.rating", Value: bodyNumericOr(b, "user.rating", 4.5)},
			{Path: "created_user.balance", Value: bodyNumericOr(b, "user.balance", 1234.5678)},
			{Path: "created_user.is_active", Value: bodyBoolOr(b, "user.is_active", true)},
			{Path: "created_user.is_verified", Value: bodyBoolOr(b, "user.is_verified", false)},
			{Path: "created_user.avatar", Value: bodyStringOr(b, "user.avatar", "aGVsbG8=")},
			{Path: "created_user.signature", Value: bodyStringOr(b, "user.signature", "b3dscG9zdA==")},
			{Path: "created_user.status", Value: bodyStringOr(b, "user.status", "USER_STATUS_ACTIVE")},
			{Path: "created_user.created_at.seconds", Value: nowSec - 60},
			{Path: "created_user.created_at.nanos", Value: 0},
			{Path: "created_user.updated_at.seconds", Value: nowSec},
			{Path: "created_user.updated_at.nanos", Value: 0},
			{Path: "created_user.session_duration", Value: bodyStringOr(b, "user.session_duration", "3600s")},
			{Path: "created_user.address.street", Value: bodyStringOr(b, "user.address.street", "123 Main St")},
			{Path: "created_user.address.city", Value: bodyStringOr(b, "user.address.city", "San Francisco")},
			{Path: "created_user.address.state", Value: bodyStringOr(b, "user.address.state", "CA")},
			{Path: "created_user.address.zip_code", Value: bodyStringOr(b, "user.address.zip_code", "94102")},
			{Path: "created_user.address.country", Value: bodyStringOr(b, "user.address.country", "USA")},
			{Path: "created_user.tags", Value: bodySliceOr(b, "user.tags", []any{"developer", "premium"})},
			{Path: "created_user.scores", Value: bodySliceOr(b, "user.scores", []any{95, 87, 92})},
			{Path: "created_user.previous_addresses[0].street", Value: bodyStringOr(b, "user.previous_addresses[0].street", "1 Old Rd")},
			{Path: "created_user.previous_addresses[0].city", Value: bodyStringOr(b, "user.previous_addresses[0].city", "Austin")},
			{Path: "created_user.previous_addresses[0].state", Value: bodyStringOr(b, "user.previous_addresses[0].state", "TX")},
			{Path: "created_user.previous_addresses[0].zip_code", Value: bodyStringOr(b, "user.previous_addresses[0].zip_code", "73301")},
			{Path: "created_user.previous_addresses[0].country", Value: bodyStringOr(b, "user.previous_addresses[0].country", "USA")},
			{Path: "created_user.metadata.plan", Value: bodyStringOr(b, "user.metadata.plan", "pro")},
			{Path: "created_user.metadata.source", Value: bodyStringOr(b, "user.metadata.source", "demo")},
			{Path: "created_user.address_book.home.street", Value: bodyStringOr(b, "user.address_book.home.street", "10 Home St")},
			{Path: "created_user.address_book.home.city", Value: bodyStringOr(b, "user.address_book.home.city", "Seattle")},
			{Path: "created_user.address_book.home.state", Value: bodyStringOr(b, "user.address_book.home.state", "WA")},
			{Path: "created_user.address_book.home.zip_code", Value: bodyStringOr(b, "user.address_book.home.zip_code", "98101")},
			{Path: "created_user.address_book.home.country", Value: bodyStringOr(b, "user.address_book.home.country", "USA")},
			{Path: "created_user.nickname", Value: bodyStringOr(b, "user.nickname", "JD")},
			{Path: "created_user.optional_age", Value: bodyNumericOr(b, "user.optional_age", 31)},
			{Path: "created_at.seconds", Value: nowSec},
			{Path: "created_at.nanos", Value: 0},
			{Path: "warnings", Value: []any{"This is demo data", "Edit fields to explore types"}},
			{Path: "metadata.demo", Value: "true"},
			{Path: "metadata.request_url", Value: strings.TrimSpace(req.URL)},
		}
		if requestProtoB64 != "" {
			fields = append(fields, types.BodyField{Path: "metadata.request_proto_base64", Value: requestProtoB64})
		}
		return fields

	case "demo.v1.GetUserResponse":
		id := extractDemoUserID(req.URL, req.Body)
		return []types.BodyField{
			{Path: "user.id", Value: id},
			{Path: "user.first_name", Value: "Jane"},
			{Path: "user.last_name", Value: "Doe"},
			{Path: "user.email", Value: "jane@example.com"},
			{Path: "user.age", Value: 28},
			{Path: "user.user_id", Value: int64(123456789)},
			{Path: "user.score", Value: 100},
			{Path: "user.points", Value: int64(9999)},
			{Path: "user.rating", Value: 4.2},
			{Path: "user.balance", Value: 42.01},
			{Path: "user.is_active", Value: true},
			{Path: "user.is_verified", Value: true},
			{Path: "user.avatar", Value: "aGVsbG8="},
			{Path: "user.signature", Value: "b3dscG9zdA=="},
			{Path: "user.status", Value: "USER_STATUS_ACTIVE"},
			{Path: "user.created_at.seconds", Value: nowSec - 3600},
			{Path: "user.created_at.nanos", Value: 0},
			{Path: "user.updated_at.seconds", Value: nowSec},
			{Path: "user.updated_at.nanos", Value: 0},
			{Path: "user.session_duration", Value: "1800s"},
			{Path: "user.address.street", Value: "456 Oak Ave"},
			{Path: "user.address.city", Value: "San Francisco"},
			{Path: "user.address.state", Value: "CA"},
			{Path: "user.address.zip_code", Value: "94103"},
			{Path: "user.address.country", Value: "USA"},
			{Path: "user.tags", Value: []any{"designer", "beta"}},
			{Path: "user.scores", Value: []any{10, 20, 30}},
			{Path: "user.metadata.key1", Value: "value1"},
			{Path: "user.metadata.key2", Value: "value2"},
			{Path: "retrieved_at.seconds", Value: nowSec},
			{Path: "retrieved_at.nanos", Value: 0},
			{Path: "metadata.demo", Value: "true"},
			{Path: "metadata.user_id", Value: id},
		}

	case "demo.v1.UpdateUserResponse":
		id := extractDemoUserID(req.URL, req.Body)
		b := req.Body

		type fieldDef struct {
			respPath string
			reqPath  string
			fallback interface{}
		}
		updateFields := []fieldDef{
			{"updated_user.first_name", "updates.first_name", "Jane"},
			{"updated_user.last_name", "updates.last_name", "Doe"},
			{"updated_user.email", "updates.email", "jane.updated@example.com"},
			{"updated_user.age", "updates.age", 28},
			{"updated_user.status", "updates.status", "USER_STATUS_ACTIVE"},
			{"updated_user.is_active", "updates.is_active", true},
			{"updated_user.rating", "updates.rating", 4.2},
			{"updated_user.balance", "updates.balance", 42.01},
			{"updated_user.nickname", "updates.nickname", ""},
		}

		fields := []types.BodyField{
			{Path: "updated_user.id", Value: id},
		}
		var changedFields []any
		for _, fd := range updateFields {
			val := fd.fallback
			if v, ok := extractBodyValue(b, fd.reqPath); ok {
				val = v
				parts := strings.SplitN(fd.reqPath, ".", 2)
				if len(parts) == 2 {
					changedFields = append(changedFields, parts[1])
				}
			}
			if s, ok := val.(string); ok && s == "" && !bodyHas(b, fd.reqPath) {
				continue
			}
			fields = append(fields, types.BodyField{Path: fd.respPath, Value: val})
		}

		addrFields := []struct{ field, fallback string }{
			{"street", "456 Oak Ave"}, {"city", "San Francisco"}, {"state", "CA"},
			{"zip_code", "94103"}, {"country", "USA"},
		}
		addrChanged := false
		for _, af := range addrFields {
			reqPath := "updates.address." + af.field
			val := bodyStringOr(b, reqPath, af.fallback)
			fields = append(fields, types.BodyField{Path: "updated_user.address." + af.field, Value: val})
			if bodyHas(b, reqPath) {
				addrChanged = true
			}
		}
		if addrChanged {
			changedFields = append(changedFields, "address")
		}
		if len(changedFields) == 0 {
			changedFields = []any{"first_name", "email", "status"}
		}

		fields = append(fields,
			types.BodyField{Path: "updated_user.updated_at.seconds", Value: nowSec},
			types.BodyField{Path: "updated_user.updated_at.nanos", Value: 0},
			types.BodyField{Path: "updated_at.seconds", Value: nowSec},
			types.BodyField{Path: "updated_at.nanos", Value: 0},
			types.BodyField{Path: "changed_fields", Value: changedFields},
			types.BodyField{Path: "metadata.demo", Value: "true"},
		)
		if requestProtoB64 != "" {
			fields = append(fields, types.BodyField{Path: "metadata.request_proto_base64", Value: requestProtoB64})
		}
		return fields

	case "demo.v1.ListUsersResponse":
		b := req.Body

		type mockUser struct {
			id, firstName, lastName, email, status string
			age                                    int
			tags                                   []any
		}
		allUsers := []mockUser{
			{"user-1", "Alice", "Anderson", "alice@example.com", "USER_STATUS_ACTIVE", 25, []any{"developer"}},
			{"user-2", "Bob", "Brown", "bob@example.com", "USER_STATUS_INACTIVE", 31, []any{"premium"}},
			{"user-3", "Charlie", "Chen", "charlie@example.com", "USER_STATUS_ACTIVE", 29, []any{"admin"}},
			{"user-4", "Diana", "Davis", "diana@example.com", "USER_STATUS_SUSPENDED", 34, []any{"beta"}},
			{"user-5", "Eve", "Evans", "eve@example.com", "USER_STATUS_ACTIVE", 22, []any{"developer", "premium"}},
		}

		pageSize := bodyIntOr(b, "page_size", 2)
		if pageSize < 1 {
			pageSize = 1
		}
		if pageSize > 5 {
			pageSize = 5
		}

		statusFilter := bodyStringOr(b, "status_filter", "")
		var filtered []mockUser
		for _, u := range allUsers {
			if statusFilter != "" && statusFilter != "USER_STATUS_UNSPECIFIED" && u.status != statusFilter {
				continue
			}
			filtered = append(filtered, u)
		}
		if len(filtered) == 0 {
			filtered = allUsers
		}
		totalMatching := len(filtered)
		pageUsers := filtered
		if pageSize < totalMatching {
			pageUsers = filtered[:pageSize]
		}
		hasMorePages := len(pageUsers) < totalMatching

		var fields []types.BodyField
		for i, u := range pageUsers {
			prefix := fmt.Sprintf("users[%d].", i)
			fields = append(fields,
				types.BodyField{Path: prefix + "id", Value: u.id},
				types.BodyField{Path: prefix + "first_name", Value: u.firstName},
				types.BodyField{Path: prefix + "last_name", Value: u.lastName},
				types.BodyField{Path: prefix + "email", Value: u.email},
				types.BodyField{Path: prefix + "age", Value: u.age},
				types.BodyField{Path: prefix + "status", Value: u.status},
				types.BodyField{Path: prefix + "tags", Value: u.tags},
			)
		}

		nextToken := ""
		if hasMorePages {
			nextToken = fmt.Sprintf("token-page2-size%d", pageSize)
		}

		fields = append(fields,
			types.BodyField{Path: "next_page_token", Value: nextToken},
			types.BodyField{Path: "total_count", Value: totalMatching},
			types.BodyField{Path: "retrieved_at.seconds", Value: nowSec},
			types.BodyField{Path: "retrieved_at.nanos", Value: 0},
			types.BodyField{Path: "metadata.demo", Value: "true"},
		)
		return fields
	default:
		return []types.BodyField{
			{Path: "metadata.demo", Value: "true"},
		}
	}
}

func extractDemoUserID(rawURL string, body []types.BodyField) string {
	if id := demoUserIDFromPath(rawURL); id != "" {
		return id
	}
	if id := bodyStringOr(body, "user_id", ""); id != "" {
		return id
	}
	if id := bodyStringOr(body, "user.id", ""); id != "" {
		return id
	}
	return "user-123"
}

func demoUserIDFromPath(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u == nil {
		return ""
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	for i := 0; i < len(parts); i++ {
		if parts[i] != "users" || i+1 >= len(parts) {
			continue
		}
		id := parts[i+1]
		if id == "" || id == "list" {
			continue
		}
		return id
	}
	return ""
}
