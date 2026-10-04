package runner

import (
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestBuildRequestContext_JSONMode_InterpolatesRawBody(t *testing.T) {
	svc := NewService(nil)
	ctx, err := svc.buildRequestContext(&RunReq{
		Method:       "POST",
		URL:          "https://example.com",
		HttpBodyMode: "json",
		RawJSONBody:  `{"name":"{{user}}","enabled":true}`,
		Variables:    map[string]string{"user": "alice"},
		Headers:      map[string]string{},
	})
	if err != nil {
		t.Fatalf("buildRequestContext() error = %v", err)
	}

	body, ok := ctx.Body.(string)
	if !ok {
		t.Fatalf("expected raw JSON string body, got %T", ctx.Body)
	}
	if !strings.Contains(body, `"alice"`) {
		t.Fatalf("expected interpolated value in body, got %q", body)
	}
	if ct := ctx.Headers["Content-Type"]; ct != "application/json" {
		t.Fatalf("expected Content-Type application/json, got %q", ct)
	}
}

func TestBuildRequestContext_JSONMode_InvalidRawBody(t *testing.T) {
	svc := NewService(nil)
	_, err := svc.buildRequestContext(&RunReq{
		Method:       "POST",
		URL:          "https://example.com",
		HttpBodyMode: "json",
		RawJSONBody:  `{"name":`,
		Headers:      map[string]string{},
	})
	if err == nil {
		t.Fatal("expected invalid JSON error, got nil")
	}
}

func TestBuildRequestContext_JSONMode_DoesNotFallbackToProtoFields(t *testing.T) {
	svc := NewService(nil)
	ctx, err := svc.buildRequestContext(&RunReq{
		Method:       "POST",
		URL:          "https://example.com",
		HttpBodyMode: "json",
		RawJSONBody:  "",
		Body: []types.BodyField{
			{Path: "paymentMethod.id", Value: "123"},
		},
		Headers: map[string]string{},
	})
	if err != nil {
		t.Fatalf("buildRequestContext() error = %v", err)
	}
	if ctx.Body != nil {
		t.Fatalf("expected empty JSON mode body when rawJsonBody is empty, got %T (%v)", ctx.Body, ctx.Body)
	}
	if ct := ctx.Headers["Content-Type"]; ct != "application/json" {
		t.Fatalf("expected JSON mode Content-Type application/json even with empty body, got %q", ct)
	}
}

func TestBuildRequestContext_ProtobufAccept_WithErrorResponseTypeOnly(t *testing.T) {
	svc := NewService(nil)
	ctx, err := svc.buildRequestContext(&RunReq{
		Method:            "POST",
		URL:               "https://example.com",
		ErrorResponseType: "pkg.Error",
		Headers:           map[string]string{},
	})
	if err != nil {
		t.Fatalf("buildRequestContext() error = %v", err)
	}
	if accept := ctx.Headers["Accept"]; accept != "application/x-protobuf, application/octet-stream" {
		t.Fatalf("expected protobuf Accept header, got %q", accept)
	}
}

func TestBuildRequestContext_ProtobufAccept_DoesNotOverrideExisting(t *testing.T) {
	svc := NewService(nil)
	ctx, err := svc.buildRequestContext(&RunReq{
		Method:            "POST",
		URL:               "https://example.com",
		ErrorResponseType: "pkg.Error",
		Headers:           map[string]string{"accept": "text/plain"},
	})
	if err != nil {
		t.Fatalf("buildRequestContext() error = %v", err)
	}
	if accept := ctx.Headers["accept"]; accept != "text/plain" {
		t.Fatalf("expected existing accept header preserved, got %q", accept)
	}
	if _, ok := ctx.Headers["Accept"]; ok {
		t.Fatalf("expected no duplicate Accept header, got %q", ctx.Headers["Accept"])
	}
}

func TestProcessResponse_JSONMode_PrettyPrintsJSON(t *testing.T) {
	svc := NewService(nil)
	res, err := svc.processResponse(&ResponseContext{
		Status:      200,
		Headers:     map[string]string{"Content-Type": "application/json"},
		Body:        []byte(`{"id":1,"name":"alice"}`),
		ContentType: "application/json",
	}, "", "", "json")
	if err != nil {
		t.Fatalf("processResponse() error = %v", err)
	}
	if res.Decoded == "" {
		t.Fatal("expected decoded pretty JSON")
	}
	if !strings.Contains(res.Decoded, "\n") {
		t.Fatalf("expected indented JSON with newlines, got %q", res.Decoded)
	}
}
