package sidecarhttp

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"github.com/praveenmenon/Owlpost/backend/internal/obs"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/rs/zerolog"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/dynamicpb"
)

func fixtureDemoProto(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	protoPath := filepath.Join(filepath.Dir(file), "..", "fixture", "testdata", "demo.proto")
	content, err := os.ReadFile(protoPath)
	if err != nil {
		t.Fatalf("read demo.proto: %v", err)
	}
	return string(content)
}

func loadFixtureDemo(t *testing.T, router http.Handler) {
	t.Helper()
	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"demo.proto": fixtureDemoProto(t)},
	})
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", w.Code, w.Body.String())
	}
}

func loadConvertProto(t *testing.T, router http.Handler, filename, proto string) {
	t.Helper()
	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{filename: proto},
	})
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", w.Code, w.Body.String())
	}
}

func postConvert(t *testing.T, router http.Handler, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/fixtures/convert", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(w, req)
	return w
}

func TestFixtureConvert_RequiresProtos(t *testing.T) {
	router := newTestRouter(t)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields":  []any{},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "no protos loaded") {
		t.Fatalf("body=%s", w.Body.String())
	}
}

func TestFixtureConvert_GoldenAllTypesAndPlaceholders(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)

	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.id", "value": "{{USER_ID}}"},
			{"path": "user.first_name", "value": "John"},
			{"path": "user.last_name", "value": "Doe"},
			{"path": "user.email", "value": "john@example.com"},
			{"path": "user.age", "value": "{{AGE}}"},
			{"path": "user.is_active", "value": true},
			{"path": "user.status", "value": "USER_STATUS_ACTIVE"},
			{"path": "user.created_at.seconds", "value": 1577836800},
			{"path": "user.tags[0]", "value": "developer"},
			{"path": "user.address.city", "value": "San Francisco"},
			{"path": "send_welcome_email", "value": true},
			{"path": "roles[0]", "value": "admin"},
			{"path": "preferences.theme", "value": "dark"},
			{"path": "payment.credit_card", "value": "4111111111111111"},
			{"path": "notification_email", "value": "notify@example.com"},
		},
		"metadata": map[string]string{
			"authorization": "Bearer {{API_TOKEN}}",
		},
		"protoPaths": []string{"../../.."},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(res.JSON, "\n") {
		t.Fatal("json missing trailing newline")
	}
	if !strings.Contains(res.JSON, `"id": "{{USER_ID}}"`) {
		t.Fatalf("placeholder not restored:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"age": "{{AGE}}"`) {
		t.Fatalf("number placeholder not restored as string:\n%s", res.JSON)
	}
	if strings.Contains(res.JSON, "http://") || strings.Contains(res.JSON, "grpc://") {
		t.Fatalf("url leaked into json:\n%s", res.JSON)
	}

	plain := strings.NewReplacer(`"{{USER_ID}}"`, `"user-123"`, `"{{AGE}}"`, `30`).Replace(res.JSON)
	reg, err := registry.NewEphemeralFromVirtualFS(map[string][]byte{
		"demo.proto": []byte(fixtureDemoProto(t)),
	}, obs.NewLogger())
	if err != nil {
		t.Fatal(err)
	}
	md, err := reg.GetMethodDescriptor("demo.v1.UserService/CreateUser")
	if err != nil {
		t.Fatal(err)
	}
	msg := dynamicpb.NewMessage(md.Input())
	if err := protojson.Unmarshal([]byte(plain), msg); err != nil {
		t.Fatalf("protojson.Unmarshal converted json: %v\n%s", err, plain)
	}

	if !strings.Contains(res.ManifestText, "version: 1") {
		t.Fatalf("manifest:\n%s", res.ManifestText)
	}
	if !strings.Contains(res.ManifestText, "create-user.json") {
		t.Fatalf("manifest missing payload:\n%s", res.ManifestText)
	}
	if !strings.Contains(res.ManifestText, "demo.v1.UserService/CreateUser") {
		t.Fatalf("manifest missing rpc:\n%s", res.ManifestText)
	}
	if !strings.Contains(res.ManifestText, "../../..") {
		t.Fatalf("new manifest should include protoPaths:\n%s", res.ManifestText)
	}
	if !strings.Contains(res.ManifestText, "{{API_TOKEN}}") {
		t.Fatalf("new manifest should include metadata:\n%s", res.ManifestText)
	}

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, fixture.ManifestName), []byte(res.ManifestText), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.LoadManifest(dir); err != nil {
		t.Fatalf("LoadManifest: %v", err)
	}
}

func TestFixtureConvert_UnknownFieldDropped(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.not_a_field", "value": "x"},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("body=%s", w.Body.String())
	}
}

func TestFixtureConvert_OneofConflictDropped(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "notification_email", "value": "a@example.com"},
			{"path": "notification_sms", "value": "555"},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("body=%s", w.Body.String())
	}
}

func TestFixtureConvert_StreamingRejected(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/StreamUsers",
		"payload": "stream.json",
		"fields": []map[string]any{
			{"path": "page_size", "value": 2},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "unary") {
		t.Fatalf("body=%s", w.Body.String())
	}
}

func TestFixtureConvert_ExistingManifestPreservesComments(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	existing := `version: 1
# keep this comment
protoPaths:
  - ../../..
metadata:
  authorization: "Bearer {{OLD}}"
fixtures:
  - payload: get-user.json
    rpc: demo.v1.UserService/GetUser
`
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.id", "value": "user-123"},
		},
		"protoPaths":   []string{"ignored"},
		"metadata":     map[string]string{"authorization": "Bearer {{NEW}}"},
		"manifestText": existing,
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.ManifestText, "keep this comment") {
		t.Fatalf("lost comment:\n%s", res.ManifestText)
	}
	if !strings.Contains(res.ManifestText, "{{OLD}}") || strings.Contains(res.ManifestText, "{{NEW}}") {
		t.Fatalf("metadata rewritten:\n%s", res.ManifestText)
	}
	if strings.Contains(res.ManifestText, "ignored") {
		t.Fatalf("protoPaths rewritten:\n%s", res.ManifestText)
	}
	if !strings.Contains(res.ManifestText, "get-user.json") || !strings.Contains(res.ManifestText, "create-user.json") {
		t.Fatalf("fixtures:\n%s", res.ManifestText)
	}
}

func TestFixtureConvert_SecretCanaryNotLogged(t *testing.T) {
	var logBuf bytes.Buffer
	state := NewState(zerolog.New(&logBuf))
	router := state.NewRouter()
	loadFixtureDemo(t, router)
	const canary = "CANARY_SECRET_do_not_log"
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.id", "value": canary},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if bytes.Contains(logBuf.Bytes(), []byte(canary)) {
		t.Fatalf("canary appeared in logs: %s", logBuf.Bytes())
	}
}

func TestFixtureConvert_BytesAndRepeatedPlaceholdersRestored(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.avatar", "value": "{{AVATAR}}"},
			{"path": "roles", "value": "{{ROLES}}"},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"avatar": "{{AVATAR}}"`) {
		t.Fatalf("bytes placeholder not restored:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"roles": "{{ROLES}}"`) {
		t.Fatalf("repeated placeholder omitted:\n%s", res.JSON)
	}
}

func TestFixtureConvert_NestedUnknownInObjectValueDropped(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user", "value": map[string]any{"id": "123", "not_a_field": "lost"}},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("body=%s", w.Body.String())
	}

	wJSON := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user", "value": `{"id":"123","not_a_field":"lost"}`},
		},
	})
	if wJSON.Code != http.StatusBadRequest {
		t.Fatalf("json-string status=%d body=%s", wJSON.Code, wJSON.Body.String())
	}
	if !strings.Contains(wJSON.Body.String(), "field would be dropped") {
		t.Fatalf("json-string body=%s", wJSON.Body.String())
	}
}

func TestFixtureConvert_OneofConflictScopedToInstance(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.test;
message Contact {
  oneof kind {
    string email = 1;
    string phone = 2;
  }
}
message Batch {
  repeated Contact items = 1;
}
service BatchService {
  rpc Send(Batch) returns (Batch);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "batch.proto", proto)

	ok := postConvert(t, router, map[string]any{
		"rpc":     "convert.test.BatchService/Send",
		"payload": "batch.json",
		"fields": []map[string]any{
			{"path": "items[0].email", "value": "a@example.com"},
			{"path": "items[1].phone", "value": "555"},
		},
	})
	if ok.Code != http.StatusOK {
		t.Fatalf("distinct instances status=%d body=%s", ok.Code, ok.Body.String())
	}

	conflict := postConvert(t, router, map[string]any{
		"rpc":     "convert.test.BatchService/Send",
		"payload": "batch.json",
		"fields": []map[string]any{
			{"path": "items[0].email", "value": "a@example.com"},
			{"path": "items[0].phone", "value": "555"},
		},
	})
	if conflict.Code != http.StatusBadRequest {
		t.Fatalf("same instance status=%d body=%s", conflict.Code, conflict.Body.String())
	}
	if !strings.Contains(conflict.Body.String(), "field would be dropped") {
		t.Fatalf("same instance body=%s", conflict.Body.String())
	}
}

func TestFixtureConvert_NestedOneofPathsDropped(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.test;
message Addr { string city = 1; }
message Person {
  oneof loc {
    Addr home = 1;
    Addr work = 2;
  }
}
service People {
  rpc Put(Person) returns (Person);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "person.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.test.People/Put",
		"payload": "person.json",
		"fields": []map[string]any{
			{"path": "home.city", "value": "SF"},
			{"path": "work.city", "value": "NY"},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("body=%s", w.Body.String())
	}
}

func TestFixtureConvert_RepeatedArrayPlaceholdersRestored(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "roles", "value": []any{"{{ROLE}}"}},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("array status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"{{ROLE}}"`) {
		t.Fatalf("array element placeholder lost:\n%s", res.JSON)
	}

	wJSON := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "roles", "value": `["{{ROLE}}"]`},
		},
	})
	if wJSON.Code != http.StatusOK {
		t.Fatalf("json-array status=%d body=%s", wJSON.Code, wJSON.Body.String())
	}
	var resJSON convertRes
	if err := json.Unmarshal(wJSON.Body.Bytes(), &resJSON); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(resJSON.JSON, `"{{ROLE}}"`) {
		t.Fatalf("json-array element placeholder lost:\n%s", resJSON.JSON)
	}
}

func TestFixtureConvert_MessagePlaceholderRejected(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user", "value": "{{USER}}"},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
}

func TestFixtureConvert_WKTComponentPlaceholderDropped(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.created_at.seconds", "value": "{{TS}}"},
			{"path": "user.created_at.nanos", "value": 0},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("seconds status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("seconds body=%s", w.Body.String())
	}

	ok := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user.created_at", "value": "{{TS}}"},
		},
	})
	if ok.Code != http.StatusOK {
		t.Fatalf("whole timestamp status=%d body=%s", ok.Code, ok.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(ok.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"createdAt": "{{TS}}"`) {
		t.Fatalf("timestamp placeholder not restored:\n%s", res.JSON)
	}
}

func TestFixtureConvert_WrapperAndFieldMaskPlaceholders(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.wkt;
import "google/protobuf/wrappers.proto";
import "google/protobuf/field_mask.proto";
message Req {
  google.protobuf.StringValue name = 1;
  google.protobuf.FieldMask mask = 2;
  google.protobuf.Int32Value count = 3;
}
service Svc {
  rpc Put(Req) returns (Req);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "wkt.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.wkt.Svc/Put",
		"payload": "wkt.json",
		"fields": []map[string]any{
			{"path": "name", "value": "{{NAME}}"},
			{"path": "mask", "value": "{{MASK}}"},
			{"path": "count", "value": "{{COUNT}}"},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"name": "{{NAME}}"`) {
		t.Fatalf("string wrapper:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"mask": "{{MASK}}"`) {
		t.Fatalf("field mask:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"count": "{{COUNT}}"`) {
		t.Fatalf("int wrapper:\n%s", res.JSON)
	}
}

func TestFixtureConvert_NestedRequestMessage(t *testing.T) {
	const proto = `syntax = "proto3";
package nest.v1;
message Wrapper {
  message Inner {
    string id = 1;
  }
}
message Reply { string id = 1; }
service NestService {
  rpc Echo(Wrapper.Inner) returns (Reply);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "nested.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "nest.v1.NestService/Echo",
		"payload": "echo.json",
		"fields": []map[string]any{
			{"path": "id", "value": "{{ID}}"},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"id": "{{ID}}"`) {
		t.Fatalf("nested request:\n%s", res.JSON)
	}
}

func TestFixtureConvert_PayloadPathTrimsBeforeValidate(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": " /tmp/create-user.json",
		"fields": []map[string]any{
			{"path": "user.id", "value": "x"},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "absolute") {
		t.Fatalf("body=%s", w.Body.String())
	}
}

func TestFixtureConvert_CanonicalWKTJSONAccepted(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.wktjson;
import "google/protobuf/any.proto";
import "google/protobuf/struct.proto";
message Payload { string id = 1; }
message Req {
  google.protobuf.Struct meta = 1;
  google.protobuf.Value extra = 2;
  google.protobuf.Any packed = 3;
}
service Svc {
  rpc Put(Req) returns (Req);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "wktjson.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.wktjson.Svc/Put",
		"payload": "wkt.json",
		"fields": []map[string]any{
			{"path": "meta", "value": map[string]any{"theme": "dark"}},
			{"path": "extra", "value": map[string]any{"nested": 1}},
			{"path": "packed", "value": map[string]any{
				"@type": "type.googleapis.com/convert.wktjson.Payload",
				"id":    "x",
			}},
		},
	})
	if strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("canonical WKT JSON treated as unknown fields: %s", w.Body.String())
	}
	ok := postConvert(t, router, map[string]any{
		"rpc":     "convert.wktjson.Svc/Put",
		"payload": "wkt.json",
		"fields": []map[string]any{
			{"path": "meta", "value": map[string]any{"theme": "dark", "fields": "keep", "stringValue": 2}},
			{"path": "extra", "value": map[string]any{"nested": 1, "stringValue": 3}},
		},
	})
	if ok.Code != http.StatusOK {
		t.Fatalf("struct/value status=%d body=%s", ok.Code, ok.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(ok.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(res.JSON), &payload); err != nil {
		t.Fatal(err)
	}
	meta, _ := payload["meta"].(map[string]any)
	if meta["theme"] != "dark" || meta["fields"] != "keep" {
		t.Fatalf("struct JSON rewritten:\n%s", res.JSON)
	}
	if _, ok := meta["stringValue"]; !ok {
		t.Fatalf("struct stringValue key dropped:\n%s", res.JSON)
	}
	extra, _ := payload["extra"].(map[string]any)
	if extra["nested"] != float64(1) {
		t.Fatalf("value nested rewritten:\n%s", res.JSON)
	}
	if extra["stringValue"] != float64(3) {
		t.Fatalf("value stringValue stringified:\n%s", res.JSON)
	}
}

func TestFixtureConvert_JSONLookingStringNotRewritten(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	w := postConvert(t, router, map[string]any{
		"rpc":     "demo.v1.UserService/CreateUser",
		"payload": "create-user.json",
		"fields": []map[string]any{
			{"path": "user", "value": map[string]any{"id": `{"keep":true}`}},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(res.JSON), &payload); err != nil {
		t.Fatal(err)
	}
	user, _ := payload["user"].(map[string]any)
	if user["id"] != `{"keep":true}` {
		t.Fatalf("json-looking string rewritten:\n%s", res.JSON)
	}
}

func TestFixtureConvert_NonStringMapPlaceholderRestored(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.maps;
message Req {
  map<int32, string> nums = 1;
  map<bool, string> flags = 2;
}
service Svc {
  rpc Put(Req) returns (Req);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "maps.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.maps.Svc/Put",
		"payload": "maps.json",
		"fields": []map[string]any{
			{"path": "nums", "value": "{{NUMS}}"},
			{"path": "flags", "value": "{{FLAGS}}"},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"nums": "{{NUMS}}"`) {
		t.Fatalf("int map placeholder:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"flags": "{{FLAGS}}"`) {
		t.Fatalf("bool map placeholder:\n%s", res.JSON)
	}
}

func TestFixtureConvert_ValueListStructPlaceholdersRestored(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.structpb;
import "google/protobuf/struct.proto";
message Req {
  google.protobuf.Value extra = 1;
  google.protobuf.ListValue items = 2;
  google.protobuf.Struct meta = 3;
}
service Svc {
  rpc Put(Req) returns (Req);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "structpb.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.structpb.Svc/Put",
		"payload": "struct.json",
		"fields": []map[string]any{
			{"path": "extra", "value": "{{EXTRA}}"},
			{"path": "items", "value": "{{ITEMS}}"},
			{"path": "meta", "value": "{{META}}"},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(res.JSON, `"extra": "{{EXTRA}}"`) {
		t.Fatalf("value placeholder:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"items": "{{ITEMS}}"`) {
		t.Fatalf("listvalue placeholder:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, `"meta": "{{META}}"`) {
		t.Fatalf("struct placeholder:\n%s", res.JSON)
	}
}

func TestFixtureConvert_ValueJSONStringParsed(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.valuejson;
import "google/protobuf/struct.proto";
message Req {
  google.protobuf.Value extra = 1;
}
service Svc {
  rpc Put(Req) returns (Req);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "valuejson.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.valuejson.Svc/Put",
		"payload": "value.json",
		"fields": []map[string]any{
			{"path": "extra", "value": `{"nested":1,"role":"{{ROLE}}"}`},
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(res.JSON), &payload); err != nil {
		t.Fatal(err)
	}
	extra, _ := payload["extra"].(map[string]any)
	if extra["nested"] != float64(1) {
		t.Fatalf("value object string not parsed:\n%s", res.JSON)
	}
	if extra["role"] != "{{ROLE}}" {
		t.Fatalf("nested value placeholder:\n%s", res.JSON)
	}

	arr := postConvert(t, router, map[string]any{
		"rpc":     "convert.valuejson.Svc/Put",
		"payload": "value.json",
		"fields": []map[string]any{
			{"path": "extra", "value": `[1,true]`},
		},
	})
	if arr.Code != http.StatusOK {
		t.Fatalf("array status=%d body=%s", arr.Code, arr.Body.String())
	}
	if err := json.Unmarshal(arr.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(res.JSON), &payload); err != nil {
		t.Fatal(err)
	}
	list, _ := payload["extra"].([]any)
	if len(list) != 2 || list[0] != float64(1) || list[1] != true {
		t.Fatalf("value array string not parsed:\n%s", res.JSON)
	}
}

func TestFixtureConvert_MapTimestampPlaceholderDropped(t *testing.T) {
	const proto = `syntax = "proto3";
package convert.tmap;
import "google/protobuf/timestamp.proto";
message Req {
  map<string, google.protobuf.Timestamp> events = 1;
}
service Svc {
  rpc Put(Req) returns (Req);
}
`
	router := newTestRouter(t)
	loadConvertProto(t, router, "tmap.proto", proto)
	w := postConvert(t, router, map[string]any{
		"rpc":     "convert.tmap.Svc/Put",
		"payload": "events.json",
		"fields": []map[string]any{
			{"path": "events", "value": map[string]any{
				"created": map[string]any{"seconds": "{{TS}}", "nanos": 0},
			}},
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("placeholder status=%d body=%s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "field would be dropped") {
		t.Fatalf("placeholder body=%s", w.Body.String())
	}

	ok := postConvert(t, router, map[string]any{
		"rpc":     "convert.tmap.Svc/Put",
		"payload": "events.json",
		"fields": []map[string]any{
			{"path": "events", "value": map[string]any{
				"created": map[string]any{"seconds": 1577836800, "nanos": 0},
			}},
		},
	})
	if ok.Code != http.StatusOK {
		t.Fatalf("canonical map timestamp status=%d body=%s", ok.Code, ok.Body.String())
	}
	var res convertRes
	if err := json.Unmarshal(ok.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(res.JSON, `"seconds"`) || strings.Contains(res.JSON, "0001-01-01") {
		t.Fatalf("map timestamp not encoded:\n%s", res.JSON)
	}
	if !strings.Contains(res.JSON, "2020-01-01T00:00:00") {
		t.Fatalf("map timestamp missing RFC3339:\n%s", res.JSON)
	}
}

func TestFixtureConvert_DoesNotBreakEncode(t *testing.T) {
	router := newTestRouter(t)
	loadFixtureDemo(t, router)
	encodeBody, _ := json.Marshal(map[string]any{
		"messageType": "demo.v1.CreateUserRequest",
		"fields": []map[string]any{
			{"path": "user.id", "value": "req-1"},
		},
	})
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/encode", bytes.NewReader(encodeBody))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("encode status=%d body=%s", w.Code, w.Body.String())
	}
}
