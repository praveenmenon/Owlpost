package fixture

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
)

func TestLoadManifest(t *testing.T) {
	dir := writeManifestDir(t, `version: 1
protoPaths:
  - ../../..
metadata:
  authorization: "Bearer {{API_TOKEN}}"
fixtures:
  - payload: create-order.json
    rpc: orders.v1.OrderService/CreateOrder
  - payload: get-missing.json
    rpc: orders.v1.OrderService/GetOrder
    expect: NOT_FOUND
`, map[string]string{
		"create-order.json": `{"id":"1"}`,
		"get-missing.json":  `{"id":"missing"}`,
	})

	man, err := LoadManifest(dir)
	if err != nil {
		t.Fatalf("LoadManifest: %v", err)
	}
	if man.Version != 1 {
		t.Fatalf("version=%d", man.Version)
	}
	if len(man.ProtoPaths) != 1 || man.ProtoPaths[0] != "../../.." {
		t.Fatalf("protoPaths=%v", man.ProtoPaths)
	}
	if man.Metadata["authorization"] != "Bearer {{API_TOKEN}}" {
		t.Fatalf("metadata=%v", man.Metadata)
	}
	if len(man.Fixtures) != 2 {
		t.Fatalf("fixtures=%d", len(man.Fixtures))
	}
	if man.Fixtures[0].Expect != "OK" {
		t.Fatalf("default expect=%q", man.Fixtures[0].Expect)
	}
	if man.Fixtures[1].Expect != "NOT_FOUND" {
		t.Fatalf("expect=%q", man.Fixtures[1].Expect)
	}
	if man.Fixtures[0].ExpectCode() != codes.OK || man.Fixtures[1].ExpectCode() != codes.NotFound {
		t.Fatalf("expect codes %v %v", man.Fixtures[0].ExpectCode(), man.Fixtures[1].ExpectCode())
	}
	got, err := man.FindEntry("create-order.json")
	if err != nil || got.RPC != "orders.v1.OrderService/CreateOrder" {
		t.Fatalf("FindEntry: %+v %v", got, err)
	}
}

func TestLoadManifestErrors(t *testing.T) {
	tests := []struct {
		name     string
		yaml     string
		payloads map[string]string
		want     string
	}{
		{
			name: "unknown version",
			yaml: "version: 2\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n",
			want: "unknown version",
		},
		{
			name: "missing version treated as unknown",
			yaml: "fixtures:\n  - payload: a.json\n    rpc: svc/M\n",
			want: "unknown version",
		},
		{
			name: "empty fixtures",
			yaml: "version: 1\nfixtures: []\n",
			want: "empty",
		},
		{
			name: "missing fixtures",
			yaml: "version: 1\n",
			want: "empty",
		},
		{
			name: "unknown key",
			yaml: "version: 1\ntarget: https://example.com\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n",
			want: "target",
		},
		{
			name: "unknown fixture key",
			yaml: "version: 1\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n    extra: 1\n",
			want: "extra",
		},
		{
			name: "duplicate payloads",
			yaml: "version: 1\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n  - payload: ./a.json\n    rpc: svc/N\n",
			want: "duplicate",
		},
		{
			name: "absolute payload",
			yaml: "version: 1\nfixtures:\n  - payload: /tmp/a.json\n    rpc: svc/M\n",
			want: "absolute",
		},
		{
			name: "backslash payload",
			yaml: "version: 1\nfixtures:\n  - payload: sub\\a.json\n    rpc: svc/M\n",
			want: "forward slashes",
		},
		{
			name: "escape payload",
			yaml: "version: 1\nfixtures:\n  - payload: ../secret.json\n    rpc: svc/M\n",
			want: "outside",
		},
		{
			name: "absolute proto path",
			yaml: "version: 1\nprotoPaths:\n  - /abs/proto\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n",
			want: "absolute",
		},
		{
			name: "missing payload",
			yaml: "version: 1\nfixtures:\n  - rpc: svc/M\n",
			want: "payload is required",
		},
		{
			name: "missing rpc",
			yaml: "version: 1\nfixtures:\n  - payload: a.json\n",
			want: "rpc is required",
		},
		{
			name: "unknown expect",
			yaml: "version: 1\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n    expect: WHOOPS\n",
			want: "unknown expect",
		},
		{
			name: "two documents",
			yaml: "version: 1\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n---\nversion: 1\n",
			want: "single YAML document",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := writeManifestDir(t, tt.yaml, tt.payloads)
			_, err := LoadManifest(dir)
			if err == nil {
				t.Fatal("expected error")
			}
			if !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("error %q, want substring %q", err, tt.want)
			}
		})
	}
}

func TestLoadManifestMissingFile(t *testing.T) {
	dir := t.TempDir()
	_, err := LoadManifest(dir)
	if err == nil {
		t.Fatal("expected error")
	}
	requireContains(t, err.Error(), ManifestName)
}

func TestLoadManifestTooLarge(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ManifestName), make([]byte, maxManifestBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := LoadManifest(dir)
	if err == nil {
		t.Fatal("expected error")
	}
	requireContains(t, err.Error(), "limit")
}

func TestCanonicalExpect(t *testing.T) {
	tests := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{"", "OK", false},
		{"OK", "OK", false},
		{"not_found", "NOT_FOUND", false},
		{"Cancelled", "CANCELLED", false},
		{"CANCELED", "CANCELLED", false},
		{"DEADLINE_EXCEEDED", "DEADLINE_EXCEEDED", false},
		{"nope", "", true},
	}
	for _, tt := range tests {
		got, err := CanonicalExpect(tt.in)
		if tt.wantErr {
			if err == nil {
				t.Errorf("CanonicalExpect(%q) = %q, want error", tt.in, got)
			}
			continue
		}
		if err != nil || got != tt.want {
			t.Errorf("CanonicalExpect(%q) = %q, %v want %q", tt.in, got, err, tt.want)
		}
	}
}

func TestResolveMetadataLeavesUnresolved(t *testing.T) {
	got := ResolveMetadata(map[string]string{
		"authorization": "Bearer {{API_TOKEN}}",
		"x-trace":       "{{TRACE}}",
	}, map[string]string{"TRACE": "abc"})
	if got["authorization"] != "Bearer {{API_TOKEN}}" {
		t.Fatalf("authorization=%q", got["authorization"])
	}
	if got["x-trace"] != "abc" {
		t.Fatalf("x-trace=%q", got["x-trace"])
	}
}
