package demo

import (
	"encoding/base64"
	"fmt"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

type demoUser struct {
	id, firstName, lastName, email, status string
	age                                    int
	tags                                   []any
}

var demoStreamUsers = []demoUser{
	{"user-1", "Alice", "Anderson", "alice@example.com", "USER_STATUS_ACTIVE", 25, []any{"developer"}},
	{"user-2", "Bob", "Brown", "bob@example.com", "USER_STATUS_INACTIVE", 31, []any{"premium"}},
	{"user-3", "Charlie", "Chen", "charlie@example.com", "USER_STATUS_ACTIVE", 29, []any{"admin"}},
	{"user-4", "Diana", "Davis", "diana@example.com", "USER_STATUS_SUSPENDED", 34, []any{"beta"}},
}

func grpcFullMethodFromURL(rawURL string) string {
	return grpcFullMethodFromDemoURL(rawURL)
}

func userProfileFields(u demoUser, nowSec int64) []types.BodyField {
	return []types.BodyField{
		{Path: "id", Value: u.id},
		{Path: "first_name", Value: u.firstName},
		{Path: "last_name", Value: u.lastName},
		{Path: "email", Value: u.email},
		{Path: "age", Value: u.age},
		{Path: "status", Value: u.status},
		{Path: "tags", Value: u.tags},
		{Path: "created_at.seconds", Value: nowSec - 3600},
		{Path: "created_at.nanos", Value: 0},
		{Path: "updated_at.seconds", Value: nowSec},
		{Path: "updated_at.nanos", Value: 0},
	}
}

// GenerateMockServerStream returns base64-encoded stream chunks for demo gRPC server-streaming RPCs.
func GenerateMockServerStream(svc *runner.Service, req *runner.RunReq) ([]string, error) {
	fm := grpcFullMethodFromURL(req.URL)
	if fm == "" {
		return nil, fmt.Errorf("not a demo gRPC URL")
	}
	if !strings.HasSuffix(fm, "/StreamUsers") {
		return nil, fmt.Errorf("unsupported demo server stream: %s", fm)
	}

	pageSize := bodyIntOr(req.Body, "page_size", 3)
	if pageSize < 1 {
		pageSize = 1
	}
	if pageSize > len(demoStreamUsers) {
		pageSize = len(demoStreamUsers)
	}

	statusFilter := bodyStringOr(req.Body, "status_filter", "")
	filtered := demoStreamUsers
	if statusFilter != "" && statusFilter != "USER_STATUS_UNSPECIFIED" {
		filtered = nil
		for _, u := range demoStreamUsers {
			if u.status == statusFilter {
				filtered = append(filtered, u)
			}
		}
		if len(filtered) == 0 {
			filtered = demoStreamUsers
		}
	}
	if pageSize < len(filtered) {
		filtered = filtered[:pageSize]
	}

	nowSec := time.Now().Unix()
	chunks := make([]string, 0, len(filtered))
	for _, u := range filtered {
		encoded, err := svc.EncodeBody("demo.v1.UserProfile", userProfileFields(u, nowSec))
		if err != nil {
			return nil, err
		}
		chunks = append(chunks, base64.StdEncoding.EncodeToString(encoded))
	}
	return chunks, nil
}

// GenerateMockClientStreamResponse returns the single response for demo client-streaming RPCs.
func GenerateMockClientStreamResponse(svc *runner.Service, fullMethod string, messages [][]types.BodyField) (*runner.RunRes, error) {
	if !strings.HasSuffix(fullMethod, "/BatchCreateUsers") {
		return nil, fmt.Errorf("unsupported demo client stream: %s", fullMethod)
	}

	userIDs := make([]any, 0, len(messages))
	for i, msg := range messages {
		id := bodyStringOr(msg, "user.id", "")
		if id == "" {
			id = fmt.Sprintf("batch-user-%d", i+1)
		}
		userIDs = append(userIDs, id)
	}
	if len(userIDs) == 0 {
		userIDs = []any{"batch-user-1"}
	}

	fields := []types.BodyField{
		{Path: "created_count", Value: len(userIDs)},
		{Path: "user_ids", Value: userIDs},
		{Path: "metadata.demo", Value: "true"},
		{Path: "metadata.stream", Value: "client"},
	}
	encoded, err := svc.EncodeBody("demo.v1.BatchCreateUsersResponse", fields)
	if err != nil {
		return nil, err
	}
	respB64 := base64.StdEncoding.EncodeToString(encoded)
	decoded, _ := svc.DecodeBody("demo.v1.BatchCreateUsersResponse", encoded)
	return &runner.RunRes{
		Status:  200,
		Headers: map[string]string{"Content-Type": "application/x-protobuf", "X-Demo-Response": "true"},
		Decoded: decoded,
		Raw:     "base64:" + respB64,
	}, nil
}

// GenerateMockBidiStreamChunk returns one response chunk for a demo bidi stream message.
func GenerateMockBidiStreamChunk(svc *runner.Service, fullMethod string, reqBody []types.BodyField, seq int) (string, error) {
	if !strings.HasSuffix(fullMethod, "/WatchUser") {
		return "", fmt.Errorf("unsupported demo bidi stream: %s", fullMethod)
	}

	userID := bodyStringOr(reqBody, "user_id", "user-123")
	action := strings.ToLower(strings.TrimSpace(bodyStringOr(reqBody, "action", "subscribe")))
	eventType := "user_snapshot"
	if action == "ping" {
		eventType = "ping_ack"
	} else if action == "unsubscribe" {
		eventType = "unsubscribed"
	}

	nowSec := time.Now().Unix()
	fields := []types.BodyField{
		{Path: "user_id", Value: userID},
		{Path: "event_type", Value: eventType},
		{Path: "occurred_at.seconds", Value: nowSec},
		{Path: "occurred_at.nanos", Value: int32(seq)},
	}
	if eventType == "user_snapshot" || eventType == "ping_ack" {
		u := demoStreamUsers[seq%len(demoStreamUsers)]
		if userID != "" && userID != "user-123" {
			u = demoUser{id: userID, firstName: "Jane", lastName: "Doe", email: "jane@example.com", status: "USER_STATUS_ACTIVE", age: 28, tags: []any{"demo"}}
		}
		for _, f := range userProfileFields(u, nowSec) {
			fields = append(fields, types.BodyField{Path: "user." + f.Path, Value: f.Value})
		}
	}

	encoded, err := svc.EncodeBody("demo.v1.WatchUserEvent", fields)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(encoded), nil
}
