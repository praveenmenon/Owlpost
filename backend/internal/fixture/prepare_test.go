package fixture

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestPrepareGoldenAllTypes(t *testing.T) {
	golden := readTestdata(t, "golden/create-user.json")
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}

	plain := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal(golden, plain); err != nil {
		t.Fatalf("plain protojson.Unmarshal: %v", err)
	}

	dir := writeManifestDir(t, `version: 1
protoPaths:
  - .
fixtures:
  - payload: create-user.json
    rpc: demo.v1.UserService/CreateUser
`, map[string]string{"create-user.json": string(golden)})

	res, err := Prepare(reg, dir, Entry{Payload: "create-user.json", RPC: createUserRPC}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if res.Partial {
		t.Fatal("golden should be fully valid")
	}
	if !proto.Equal(plain, res.Message) {
		want, _ := protojson.Marshal(plain)
		got, _ := protojson.Marshal(res.Message)
		t.Fatalf("Prepare != protojson.Unmarshal\nwant %s\ngot  %s", want, got)
	}
}

func TestPrepareUnresolvedMetadataDoesNotFail(t *testing.T) {
	golden := string(readTestdata(t, "golden/create-user.json"))
	dir := writeManifestDir(t, `version: 1
metadata:
  authorization: "Bearer {{API_TOKEN}}"
fixtures:
  - payload: create-user.json
    rpc: demo.v1.UserService/CreateUser
`, map[string]string{"create-user.json": golden})
	man, err := LoadManifest(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(man.Metadata["authorization"], "{{API_TOKEN}}") {
		t.Fatalf("metadata=%v", man.Metadata)
	}
	results, err := PrepareAll(demoRegistry(t), man, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		t.Fatalf("results=%d", len(results))
	}
}

func TestPrepareFailures(t *testing.T) {
	tests := []struct {
		name    string
		payload string
		rpc     string
		want    string
	}{
		{
			name:    "unknown field renamed",
			payload: `{"user":{"givenName":"Ada"}}`,
			rpc:     createUserRPC,
			want:    "givenName",
		},
		{
			name:    "removed field",
			payload: `{"user":{"notAField":"x"}}`,
			rpc:     createUserRPC,
			want:    "notAField",
		},
		{
			name:    "removed enum value",
			payload: `{"user":{"status":"USER_STATUS_PLATINUM"}}`,
			rpc:     createUserRPC,
			want:    "USER_STATUS_PLATINUM",
		},
		{
			name:    "wrong type",
			payload: `{"user":{"firstName":{"nested":true}}}`,
			rpc:     createUserRPC,
			want:    "firstName",
		},
		{
			name:    "oneof conflict",
			payload: `{"notificationEmail":"a@example.com","notificationSms":"555"}`,
			rpc:     createUserRPC,
			want:    "notification",
		},
		{
			name:    "duplicate keys",
			payload: `{"user":{"id":"a","id":"b"}}`,
			rpc:     createUserRPC,
			want:    "duplicate key",
		},
		{
			name:    "missing rpc",
			payload: `{}`,
			rpc:     "demo.v1.UserService/NoSuchMethod",
			want:    "method not found",
		},
		{
			name:    "streaming rpc",
			payload: `{}`,
			rpc:     "demo.v1.UserService/StreamUsers",
			want:    "unary",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := writeTree(t, map[string]string{"a.json": tt.payload})
			_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "a.json", RPC: tt.rpc}, Options{})
			if err == nil {
				t.Fatal("expected error")
			}
			got := err.Error()
			requireContains(t, got, "a.json")
			requireContains(t, got, tt.rpc)
			requireContains(t, got, tt.want)
		})
	}
}

func TestPrepareAllReportsEveryFailure(t *testing.T) {
	dir := writeManifestDir(t, `version: 1
fixtures:
  - payload: good.json
    rpc: demo.v1.UserService/CreateUser
  - payload: bad-field.json
    rpc: demo.v1.UserService/CreateUser
  - payload: bad-enum.json
    rpc: demo.v1.UserService/CreateUser
`, map[string]string{
		"good.json":      `{"user":{"id":"1"}}`,
		"bad-field.json": `{"user":{"nope":"x"}}`,
		"bad-enum.json":  `{"user":{"status":"NOPE"}}`,
	})
	man, err := LoadManifest(dir)
	if err != nil {
		t.Fatal(err)
	}
	results, err := PrepareAll(demoRegistry(t), man, Options{})
	if err == nil {
		t.Fatal("expected errors")
	}
	if results != nil {
		t.Fatal("results should be nil when any fixture fails")
	}
	me, ok := err.(*MultiError)
	if !ok {
		t.Fatalf("got %T %v", err, err)
	}
	if len(me.Errors) != 2 {
		t.Fatalf("errors=%d (%v)", len(me.Errors), me)
	}
	text := me.Error()
	requireContains(t, text, "bad-field.json")
	requireContains(t, text, "bad-enum.json")
	requireContains(t, text, "nope")
	requireContains(t, text, "NOPE")
}

func TestPrepareAllowPartial(t *testing.T) {
	dir := writeTree(t, map[string]string{
		"a.json": `{"user":{"id":"{{USER_ID}}","email":"user@example.com"}}`,
	})
	entry := Entry{Payload: "a.json", RPC: createUserRPC}
	_, err := Prepare(demoRegistry(t), dir, entry, Options{})
	if err == nil {
		t.Fatal("expected unresolved error")
	}
	requireContains(t, err.Error(), "USER_ID")

	res, err := Prepare(demoRegistry(t), dir, entry, Options{AllowPartial: true})
	if err != nil {
		t.Fatal(err)
	}
	if !res.Partial {
		t.Fatal("expected partial result")
	}
	if len(res.Missing) != 1 || res.Missing[0] != "USER_ID" {
		t.Fatalf("missing=%v", res.Missing)
	}
}

func TestPrepareAllowPartialUnknownField(t *testing.T) {
	dir := writeTree(t, map[string]string{
		"a.json": `{"user":{"mystery":"{{X}}"}}`,
	})
	_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "a.json", RPC: createUserRPC}, Options{AllowPartial: true})
	if err == nil {
		t.Fatal("expected error")
	}
	requireContains(t, err.Error(), "field does not exist")
}

func TestPrepareMasksResolvedSecrets(t *testing.T) {
	const canary = "s3cret-canary-value-9f3a"
	dir := writeTree(t, map[string]string{
		"a.json": `{"user":{"status":"{{TOKEN}}"}}`,
	})
	_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "a.json", RPC: createUserRPC}, Options{
		Vars: map[string]string{"TOKEN": canary},
	})
	if err == nil {
		t.Fatal("expected enum error")
	}
	requireNotContains(t, err.Error(), canary)
	requireContains(t, err.Error(), "***")
}

func TestPrepareMasksJSONEscapedSecrets(t *testing.T) {
	const canary = `s3cret"canary-value-9f3a`
	dir := writeTree(t, map[string]string{
		"a.json": `{"user":{"status":"{{TOKEN}}"}}`,
	})
	_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "a.json", RPC: createUserRPC}, Options{
		Vars: map[string]string{"TOKEN": canary},
	})
	if err == nil {
		t.Fatal("expected enum error")
	}
	text := err.Error()
	requireNotContains(t, text, canary)
	requireNotContains(t, text, `s3cret\"canary-value-9f3a`)
	requireContains(t, text, "***")
}

func TestPrepareAnyResolvesCompiledType(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
		"box.proto": []byte(`syntax = "proto3";
package any.v1;
message Box { string street = 1; int32 n = 2; }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/any.v1.Box",
    "street": "Main",
    "n": 7
  }
}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.MarshalOptions{Resolver: newTypeResolver(reg)}.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), "Main")
}

func TestPreparePartialInsideAnyFails(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
message Box { string street = 1; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/any.v1.Box",
    "street": "{{STREET}}"
  }
}`,
	})
	_, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{AllowPartial: true})
	if err == nil {
		t.Fatal("expected Any stand-in error")
	}
	requireContains(t, err.Error(), "google.protobuf.Any")
}

func TestPreparePayloadTooLarge(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "big.json")
	if err := os.WriteFile(p, make([]byte, maxPayloadBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "big.json", RPC: createUserRPC}, Options{})
	if err == nil {
		t.Fatal("expected size error")
	}
	requireContains(t, err.Error(), "limit")
}

func TestPrepareIncludesLineAndColumn(t *testing.T) {
	dir := writeTree(t, map[string]string{
		"a.json": "{\n  \"user\": {\n    \"nope\": true\n  }\n}\n",
	})
	err := errorText(mustErr(t, func() error {
		_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "a.json", RPC: createUserRPC}, Options{})
		return err
	}))
	if !strings.Contains(err, "a.json:3:") {
		t.Fatalf("want original payload line 3 in %q", err)
	}
}

func TestPrepareAnyBoolPlaceholder(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
message Box { bool on = 1; string street = 2; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/any.v1.Box",
    "on": "{{FLAG}}",
    "street": "Main"
  }
}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{
		Vars: map[string]string{"FLAG": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.MarshalOptions{Resolver: newTypeResolver(reg)}.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), `"on":true`)
}

func TestPrepareAnyPartialTypePlaceholder(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
message Box { bool on = 1; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/{{PKG}}.Box",
    "on": "{{FLAG}}"
  }
}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{
		Vars: map[string]string{"PKG": "any.v1", "FLAG": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.MarshalOptions{Resolver: newTypeResolver(reg)}.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), `"on":true`)
}

func TestPrepareNestedPackedAnyBoolPlaceholder(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
message Box { bool on = 1; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/google.protobuf.Any",
    "value": {
      "@type": "type.googleapis.com/any.v1.Box",
      "on": "{{FLAG}}"
    }
  }
}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{
		Vars: map[string]string{"FLAG": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.MarshalOptions{Resolver: newTypeResolver(reg)}.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), `"on":true`)
}

func TestPrepareAnyStringPlaceholderStaysString(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
message Box { string street = 1; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/any.v1.Box",
    "street": "{{FLAG}}"
  }
}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{
		Vars: map[string]string{"FLAG": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.MarshalOptions{Resolver: newTypeResolver(reg)}.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), `"street":"true"`)
}

func TestPrepareAnyIntPlaceholderStaysString(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"envelope.proto": []byte(`syntax = "proto3";
package any.v1;
import "google/protobuf/any.proto";
message Envelope { google.protobuf.Any payload = 1; }
message Box { int32 n = 1; }
service Svc { rpc Put(Envelope) returns (Envelope); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{
  "payload": {
    "@type": "type.googleapis.com/any.v1.Box",
    "n": "{{N}}"
  }
}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "any.v1.Svc/Put"}, Options{
		Vars: map[string]string{"N": "1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.MarshalOptions{Resolver: newTypeResolver(reg)}.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), `"n":1`)
}

func TestPrepareStructPlaceholderStaysString(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"wrap.proto": []byte(`syntax = "proto3";
package wrap.v1;
import "google/protobuf/struct.proto";
message Wrap { google.protobuf.Struct extra = 1; }
service Svc { rpc Put(Wrap) returns (Wrap); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{"extra":{"k":"{{FLAG}}"}}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "wrap.v1.Svc/Put"}, Options{
		Vars: map[string]string{"FLAG": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(got), `"k":true`) {
		t.Fatalf("struct string value was coerced to bool: %s", got)
	}
	requireContains(t, string(got), `"k":"true"`)
}

func TestPrepareBoolValuePlaceholder(t *testing.T) {
	reg := registryFromFiles(t, map[string][]byte{
		"wrap.proto": []byte(`syntax = "proto3";
package wrap.v1;
import "google/protobuf/wrappers.proto";
message Wrap { google.protobuf.BoolValue flag = 1; }
service Svc { rpc Put(Wrap) returns (Wrap); }
`),
	})
	dir := writeTree(t, map[string]string{
		"a.json": `{"flag":"{{FLAG}}"}`,
	})
	res, err := Prepare(reg, dir, Entry{Payload: "a.json", RPC: "wrap.v1.Svc/Put"}, Options{
		Vars: map[string]string{"FLAG": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := protojson.Marshal(res.Message)
	if err != nil {
		t.Fatal(err)
	}
	requireContains(t, string(got), `"flag":true`)
}

func TestPrepareRejectsInvalidUTF8(t *testing.T) {
	payload := []byte(`{"user":{"id":"`)
	payload = append(payload, 0xff, 0xfe)
	payload = append(payload, `"}}`...)
	dir := t.TempDir()
	p := filepath.Join(dir, "a.json")
	if err := os.WriteFile(p, payload, 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Prepare(demoRegistry(t), dir, Entry{Payload: "a.json", RPC: createUserRPC}, Options{})
	if err == nil {
		t.Fatal("expected invalid UTF-8 to fail")
	}
	text := err.Error()
	if strings.Contains(text, "\ufffd") {
		t.Fatalf("repaired U+FFFD leaked into error: %q", text)
	}
	requireContains(t, text, "a.json")
}

func mustErr(t *testing.T, fn func() error) error {
	t.Helper()
	err := fn()
	if err == nil {
		t.Fatal("expected error")
	}
	return err
}
