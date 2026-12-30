package fixture

import (
	"encoding/json"
	"strings"
	"testing"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestSubstituteJSONEscapesQuotes(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"firstName":"{{NAME}}"}}`)
	res, err := substitutePayload(raw, md.Input(), map[string]string{
		"NAME": `", "lastName": "injected`,
	}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(res.JSON, &got); err != nil {
		t.Fatalf("rewritten JSON: %s err=%v", res.JSON, err)
	}
	user := got["user"].(map[string]any)
	if _, ok := user["lastName"]; ok {
		t.Fatalf("quote injection created lastName: %s", res.JSON)
	}
	if user["firstName"] != `", "lastName": "injected` {
		t.Fatalf("firstName=%v json=%s", user["firstName"], res.JSON)
	}
}

func TestSubstituteOnlyStringValues(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"{{KEY}}":"plain","firstName":"{{NAME}}"}}`)
	res, err := substitutePayload(raw, md.Input(), map[string]string{
		"KEY":  "id",
		"NAME": "Ada",
	}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(res.JSON), `"{{KEY}}"`) {
		t.Fatalf("key should be unchanged: %s", res.JSON)
	}
	if !strings.Contains(string(res.JSON), `"Ada"`) {
		t.Fatalf("value should be substituted: %s", res.JSON)
	}
}

func TestSubstituteBoolWholeValue(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"sendWelcomeEmail":"{{FLAG}}"}`)
	res, err := substitutePayload(raw, md.Input(), map[string]string{"FLAG": "true"}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if string(res.JSON) != `{"sendWelcomeEmail":true}` {
		t.Fatalf("got %s", res.JSON)
	}
}

func TestSubstituteNumberAndEnumStayStrings(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"age":"{{AGE}}","status":"{{STATUS}}","createdAt":"{{TS}}"}}`)
	res, err := substitutePayload(raw, md.Input(), map[string]string{
		"AGE":    "30",
		"STATUS": "USER_STATUS_ACTIVE",
		"TS":     "2020-01-02T03:04:05Z",
	}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	msg := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal(res.JSON, msg); err != nil {
		t.Fatalf("protojson: %v json=%s", err, res.JSON)
	}
}

func TestUnresolvedVariablesFailByDefault(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"id":"{{USER_ID}}","email":"{{EMAIL}}"}}`)
	_, err = substitutePayload(raw, md.Input(), nil, false, nil)
	if err == nil {
		t.Fatal("expected unresolved error")
	}
	requireContains(t, err.Error(), "USER_ID")
	requireContains(t, err.Error(), "EMAIL")
}

func TestAllowPartialStandIns(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"id":"{{USER_ID}}","age":"{{AGE}}","isActive":"{{ACTIVE}}","status":"{{STATUS}}"},"sendWelcomeEmail":"{{FLAG}}"}`)
	res, err := substitutePayload(raw, md.Input(), nil, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Partials {
		t.Fatal("expected partial")
	}
	if len(res.Missing) < 4 {
		t.Fatalf("missing=%v", res.Missing)
	}
	msg := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal(res.JSON, msg); err != nil {
		t.Fatalf("stand-in decode: %v json=%s", err, res.JSON)
	}
}

func TestDuplicateKeys(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"id":"a","id":"b"}}`)
	_, err = substitutePayload(raw, md.Input(), nil, false, nil)
	if err == nil {
		t.Fatal("expected duplicate key error")
	}
	requireContains(t, err.Error(), "duplicate key")
}

func TestSubstitutePreservesUnmodifiedBytes(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte("{\n  \"user\": {\n    \"id\": \"ada\"\n  }\n}\n")
	res, err := substitutePayload(raw, md.Input(), nil, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if string(res.JSON) != string(raw) {
		t.Fatalf("rewritten JSON drifted from source:\ngot  %q\nwant %q", res.JSON, raw)
	}
}

func TestSpacedPlaceholder(t *testing.T) {
	reg := demoRegistry(t)
	md, err := reg.GetMethodDescriptor(createUserRPC)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"user":{"id":"{{ USER_ID }}"}}`)
	res, err := substitutePayload(raw, md.Input(), map[string]string{"USER_ID": "u-1"}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	msg := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal(res.JSON, msg); err != nil {
		t.Fatal(err)
	}
	got, err := protojson.Marshal(msg)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(got), "u-1") {
		t.Fatalf("id not set: %s", got)
	}
}
