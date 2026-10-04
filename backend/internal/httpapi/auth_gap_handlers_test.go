package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/config"
)

const userBGlobalMarker = "USER_B_GLOBAL_MARKER"
const colBProtoMarker = "COL_B_PROTO_MARKER"

func TestValidateProtos_Unauthenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/validate", nil,
		map[string][]byte{"test.proto": minimalValidProto()}, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestValidateProtos_OwnCollection_Happy(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "val-own-a")
	colA := seedCollection(ctx, pool, userA, "Val Col A")
	seedCollectionProto(ctx, pool, colA, "col.proto", string(minimalValidProto()))
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/validate",
		map[string]string{"collectionId": colA.String()},
		map[string][]byte{"test.proto": minimalValidProto()}, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if isValid, _ := resp["isValid"].(bool); !isValid {
		t.Fatalf("expected isValid true, got %v body=%s", resp["isValid"], w.Body.String())
	}
}

func TestValidateProtos_CrossUserCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "val-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "val-x-b")
	colB := seedCollection(ctx, pool, userB, "Val Col B")
	seedCollectionProto(ctx, pool, colB, "secret.proto", fmt.Sprintf(`syntax = "proto3"; message S { string %s = 1; }`, colBProtoMarker))
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/validate",
		map[string]string{"collectionId": colB.String()},
		map[string][]byte{"test.proto": minimalValidProto()}, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestValidateProtos_GlobalProtosNotLeaked(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "val-leak-a")
	userB := seedUser(ctx, pool, "google-oauth2", "val-leak-b")
	seedGlobalProtoContent(ctx, pool, userB, "b_secret.proto", fmt.Sprintf(`syntax = "proto3";
package test;
message SecretB { string %s = 1; }`, userBGlobalMarker))
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	upload := []byte(`syntax = "proto3";
package test;
message TestMsg { SecretB secret = 1; }`)
	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/validate", nil,
		map[string][]byte{"test.proto": upload}, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if isValid, _ := resp["isValid"].(bool); isValid {
		t.Fatal("expected validation to fail without user B global proto")
	}
	if containsSubstring(w.Body.String(), userBGlobalMarker) {
		t.Fatal("response must not leak user B global proto content")
	}
}

func TestValidateProtos_OwnGlobalSeeded(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "val-global-a")
	seedGlobalProtoContent(ctx, pool, userA, "extra.proto", string(minimalValidProto()))
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/validate", nil,
		map[string][]byte{"test.proto": minimalValidProto()}, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if isValid, _ := resp["isValid"].(bool); !isValid {
		t.Fatalf("expected isValid true with own global seeded, body=%s", w.Body.String())
	}
	fvs, _ := resp["fileValidations"].([]interface{})
	if len(fvs) < 2 {
		t.Fatalf("expected uploaded file plus seeded global in validations, got %d", len(fvs))
	}
}

func TestRunRequest_CrossUserCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "run-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "run-x-b")
	colB := seedCollection(ctx, pool, userB, "Run Col B")
	reqB := seedRequest(ctx, pool, colB, "Run Req B")
	seedCollectionProto(ctx, pool, colB, "secret.proto", colBProtoMarker)
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"method":"GET","url":"http://localhost/api/demo/users/list","collectionId":"%s","requestId":"%s"}`,
		colB.String(), reqB.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/run", body, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d body=%s", w.Code, w.Body.String())
	}
	if !lastResponseIsNull(ctx, pool, reqB) {
		t.Fatal("cross-user run must not persist last_response")
	}
}

func TestRunRequest_OwnCollection_DemoURL(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "run-own-a")
	colA := seedCollection(ctx, pool, userA, "Run Col A")
	reqA := seedRequest(ctx, pool, colA, "Run Req A")
	seedCollectionProto(ctx, pool, colA, demoProtoFilename, demoProtoContent)
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"method":"GET","url":"http://localhost/api/demo/users/list","collectionId":"%s","requestId":"%s","responseType":"demo.v1.ListUsersResponse"}`,
		colA.String(), reqA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/run", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	assertLastResponse(t, ctx, pool, reqA, "")
}

func TestRunDemoClientStream_OwnCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "demo-cs-a")
	colA := seedCollection(ctx, pool, userA, "Demo CS Col A")
	seedCollectionProto(ctx, pool, colA, demoProtoFilename, demoProtoContent)
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"fullMethod":"/demo.v1.UserService/BatchCreateUsers","collectionId":"%s","messages":[[{"path":"user.id","value":"a-1"}],[{"path":"user.id","value":"b-2"}]]}`,
		colA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/demo/grpc/client-stream", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("json: %v", err)
	}
	decoded, _ := resp["decoded"].(string)
	if !strings.Contains(decoded, "a-1") || !strings.Contains(decoded, "b-2") {
		t.Fatalf("decoded missing ids: %s", decoded)
	}
}

func TestRunDemoServerStream_OwnCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "demo-ss-a")
	colA := seedCollection(ctx, pool, userA, "Demo SS Col A")
	seedCollectionProto(ctx, pool, colA, demoProtoFilename, demoProtoContent)
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"method":"POST","url":"http://demo.local/demo.v1.UserService/StreamUsers","collectionId":"%s","protoMessage":"demo.v1.ListUsersRequest","body":[{"path":"page_size","value":2}]}`,
		colA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/demo/grpc/server-stream", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("json: %v", err)
	}
	chunks, _ := resp["chunks"].([]any)
	if len(chunks) != 2 {
		t.Fatalf("expected 2 chunks, got %d", len(chunks))
	}
}

func TestRunDemoBidiChunk_OwnCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "demo-bidi-a")
	colA := seedCollection(ctx, pool, userA, "Demo Bidi Col A")
	seedCollectionProto(ctx, pool, colA, demoProtoFilename, demoProtoContent)
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"fullMethod":"/demo.v1.UserService/WatchUser","collectionId":"%s","body":[{"path":"user_id","value":"watch-1"},{"path":"action","value":"subscribe"}],"sequence":0}`,
		colA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/demo/grpc/bidi-chunk", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("json: %v", err)
	}
	chunk, _ := resp["chunkBase64"].(string)
	if chunk == "" {
		t.Fatal("expected chunkBase64")
	}
}

func TestRunRequest_OwnCollection_LegacyOwnerSub(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "run-legacy-a")
	colA := seedLegacySubCollection(ctx, pool, userA, "Legacy Run Col")
	reqA := seedRequest(ctx, pool, colA, "Legacy Run Req")
	seedCollectionProto(ctx, pool, colA, demoProtoFilename, demoProtoContent)
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, true)

	body := []byte(fmt.Sprintf(`{"method":"GET","url":"http://localhost/api/demo/users/list","collectionId":"%s","requestId":"%s","responseType":"demo.v1.ListUsersResponse"}`,
		colA.String(), reqA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/run", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	assertLastResponse(t, ctx, pool, reqA, "")
}

func TestRunRequest_Unauthenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	body := []byte(`{"method":"GET","url":"http://localhost/api/demo/users/list","collectionId":"` + uuid.New().String() + `"}`)
	w := doAPIRequest(r, http.MethodPost, "/api/run", body, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestSaveLastResponse_Happy(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-lr-a")
	colA := seedCollection(ctx, pool, userA, "LR Col A")
	reqA := seedRequest(ctx, pool, colA, "LR Req A")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	path := fmt.Sprintf("/api/collections/%s/requests/%s/last-response", colA.String(), reqA.String())
	body := []byte(`{"status":200,"headers":{},"decoded":"ok","raw":"raw"}`)
	w := doAPIRequest(r, http.MethodPost, path, body, cookieA)
	if w.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d body=%s", w.Code, w.Body.String())
	}
	assertLastResponse(t, ctx, pool, reqA, "ok")
}

func TestSaveLastResponse_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-lr-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "save-lr-x-b")
	colA := seedCollection(ctx, pool, userA, "LR Col A")
	reqA := seedRequest(ctx, pool, colA, "LR Req A")
	r := newIntegrationTestRouter(pool)
	cookieB := sessionCookieForUser(r, userB.ID, userB.Sub, false)

	path := fmt.Sprintf("/api/collections/%s/requests/%s/last-response", colA.String(), reqA.String())
	body := []byte(`{"status":200,"headers":{},"decoded":"hacked","raw":"raw"}`)
	w := doAPIRequest(r, http.MethodPost, path, body, cookieB)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
	if !lastResponseIsNull(ctx, pool, reqA) {
		t.Fatal("cross-user saveLastResponse must not update last_response")
	}
}

func TestSaveLastResponse_LegacyOwnerSub(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-lr-leg-a")
	colA := seedLegacySubCollection(ctx, pool, userA, "Legacy LR Col")
	reqA := seedRequest(ctx, pool, colA, "Legacy LR Req")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, true)

	path := fmt.Sprintf("/api/collections/%s/requests/%s/last-response", colA.String(), reqA.String())
	body := []byte(`{"status":200,"headers":{},"decoded":"legacy-ok","raw":"raw"}`)
	w := doAPIRequest(r, http.MethodPost, path, body, cookieA)
	if w.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d body=%s", w.Code, w.Body.String())
	}
	assertLastResponse(t, ctx, pool, reqA, "legacy-ok")
}

func TestSaveLastResponse_Unauthenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-lr-unauth-a")
	colA := seedCollection(ctx, pool, userA, "LR Col")
	reqA := seedRequest(ctx, pool, colA, "LR Req")
	r := newIntegrationTestRouter(pool)

	path := fmt.Sprintf("/api/collections/%s/requests/%s/last-response", colA.String(), reqA.String())
	w := doAPIRequest(r, http.MethodPost, path, []byte(`{"status":200}`), nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestRegisterProtosFromUpload_Happy(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "upload-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/register/upload", nil,
		map[string][]byte{"upload.proto": minimalValidProto()}, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var ownerID *uuid.UUID
	err := pool.QueryRow(ctx, `SELECT owner_id FROM protobufs WHERE name='upload.proto' AND deleted_at IS NULL`).Scan(&ownerID)
	if err != nil {
		t.Fatalf("expected uploaded proto row: %v", err)
	}
	if ownerID == nil || *ownerID != userA.ID {
		t.Fatalf("expected owner_id %s, got %v", userA.ID, ownerID)
	}
}

func TestRegisterProtosFromUpload_NotVisibleToOtherUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "upload-vis-a")
	userB := seedUser(ctx, pool, "google-oauth2", "upload-vis-b")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	cookieB := sessionCookieForUser(r, userB.ID, userB.Sub, false)

	_ = doMultipartRequest(r, http.MethodPost, "/api/protobufs/register/upload", nil,
		map[string][]byte{"upload.proto": minimalValidProto()}, cookieA)
	w := doAPIRequest(r, http.MethodGet, "/api/protobufs", nil, cookieB)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
	if containsSubstring(w.Body.String(), "upload.proto") {
		t.Fatalf("user B must not see user A uploaded proto: %s", w.Body.String())
	}
}

func TestRegisterProtosFromUpload_DedupeSameContent(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "upload-dedupe-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	files := map[string][]byte{"upload.proto": minimalValidProto()}

	w1 := doMultipartRequest(r, http.MethodPost, "/api/protobufs/register/upload", nil, files, cookieA)
	w2 := doMultipartRequest(r, http.MethodPost, "/api/protobufs/register/upload", nil, files, cookieA)
	if w1.Code != http.StatusOK || w2.Code != http.StatusOK {
		t.Fatalf("expected 200 on both uploads, got %d and %d", w1.Code, w2.Code)
	}
	var count int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM protobufs WHERE name='upload.proto' AND owner_id=$1 AND deleted_at IS NULL`, userA.ID).Scan(&count)
	if count != 1 {
		t.Fatalf("expected 1 active row after dedupe, got %d", count)
	}
}

func TestRegisterProtosFromUpload_NoNullOwnerRows(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "upload-null-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	_ = doMultipartRequest(r, http.MethodPost, "/api/protobufs/register/upload", nil,
		map[string][]byte{"upload.proto": minimalValidProto()}, cookieA)
	var nullCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM protobufs WHERE name='upload.proto' AND owner_id IS NULL`).Scan(&nullCount)
	if nullCount != 0 {
		t.Fatalf("expected no null owner_id rows, got %d", nullCount)
	}
}

func TestRegisterProtosFromUpload_Unauthenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doMultipartRequest(r, http.MethodPost, "/api/protobufs/register/upload", nil,
		map[string][]byte{"upload.proto": minimalValidProto()}, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestSaveRequest_CreateCollectionAndRequest_Happy(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-req-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"collection":{"name":"New Col"},"request":{"name":"R1","verb":"GET","url":"https://example.com"}}`)
	w := doAPIRequest(r, http.MethodPost, "/api/save-request", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	col, _ := resp["collection"].(map[string]interface{})
	colIDStr, _ := col["id"].(string)
	colID, err := uuid.Parse(colIDStr)
	if err != nil {
		t.Fatal(err)
	}
	var ownerID *uuid.UUID
	var ownerSub string
	_ = pool.QueryRow(ctx, `SELECT owner_id, owner_sub FROM collections WHERE id=$1`, colID).Scan(&ownerID, &ownerSub)
	if ownerID == nil || *ownerID != userA.ID {
		t.Fatalf("expected owner_id %s, got %v", userA.ID, ownerID)
	}
	if ownerSub != userA.Sub {
		t.Fatalf("expected owner_sub %q, got %q", userA.Sub, ownerSub)
	}
}

func TestSaveRequest_ExistingCollectionByID(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-req-id-a")
	colA := seedCollection(ctx, pool, userA, "Existing Col")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"collection":{"id":"%s"},"request":{"name":"R1","verb":"GET","url":"https://example.com"}}`, colA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/save-request", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestSaveRequest_CrossUserCollectionByID(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-req-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "save-req-x-b")
	colA := seedCollection(ctx, pool, userA, "A Col")
	r := newIntegrationTestRouter(pool)
	cookieB := sessionCookieForUser(r, userB.ID, userB.Sub, false)

	body := []byte(fmt.Sprintf(`{"collection":{"id":"%s"},"request":{"name":"R1","verb":"GET","url":"https://example.com"}}`, colA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/save-request", body, cookieB)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestSaveRequest_LegacyOwnerSubCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "save-req-leg-a")
	seedLegacySubCollection(ctx, pool, userA, "Legacy Save Col")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"collection":{"name":"Legacy Save Col"},"request":{"name":"R1","verb":"GET","url":"https://example.com"}}`)
	w := doAPIRequest(r, http.MethodPost, "/api/save-request", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestSaveRequest_Unauthenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	body := []byte(`{"collection":{"name":"New Col"},"request":{"name":"R1","verb":"GET","url":"https://example.com"}}`)
	w := doAPIRequest(r, http.MethodPost, "/api/save-request", body, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestCheckCollectionProtobufs_OwnGlobalsOnly(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "check-a")
	userB := seedUser(ctx, pool, "google-oauth2", "check-b")
	colA := seedCollection(ctx, pool, userA, "Check Col A")
	seedGlobalProtoContent(ctx, pool, userA, "a_common.proto", `syntax = "proto3"; message GA {}`)
	seedGlobalProtoContent(ctx, pool, userB, "b_secret.proto", `syntax = "proto3"; message GB {}`)
	seedCollectionProto(ctx, pool, colA, "local.proto", string(minimalValidProto()))
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colA.String()+"/protobufs/check", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	if containsSubstring(w.Body.String(), "b_secret.proto") {
		t.Fatalf("must not reference user B global proto: %s", w.Body.String())
	}
}

func TestCheckCollectionProtobufs_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "check-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "check-x-b")
	colB := seedCollection(ctx, pool, userB, "Check Col B")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colB.String()+"/protobufs/check", nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
}

const userAOnlyFQN = "usera.UserAMsg"
const userBOnlyFQN = "userb.UserBMsg"
const colOnlyFQN = "colscope.ColOnlyMsg"

func userAGlobalProto() string {
	return `syntax = "proto3";
package usera;
message UserAMsg { string id = 1; }`
}

func userBGlobalProto() string {
	return `syntax = "proto3";
package userb;
message UserBMsg { string id = 1; }`
}

func collectionOnlyProto() string {
	return `syntax = "proto3";
package colscope;
message ColOnlyMsg { string id = 1; }`
}

func responseContainsFQN(body, fqn string) bool {
	var messages []map[string]interface{}
	if err := json.Unmarshal([]byte(body), &messages); err == nil {
		for _, m := range messages {
			if fq, _ := m["fqName"].(string); fq == fqn {
				return true
			}
		}
	}
	var strList []string
	if err := json.Unmarshal([]byte(body), &strList); err == nil {
		for _, s := range strList {
			if s == fqn {
				return true
			}
		}
	}
	return containsSubstring(body, fqn)
}

func TestListMessages_OnlyOwnGlobals(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "list-msg-a")
	userB := seedUser(ctx, pool, "google-oauth2", "list-msg-b")
	seedGlobalProtoContent(ctx, pool, userA, "a_global.proto", userAGlobalProto())
	seedGlobalProtoContent(ctx, pool, userB, "b_global.proto", userBGlobalProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/registry/messages", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	if !responseContainsFQN(w.Body.String(), userAOnlyFQN) {
		t.Fatalf("expected %q in list, body=%s", userAOnlyFQN, w.Body.String())
	}
	if responseContainsFQN(w.Body.String(), userBOnlyFQN) {
		t.Fatalf("must not include user B global type, body=%s", w.Body.String())
	}
}

func TestListMessages_CrossTenantAfterReload(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "list-reload-a")
	userB := seedUser(ctx, pool, "google-oauth2", "list-reload-b")
	seedGlobalProtoContent(ctx, pool, userA, "a_global.proto", userAGlobalProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	cookieB := sessionCookieForUser(r, userB.ID, userB.Sub, false)

	upload := doMultipartRequest(r, http.MethodPost, "/api/protobufs/register",
		nil, map[string][]byte{"b_upload.proto": []byte(userBGlobalProto())}, cookieB)
	if upload.Code != http.StatusOK {
		t.Fatalf("user B upload expected 200, got %d body=%s", upload.Code, upload.Body.String())
	}

	w := doAPIRequest(r, http.MethodGet, "/api/registry/messages", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	if responseContainsFQN(w.Body.String(), userBOnlyFQN) {
		t.Fatalf("user A must not see user B types after B upload, body=%s", w.Body.String())
	}
}

func TestGetMessageFields_CrossUserCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "fields-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "fields-x-b")
	colB := seedCollection(ctx, pool, userB, "Fields Col B")
	seedCollectionProto(ctx, pool, colB, "col.proto", collectionOnlyProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	path := fmt.Sprintf("/api/registry/messages/%s/fields?collectionId=%s", colOnlyFQN, colB.String())
	w := doAPIRequest(r, http.MethodGet, path, nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestEncodeBody_OwnGlobal(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "enc-own-a")
	seedGlobalProtoContent(ctx, pool, userA, "a_global.proto", userAGlobalProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"messageType":"%s","fields":[{"path":"id","value":"abc"}]}`, userAOnlyFQN))
	w := doAPIRequest(r, http.MethodPost, "/api/encode", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestEncodeBody_CrossTenantType(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "enc-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "enc-x-b")
	seedGlobalProtoContent(ctx, pool, userA, "a_global.proto", userAGlobalProto())
	seedGlobalProtoContent(ctx, pool, userB, "b_global.proto", userBGlobalProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"messageType":"%s","fields":[{"path":"id","value":"abc"}]}`, userBOnlyFQN))
	w := doAPIRequest(r, http.MethodPost, "/api/encode", body, cookieA)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestEncodeBody_WithCollectionId(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "enc-col-a")
	colA := seedCollection(ctx, pool, userA, "Enc Col A")
	seedCollectionProto(ctx, pool, colA, "col.proto", collectionOnlyProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(fmt.Sprintf(`{"messageType":"%s","collectionId":"%s","fields":[{"path":"id","value":"abc"}]}`, colOnlyFQN, colA.String()))
	w := doAPIRequest(r, http.MethodPost, "/api/encode", body, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestCollectionMessages_NoForeignGlobals(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "col-msg-a")
	userB := seedUser(ctx, pool, "google-oauth2", "col-msg-b")
	colA := seedCollection(ctx, pool, userA, "Col Msg A")
	seedCollectionProto(ctx, pool, colA, "col.proto", collectionOnlyProto())
	seedGlobalProtoContent(ctx, pool, userB, "b_global.proto", userBGlobalProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colA.String()+"/messages", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	if !responseContainsFQN(w.Body.String(), colOnlyFQN) {
		t.Fatalf("expected collection type %q, body=%s", colOnlyFQN, w.Body.String())
	}
	if responseContainsFQN(w.Body.String(), userBOnlyFQN) {
		t.Fatalf("must not include user B global type, body=%s", w.Body.String())
	}
}

func TestRegisterProtos_PathMode_ProdBlocked(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "path-prod-a")
	r := newIntegrationTestRouterWithConfig(pool, &config.Config{Mode: "release"})
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"path":"/tmp/protos"}`)
	w := doAPIRequest(r, http.MethodPost, "/api/protobufs/register", body, cookieA)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d body=%s", w.Code, w.Body.String())
	}
}

func collectionRPCProto() string {
	return `syntax = "proto3";
package colrpc;
message Req { string id = 1; }
message Resp { string id = 1; }
service ColSvc {
  rpc DoIt(Req) returns (Resp);
}`
}

func TestListCollectionRPCMethods_OwnCollection(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "rpc-own-a")
	colA := seedCollection(ctx, pool, userA, "RPC Col A")
	seedCollectionProto(ctx, pool, colA, "svc.proto", collectionRPCProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colA.String()+"/rpc-methods", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	if !containsSubstring(w.Body.String(), "DoIt") {
		t.Fatalf("expected ColSvc/DoIt in response, body=%s", w.Body.String())
	}
}

func TestListCollectionRPCMethods_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "rpc-x-a")
	userB := seedUser(ctx, pool, "google-oauth2", "rpc-x-b")
	colB := seedCollection(ctx, pool, userB, "RPC Col B")
	seedCollectionProto(ctx, pool, colB, "svc.proto", collectionRPCProto())
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colB.String()+"/rpc-methods", nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d body=%s", w.Code, w.Body.String())
	}
}
