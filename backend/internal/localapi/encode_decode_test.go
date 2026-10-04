package localapi

import (
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

const localapiTestProto = `syntax = "proto3";

package localapi.test;

import "google/protobuf/timestamp.proto";

enum Status {
  STATUS_UNSPECIFIED = 0;
  STATUS_ACTIVE = 1;
}

message Event {
  oneof payload {
    string text = 1;
  }
  Status status = 2;
  google.protobuf.Timestamp occurred_at = 3;
}

message SampleRequest {
  string id = 1;
  Event event = 2;
}

message ErrorResponse {
  string message = 1;
  string code = 2;
}
`

func setupLocalapiTestRunner(t *testing.T) *runner.Service {
	t.Helper()
	reg, err := registry.NewEphemeralFromVirtualFS(map[string][]byte{
		"test.proto": []byte(localapiTestProto),
	}, obs.NewLogger())
	if err != nil {
		t.Fatalf("registry: %v", err)
	}
	return runner.NewService(reg)
}

func TestEncodeBody_DecodeBody_RoundTrip(t *testing.T) {
	svc := setupLocalapiTestRunner(t)
	msgType := "localapi.test.SampleRequest"

	encRes, err := EncodeBody(svc, EncodeRequest{
		MessageType: msgType,
		Fields: []types.BodyField{
			{Path: "id", Value: "abc"},
			{Path: "event.text", Value: "hi"},
			{Path: "event.status", Value: "STATUS_ACTIVE"},
			{Path: "event.occurred_at.seconds", Value: 1},
			{Path: "event.occurred_at.nanos", Value: 2},
		},
	})
	if err != nil {
		t.Fatalf("EncodeBody: %v", err)
	}
	if encRes.BodyBase64 == "" {
		t.Fatal("expected bodyBase64")
	}

	decRes, err := DecodeBody(svc, DecodeRequest{
		ResponseType: msgType,
		Status:       200,
		BodyBase64:   encRes.BodyBase64,
	})
	if err != nil {
		t.Fatalf("DecodeBody: %v", err)
	}
	if !strings.Contains(decRes.Decoded, `"abc"`) || !strings.Contains(decRes.Decoded, `"hi"`) {
		t.Fatalf("decoded=%s", decRes.Decoded)
	}
}

func TestEncodeBody_ErrorResponseType(t *testing.T) {
	svc := setupLocalapiTestRunner(t)
	res, err := EncodeBody(svc, EncodeRequest{
		MessageType:       "localapi.test.MissingMessage",
		Fields:            []types.BodyField{{Path: "id", Value: "x"}},
		ErrorResponseType: "localapi.test.ErrorResponse",
	})
	if err != nil {
		t.Fatalf("expected structured error encode, got err=%v", err)
	}
	if !res.IsError || res.BodyBase64 == "" {
		t.Fatalf("expected isError response, got %+v", res)
	}
}

func TestDecodeBody_InvalidBase64(t *testing.T) {
	svc := setupLocalapiTestRunner(t)
	_, err := DecodeBody(svc, DecodeRequest{
		ResponseType: "localapi.test.SampleRequest",
		Status:       200,
		BodyBase64:   "not-valid-base64!!!",
	})
	if err == nil {
		t.Fatal("expected error for invalid base64")
	}
}

func TestDecodeBody_UsesErrorTypeOnNon2xx(t *testing.T) {
	svc := setupLocalapiTestRunner(t)
	encRes, err := EncodeBody(svc, EncodeRequest{
		MessageType: "localapi.test.ErrorResponse",
		Fields: []types.BodyField{
			{Path: "message", Value: "boom"},
			{Path: "code", Value: "ERR"},
		},
	})
	if err != nil {
		t.Fatalf("encode error response: %v", err)
	}
	decRes, err := DecodeBody(svc, DecodeRequest{
		ResponseType:      "localapi.test.SampleRequest",
		ErrorResponseType: "localapi.test.ErrorResponse",
		Status:            500,
		BodyBase64:        encRes.BodyBase64,
	})
	if err != nil {
		t.Fatalf("DecodeBody: %v", err)
	}
	if !strings.Contains(decRes.Decoded, "boom") {
		t.Fatalf("decoded=%s", decRes.Decoded)
	}
}

func TestGenerateErrorResponseFields_IncludesMessage(t *testing.T) {
	fields := GenerateErrorResponseFields("localapi.test.ErrorResponse", "validation failed")
	if len(fields) == 0 {
		t.Fatal("expected fields")
	}
	if fields[0].Path != "message" || fields[0].Value != "validation failed" {
		t.Fatalf("unexpected first field: %+v", fields[0])
	}
}
