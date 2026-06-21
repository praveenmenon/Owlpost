package demo

import (
	"strings"
	"testing"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestBug_GetUser_URLShouldWinOverStaleBody(t *testing.T) {
	svc := testDemoRunner(t)
	res, err := GenerateMockResponse(svc, &runner.RunReq{
		Method:       "GET",
		URL:          "/api/demo/users/url-user-456",
		ResponseType: "demo.v1.GetUserResponse",
		Body: []types.BodyField{
			{Path: "user.id", Value: "stale-create-user-999"},
			{Path: "user.first_name", Value: "John"},
		},
	})
	if err != nil {
		t.Fatalf("GenerateMockResponse: %v", err)
	}
	if strings.Contains(res.Decoded, "stale-create-user-999") {
		t.Fatalf("BUG: stale body user.id wins over URL: %s", res.Decoded)
	}
	if !strings.Contains(res.Decoded, "url-user-456") {
		t.Fatalf("expected URL user id, got: %s", res.Decoded)
	}
}
