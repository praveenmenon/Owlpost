package localworkspace

import (
	"errors"
	"strings"
	"testing"
)

func TestInvocable_RegistryLoadError(t *testing.T) {
	req := &SavedRequest{
		GrpcFullMethod: "demo.v1.UserService/GetUser",
	}
	loadErr := errors.New("load protos: bad.proto:1:1: syntax error")

	inv, reason := Invocable(req, nil, loadErr)
	if inv {
		t.Fatal("expected not invocable")
	}
	if reason != loadErr.Error() {
		t.Fatalf("reason = %q, want %q", reason, loadErr.Error())
	}
	if strings.Contains(reason, "proto registry not loaded") {
		t.Fatalf("expected actual load error, got generic message: %q", reason)
	}
}

func TestInvocableForMethodType(t *testing.T) {
	tests := []struct {
		methodType string
		want       bool
		wantSubstr string
	}{
		{"UNARY", true, ""},
		{"SERVER_STREAMING", false, "streaming RPC"},
		{"CLIENT_STREAMING", false, "streaming RPC"},
		{"BIDI_STREAMING", false, "streaming RPC"},
		{"", false, "unsupported gRPC RPC type"},
		{"UNKNOWN", false, "unsupported gRPC RPC type"},
	}
	for _, tc := range tests {
		got, reason := invocableForMethodType(tc.methodType)
		if got != tc.want {
			t.Errorf("invocableForMethodType(%q) = %v, want %v (reason=%q)", tc.methodType, got, tc.want, reason)
		}
		if tc.wantSubstr != "" && !strings.Contains(reason, tc.wantSubstr) {
			t.Errorf("invocableForMethodType(%q) reason = %q, want substring %q", tc.methodType, reason, tc.wantSubstr)
		}
	}
}
