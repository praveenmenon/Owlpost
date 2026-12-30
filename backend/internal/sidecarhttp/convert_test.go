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
	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"batch.proto": proto},
	})
	wLoad := httptest.NewRecorder()
	reqLoad := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	reqLoad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLoad, reqLoad)
	if wLoad.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", wLoad.Code, wLoad.Body.String())
	}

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
