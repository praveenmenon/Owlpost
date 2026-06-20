package httpapi

import "testing"

func TestDemoProtoNeedsRefresh(t *testing.T) {
	t.Parallel()

	stale := `syntax = "proto3";
package demo.v1;
message ErrorResponse { string code = 1; }`

	if !demoProtoNeedsRefresh(stale) {
		t.Fatal("expected stale proto without UserService to need refresh")
	}
	if demoProtoNeedsRefresh(demoProtoContent) {
		t.Fatal("expected current demo proto content to be fresh")
	}
}
