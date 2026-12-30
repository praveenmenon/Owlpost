package sidecarhttp

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"net/http"
	"net/http/httptest"

	"github.com/praveenmenon/Owlpost/backend/internal/obs"
)

const sidecarTestProto = `syntax = "proto3";

package sidecar.test;

import "google/protobuf/timestamp.proto";

enum Status {
  STATUS_UNSPECIFIED = 0;
  STATUS_ACTIVE = 1;
}

message Event {
  oneof payload {
    string text = 1;
    int32 code = 2;
  }
  Status status = 3;
  google.protobuf.Timestamp occurred_at = 4;
}

message SampleRequest {
  string id = 1;
  Event event = 2;
}

message SampleResponse {
  string id = 1;
}

service SampleService {
  rpc Create(SampleRequest) returns (SampleResponse);
}
`

func newTestRouter(t *testing.T) http.Handler {
	t.Helper()
	state := NewState(obs.NewLogger())
	return state.NewRouter()
}

func TestSidecarHTTP_LoadWithDuplicateProtoFiles(t *testing.T) {
	router := newTestRouter(t)

	common := "syntax = \"proto3\";\npackage common;\nmessage HealthCheckDetail { string status = 1; }\n"
	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{
			// Same file at two paths (global flat + collection tree):
			// the load must succeed instead of failing on duplicate symbols.
			"common.proto":                common,
			"proto/common/common.proto":   common,
			"proto/rpctest/rpctest.proto": "syntax = \"proto3\";\npackage rpctest;\nimport \"common/common.proto\";\nservice RpcTestService { rpc Check(common.HealthCheckDetail) returns (common.HealthCheckDetail); }\n",
		},
	})
	wLoad := httptest.NewRecorder()
	reqLoad := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	reqLoad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLoad, reqLoad)
	if wLoad.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", wLoad.Code, wLoad.Body.String())
	}

	wRPC := httptest.NewRecorder()
	router.ServeHTTP(wRPC, httptest.NewRequest(http.MethodGet, "/v1/rpc-methods", nil))
	if wRPC.Code != http.StatusOK {
		t.Fatalf("rpc-methods status=%d body=%s", wRPC.Code, wRPC.Body.String())
	}
	var rpcMethods []map[string]any
	if err := json.Unmarshal(wRPC.Body.Bytes(), &rpcMethods); err != nil {
		t.Fatalf("rpc-methods json: %v", err)
	}
	if len(rpcMethods) != 1 || rpcMethods[0]["fullMethod"] != "rpctest.RpcTestService/Check" {
		t.Fatalf("expected rpctest.RpcTestService/Check, got %v", rpcMethods)
	}
}

func TestSidecarHTTP_HealthAndRoundTrip(t *testing.T) {
	router := newTestRouter(t)

	wHealth := httptest.NewRecorder()
	reqHealth := httptest.NewRequest(http.MethodGet, "/v1/health", nil)
	router.ServeHTTP(wHealth, reqHealth)
	if wHealth.Code != http.StatusOK {
		t.Fatalf("health status=%d body=%s", wHealth.Code, wHealth.Body.String())
	}
	var health map[string]any
	if err := json.Unmarshal(wHealth.Body.Bytes(), &health); err != nil {
		t.Fatalf("health json: %v", err)
	}
	if health["ok"] != true {
		t.Fatalf("expected ok=true, got %v", health["ok"])
	}

	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"sidecar.proto": sidecarTestProto},
	})
	wLoad := httptest.NewRecorder()
	reqLoad := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	reqLoad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLoad, reqLoad)
	if wLoad.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", wLoad.Code, wLoad.Body.String())
	}

	wFields := httptest.NewRecorder()
	reqFields := httptest.NewRequest(http.MethodGet, "/v1/registry/messages/sidecar.test.SampleRequest/fields", nil)
	router.ServeHTTP(wFields, reqFields)
	if wFields.Code != http.StatusOK {
		t.Fatalf("fields status=%d body=%s", wFields.Code, wFields.Body.String())
	}
	var fields []map[string]any
	if err := json.Unmarshal(wFields.Body.Bytes(), &fields); err != nil {
		t.Fatalf("fields json: %v", err)
	}
	if len(fields) == 0 {
		t.Fatal("expected non-empty fields")
	}
	foundID := false
	for _, f := range fields {
		if f["path"] == "id" {
			foundID = true
			break
		}
	}
	if !foundID {
		t.Fatalf("expected id field in %v", fields)
	}

	wRPC := httptest.NewRecorder()
	reqRPC := httptest.NewRequest(http.MethodGet, "/v1/rpc-methods", nil)
	router.ServeHTTP(wRPC, reqRPC)
	if wRPC.Code != http.StatusOK {
		t.Fatalf("rpc-methods status=%d body=%s", wRPC.Code, wRPC.Body.String())
	}
	var rpcMethods []map[string]any
	if err := json.Unmarshal(wRPC.Body.Bytes(), &rpcMethods); err != nil {
		t.Fatalf("rpc-methods json: %v", err)
	}
	if len(rpcMethods) != 1 || rpcMethods[0]["fullMethod"] != "sidecar.test.SampleService/Create" {
		t.Fatalf("unexpected rpc methods: %v", rpcMethods)
	}

	encodeBody, _ := json.Marshal(map[string]any{
		"messageType": "sidecar.test.SampleRequest",
		"fields": []map[string]any{
			{"path": "id", "value": "req-1"},
			{"path": "event.text", "value": "hello"},
			{"path": "event.status", "value": "STATUS_ACTIVE"},
			{"path": "event.occurred_at.seconds", "value": 6},
			{"path": "event.occurred_at.nanos", "value": 7},
		},
	})
	wEnc := httptest.NewRecorder()
	reqEnc := httptest.NewRequest(http.MethodPost, "/v1/encode", bytes.NewReader(encodeBody))
	reqEnc.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wEnc, reqEnc)
	if wEnc.Code != http.StatusOK {
		t.Fatalf("encode status=%d body=%s", wEnc.Code, wEnc.Body.String())
	}
	var encRes map[string]any
	if err := json.Unmarshal(wEnc.Body.Bytes(), &encRes); err != nil {
		t.Fatalf("encode json: %v", err)
	}
	bodyB64, _ := encRes["bodyBase64"].(string)
	if bodyB64 == "" {
		t.Fatalf("missing bodyBase64: %v", encRes)
	}

	decodeBody, _ := json.Marshal(map[string]any{
		"responseType": "sidecar.test.SampleRequest",
		"status":       200,
		"bodyBase64":   bodyB64,
	})
	wDec := httptest.NewRecorder()
	reqDec := httptest.NewRequest(http.MethodPost, "/v1/decode", bytes.NewReader(decodeBody))
	reqDec.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wDec, reqDec)
	if wDec.Code != http.StatusOK {
		t.Fatalf("decode status=%d body=%s", wDec.Code, wDec.Body.String())
	}
	var decRes map[string]any
	if err := json.Unmarshal(wDec.Body.Bytes(), &decRes); err != nil {
		t.Fatalf("decode json: %v", err)
	}
	decoded, _ := decRes["decoded"].(string)
	if decoded == "" {
		t.Fatalf("empty decoded: %v", decRes)
	}
	if !strings.Contains(decoded, "req-1") {
		t.Fatalf("decoded missing id: %s", decoded)
	}
}

func TestSidecarHTTP_ValidateProtosDoesNotMutateLiveRegistry(t *testing.T) {
	router := newTestRouter(t)

	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"sidecar.proto": sidecarTestProto},
	})
	wLoad := httptest.NewRecorder()
	reqLoad := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	reqLoad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLoad, reqLoad)
	if wLoad.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", wLoad.Code, wLoad.Body.String())
	}

	wRPCBefore := httptest.NewRecorder()
	reqRPCBefore := httptest.NewRequest(http.MethodGet, "/v1/rpc-methods", nil)
	router.ServeHTTP(wRPCBefore, reqRPCBefore)
	if wRPCBefore.Code != http.StatusOK {
		t.Fatalf("rpc-methods before validate status=%d body=%s", wRPCBefore.Code, wRPCBefore.Body.String())
	}

	badValidateBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"bad.proto": `syntax = "proto3"; message Bad {`},
	})
	wBad := httptest.NewRecorder()
	reqBad := httptest.NewRequest(http.MethodPost, "/v1/protos/validate", bytes.NewReader(badValidateBody))
	reqBad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wBad, reqBad)
	if wBad.Code != http.StatusBadRequest {
		t.Fatalf("validate bad proto status=%d body=%s", wBad.Code, wBad.Body.String())
	}

	goodValidateBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"other.proto": `syntax = "proto3"; package other.v1; message Other { string id = 1; }`},
	})
	wGood := httptest.NewRecorder()
	reqGood := httptest.NewRequest(http.MethodPost, "/v1/protos/validate", bytes.NewReader(goodValidateBody))
	reqGood.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wGood, reqGood)
	if wGood.Code != http.StatusOK {
		t.Fatalf("validate good proto status=%d body=%s", wGood.Code, wGood.Body.String())
	}

	wRPCAfter := httptest.NewRecorder()
	reqRPCAfter := httptest.NewRequest(http.MethodGet, "/v1/rpc-methods", nil)
	router.ServeHTTP(wRPCAfter, reqRPCAfter)
	if wRPCAfter.Code != http.StatusOK {
		t.Fatalf("rpc-methods after validate status=%d body=%s", wRPCAfter.Code, wRPCAfter.Body.String())
	}
	if wRPCAfter.Body.String() != wRPCBefore.Body.String() {
		t.Fatalf("live registry changed after validate:\nbefore=%s\nafter=%s", wRPCBefore.Body.String(), wRPCAfter.Body.String())
	}
}

func TestSidecarHTTP_UnknownMessageFields(t *testing.T) {
	router := newTestRouter(t)

	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"sidecar.proto": sidecarTestProto},
	})
	wLoad := httptest.NewRecorder()
	reqLoad := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	reqLoad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLoad, reqLoad)
	if wLoad.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", wLoad.Code, wLoad.Body.String())
	}

	wFields := httptest.NewRecorder()
	reqFields := httptest.NewRequest(http.MethodGet, "/v1/registry/messages/demo.v1.CreateUserRequest/fields", nil)
	router.ServeHTTP(wFields, reqFields)
	if wFields.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown FQN, got %d body=%s", wFields.Code, wFields.Body.String())
	}
	if !strings.Contains(wFields.Body.String(), "demo.v1.CreateUserRequest") {
		t.Fatalf("expected FQN in error, got %s", wFields.Body.String())
	}
	if !strings.Contains(wFields.Body.String(), "not in the compiled protobuf registry") {
		t.Fatalf("expected compiled-registry error, got %s", wFields.Body.String())
	}

	wSchema := httptest.NewRecorder()
	reqSchema := httptest.NewRequest(http.MethodGet, "/v1/registry/messages/demo.v1.CreateUserRequest/schema", nil)
	router.ServeHTTP(wSchema, reqSchema)
	if wSchema.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown schema FQN, got %d body=%s", wSchema.Code, wSchema.Body.String())
	}
}

func TestSidecarHTTP_EncodeWithoutProtos(t *testing.T) {
	router := newTestRouter(t)
	body, _ := json.Marshal(map[string]any{
		"messageType": "sidecar.test.SampleRequest",
		"fields":      []map[string]any{{"path": "id", "value": "x"}},
	})
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/encode", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d body=%s", w.Code, w.Body.String())
	}
}

func loadDemoProtoForTest(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	protoPath := filepath.Join(filepath.Dir(file), "..", "demo", "testdata", "demo.proto")
	content, err := os.ReadFile(protoPath)
	if err != nil {
		t.Fatalf("read demo.proto: %v", err)
	}
	return string(content)
}

func TestSidecarHTTP_DemoGrpcRequiresProtos(t *testing.T) {
	router := newTestRouter(t)

	streamBody, _ := json.Marshal(map[string]any{
		"method":       "POST",
		"url":          "http://demo.local/demo.v1.UserService/StreamUsers",
		"protoMessage": "demo.v1.ListUsersRequest",
		"body": []map[string]any{
			{"path": "page_size", "value": 2},
		},
	})
	wStream := httptest.NewRecorder()
	reqStream := httptest.NewRequest(http.MethodPost, "/v1/demo/grpc/server-stream", bytes.NewReader(streamBody))
	reqStream.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wStream, reqStream)
	if wStream.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 without protos, got %d body=%s", wStream.Code, wStream.Body.String())
	}
	if !strings.Contains(wStream.Body.String(), "no protos loaded") {
		t.Fatalf("expected no protos loaded error, got %s", wStream.Body.String())
	}
}

func TestSidecarHTTP_DemoRunAndRegistryMessages(t *testing.T) {
	router := newTestRouter(t)
	demoProto := loadDemoProtoForTest(t)

	loadBody, _ := json.Marshal(map[string]any{
		"files": map[string]string{"demo.proto": demoProto},
	})
	wLoad := httptest.NewRecorder()
	reqLoad := httptest.NewRequest(http.MethodPost, "/v1/protos/load", bytes.NewReader(loadBody))
	reqLoad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLoad, reqLoad)
	if wLoad.Code != http.StatusOK {
		t.Fatalf("protos/load status=%d body=%s", wLoad.Code, wLoad.Body.String())
	}

	wMsgs := httptest.NewRecorder()
	reqMsgs := httptest.NewRequest(http.MethodGet, "/v1/registry/messages", nil)
	router.ServeHTTP(wMsgs, reqMsgs)
	if wMsgs.Code != http.StatusOK {
		t.Fatalf("registry/messages status=%d body=%s", wMsgs.Code, wMsgs.Body.String())
	}
	var messages []map[string]any
	if err := json.Unmarshal(wMsgs.Body.Bytes(), &messages); err != nil {
		t.Fatalf("messages json: %v", err)
	}
	if len(messages) == 0 {
		t.Fatal("expected message types")
	}

	runBody, _ := json.Marshal(map[string]any{
		"method":       "GET",
		"url":          "/api/demo/users/user-123",
		"responseType": "demo.v1.GetUserResponse",
	})
	wRun := httptest.NewRecorder()
	reqRun := httptest.NewRequest(http.MethodPost, "/v1/demo/run", bytes.NewReader(runBody))
	reqRun.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wRun, reqRun)
	if wRun.Code != http.StatusOK {
		t.Fatalf("demo/run status=%d body=%s", wRun.Code, wRun.Body.String())
	}
	var runRes map[string]any
	if err := json.Unmarshal(wRun.Body.Bytes(), &runRes); err != nil {
		t.Fatalf("demo/run json: %v", err)
	}
	if runRes["status"].(float64) != 200 {
		t.Fatalf("unexpected status: %v", runRes["status"])
	}
	decoded, _ := runRes["decoded"].(string)
	if decoded == "" {
		t.Fatalf("empty decoded: %v", runRes)
	}

	wReject := httptest.NewRecorder()
	rejectBody, _ := json.Marshal(map[string]any{
		"method": "GET",
		"url":    "http://localhost:8080/api/collections",
	})
	reqReject := httptest.NewRequest(http.MethodPost, "/v1/demo/run", bytes.NewReader(rejectBody))
	reqReject.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wReject, reqReject)
	if wReject.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-demo url, got %d", wReject.Code)
	}

	streamBody, _ := json.Marshal(map[string]any{
		"method":       "POST",
		"url":          "http://demo.local/demo.v1.UserService/StreamUsers",
		"protoMessage": "demo.v1.ListUsersRequest",
		"body": []map[string]any{
			{"path": "page_size", "value": 2},
			{"path": "status_filter", "value": "USER_STATUS_ACTIVE"},
		},
	})
	wStream := httptest.NewRecorder()
	reqStream := httptest.NewRequest(http.MethodPost, "/v1/demo/grpc/server-stream", bytes.NewReader(streamBody))
	reqStream.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wStream, reqStream)
	if wStream.Code != http.StatusOK {
		t.Fatalf("demo/grpc/server-stream status=%d body=%s", wStream.Code, wStream.Body.String())
	}
	var streamRes map[string]any
	if err := json.Unmarshal(wStream.Body.Bytes(), &streamRes); err != nil {
		t.Fatalf("server-stream json: %v", err)
	}
	chunks, _ := streamRes["chunks"].([]any)
	if len(chunks) != 2 {
		t.Fatalf("expected 2 stream chunks, got %v", streamRes["chunks"])
	}
}
