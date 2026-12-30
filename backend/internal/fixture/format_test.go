package fixture

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestFormatPayloadJSON_IndentAndRoundTrip(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	golden := readTestdata(t, "golden/create-user.json")
	msg := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal(golden, msg); err != nil {
		t.Fatal(err)
	}

	out, err := FormatPayloadJSON(msg)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(string(out), "\n") {
		t.Fatal("missing trailing newline")
	}
	if !strings.Contains(string(out), "\n  \"user\"") && !strings.Contains(string(out), "\n  \"sendWelcomeEmail\"") {
		t.Fatalf("expected two-space indent, got:\n%s", out)
	}

	again := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal(out, again); err != nil {
		t.Fatalf("plain protojson.Unmarshal of formatted json: %v", err)
	}
}

func TestUpsertManifestText_NewAndExisting(t *testing.T) {
	entry := Entry{
		Payload: "create-user.json",
		RPC:     createUserRPC,
	}
	created, err := UpsertManifestText("", entry, []string{"../../.."}, map[string]string{
		"authorization": "Bearer {{API_TOKEN}}",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(created, "version: 1") {
		t.Fatalf("created:\n%s", created)
	}
	if !strings.Contains(created, "protoPaths:") || !strings.Contains(created, "../../..") {
		t.Fatalf("missing protoPaths:\n%s", created)
	}
	if !strings.Contains(created, "authorization:") {
		t.Fatalf("missing metadata:\n%s", created)
	}
	if strings.Contains(created, "expect:") {
		t.Fatalf("OK expect should be omitted:\n%s", created)
	}

	existing := `version: 1
# keep this comment
protoPaths:
  - ../../..
metadata:
  authorization: "Bearer {{OLD}}"
fixtures:
  - payload: other.json  # keep other
    rpc: demo.v1.UserService/GetUser
`
	updated, err := UpsertManifestText(existing, entry, []string{"should-not-write"}, map[string]string{
		"authorization": "Bearer {{NEW}}",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(updated, "keep this comment") {
		t.Fatalf("lost comment:\n%s", updated)
	}
	if !strings.Contains(updated, "{{OLD}}") {
		t.Fatalf("existing metadata was rewritten:\n%s", updated)
	}
	if strings.Contains(updated, "should-not-write") || strings.Contains(updated, "{{NEW}}") {
		t.Fatalf("upsert must not rewrite protoPaths/metadata:\n%s", updated)
	}
	if !strings.Contains(updated, "other.json") || !strings.Contains(updated, "create-user.json") {
		t.Fatalf("missing fixtures:\n%s", updated)
	}

	replaced, err := UpsertManifestText(updated, Entry{
		Payload: "create-user.json",
		RPC:     createUserRPC,
		Expect:  "NOT_FOUND",
	}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(replaced, "NOT_FOUND") {
		t.Fatalf("expect not updated:\n%s", replaced)
	}

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ManifestName), []byte(replaced), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadManifest(dir); err != nil {
		t.Fatalf("LoadManifest(updated): %v", err)
	}
}

func TestCleanPayloadPath(t *testing.T) {
	got, err := CleanPayloadPath("create-user.json")
	if err != nil || got != "create-user.json" {
		t.Fatalf("got %q %v", got, err)
	}
	if _, err := CleanPayloadPath("/abs.json"); err == nil {
		t.Fatal("absolute path should fail")
	}
	if _, err := CleanPayloadPath(" /tmp/create-user.json"); err == nil {
		t.Fatal("space-prefixed absolute path should fail")
	}
	if _, err := CleanPayloadPath("../escape.json"); err == nil {
		t.Fatal("escape path should fail")
	}
}
