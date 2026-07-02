package localworkspace

import (
	"strings"
	"testing"
)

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
