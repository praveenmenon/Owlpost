package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestListCollections_OnlyOwnRows(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "list-a")
	userB := seedUser(ctx, pool, "google-oauth2", "list-b")
	colB := seedCollection(ctx, pool, userB, "B Collection")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
	var cols []map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &cols); err != nil {
		t.Fatal(err)
	}
	for _, c := range cols {
		if id, _ := c["id"].(string); id == colB.String() {
			t.Fatalf("user A should not see user B collection")
		}
	}
}

func TestListEnvironments_OnlyOwnRows(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "env-a")
	userB := seedUser(ctx, pool, "google-oauth2", "env-b")
	seedEnvironment(ctx, pool, userA, "prod", "secretA")
	seedEnvironment(ctx, pool, userB, "prod", "secretB")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/environments", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
	var envs []map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &envs); err != nil {
		t.Fatal(err)
	}
	if len(envs) != 1 {
		t.Fatalf("expected 1 environment, got %d", len(envs))
	}
	vars, _ := envs[0]["variables"].(map[string]interface{})
	if vars["api_key"] != "secretA" {
		t.Fatalf("expected secretA, got %v", vars["api_key"])
	}
}

func TestListGlobalProtobufs_OnlyOwnRows(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "proto-a")
	userB := seedUser(ctx, pool, "google-oauth2", "proto-b")
	seedGlobalProto(ctx, pool, userA, "a.proto")
	seedGlobalProto(ctx, pool, userB, "b.proto")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/protobufs", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	body := w.Body.String()
	if body == "" || body == "null" {
		t.Fatal("expected protobuf list body")
	}
	if containsSubstring(body, "b.proto") {
		t.Fatalf("user A should not see user B proto: %s", body)
	}
}

func TestListCollections_LegacyOwnerSub(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "legacy-a")
	legacyID := seedLegacySubCollection(ctx, pool, userA, "Legacy Collection")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
	var cols []map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &cols)
	found := false
	for _, c := range cols {
		if id, _ := c["id"].(string); id == legacyID.String() {
			found = true
		}
	}
	if !found {
		t.Fatal("legacy owner_sub collection should be visible")
	}
}

func TestGetCollection_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "get-a")
	userB := seedUser(ctx, pool, "google-oauth2", "get-b")
	colB := seedCollection(ctx, pool, userB, "B Only")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colB.String(), nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
}

func TestUpdateCollection_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "upd-a")
	userB := seedUser(ctx, pool, "google-oauth2", "upd-b")
	colB := seedCollection(ctx, pool, userB, "B Original")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"name":"Hacked","description":""}`)
	w := doAPIRequest(r, http.MethodPut, "/api/collections/"+colB.String(), body, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
	var name string
	_ = pool.QueryRow(ctx, `SELECT name FROM collections WHERE id=$1`, colB).Scan(&name)
	if name != "B Original" {
		t.Fatalf("collection should be unchanged, got name %q", name)
	}
}

func TestDeleteCollection_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "del-a")
	userB := seedUser(ctx, pool, "google-oauth2", "del-b")
	colB := seedCollection(ctx, pool, userB, "B Keep")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodDelete, "/api/collections/"+colB.String(), nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
	var exists bool
	_ = pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1)`, colB).Scan(&exists)
	if !exists {
		t.Fatal("B collection should still exist")
	}
}

func TestGetRequest_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "req-a")
	userB := seedUser(ctx, pool, "google-oauth2", "req-b")
	colB := seedCollection(ctx, pool, userB, "B Col")
	reqB := seedRequest(ctx, pool, colB, "B Request")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	path := fmt.Sprintf("/api/collections/%s/requests/%s", colB.String(), reqB.String())
	w := doAPIRequest(r, http.MethodGet, path, nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
}

func TestDeleteEnvironment_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "devenv-a")
	userB := seedUser(ctx, pool, "google-oauth2", "devenv-b")
	seedEnvironment(ctx, pool, userB, "shared-name", "secretB")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodDelete, "/api/environments/shared-name", nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
	var count int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM environments WHERE name='shared-name'`).Scan(&count)
	if count != 1 {
		t.Fatalf("B environment should remain, count=%d", count)
	}
}

func TestListCollectionProtobufs_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "listproto-a")
	userB := seedUser(ctx, pool, "google-oauth2", "listproto-b")
	colB := seedCollection(ctx, pool, userB, "B Proto Col")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections/"+colB.String()+"/protobufs", nil, cookieA)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
}

func TestDeleteGlobalProtobuf_CrossUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "delproto-a")
	userB := seedUser(ctx, pool, "google-oauth2", "delproto-b")
	seedGlobalProto(ctx, pool, userB, "b-only.proto")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodDelete, "/api/protobufs/b-only.proto", nil, cookieA)
	if w.Code == http.StatusUnauthorized {
		t.Fatal("should be authenticated but not delete B's proto")
	}
	var deleted bool
	_ = pool.QueryRow(ctx, `SELECT deleted_at IS NOT NULL FROM protobufs WHERE name='b-only.proto'`).Scan(&deleted)
	if deleted {
		t.Fatal("B proto should not be soft-deleted")
	}
}

func TestCreateCollection_Unauthenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodPost, "/api/collections", []byte(`{"name":"New"}`), nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestCreateCollection_Authenticated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "create-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodPost, "/api/collections", []byte(`{"name":"Created"}`), cookieA)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	idStr, _ := resp["id"].(string)
	colID, err := uuid.Parse(idStr)
	if err != nil {
		t.Fatal(err)
	}
	var ownerID uuid.UUID
	_ = pool.QueryRow(ctx, `SELECT owner_id FROM collections WHERE id=$1`, colID).Scan(&ownerID)
	if ownerID != userA.ID {
		t.Fatalf("expected owner_id %s, got %s", userA.ID, ownerID)
	}
}

func TestCreateEnvironment_StripsSecretKeys(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "secret-env-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"name":"prod","variables":{"BASE_URL":"https://api.example.com","API_KEY":"top-secret"},"secretKeys":["API_KEY"],"variableMeta":{"API_KEY":{"isSecret":true}}}`)
	w := doAPIRequest(r, http.MethodPost, "/api/environments", body, cookieA)
	if w.Code != http.StatusCreated && w.Code != http.StatusOK {
		t.Fatalf("create env with secrets: expected success, got %d body=%s", w.Code, w.Body.String())
	}

	var varsJSON []byte
	var secretKeysJSON []byte
	err := pool.QueryRow(ctx, `SELECT variables, secret_keys FROM environments WHERE owner_id=$1 AND name=$2`, userA.ID, "prod").Scan(&varsJSON, &secretKeysJSON)
	if err != nil {
		t.Fatal(err)
	}
	var vars map[string]string
	_ = json.Unmarshal(varsJSON, &vars)
	if vars["BASE_URL"] != "https://api.example.com" {
		t.Fatalf("expected BASE_URL in cloud vars, got %v", vars)
	}
	if _, ok := vars["API_KEY"]; ok {
		t.Fatal("expected API_KEY stripped from cloud variables on new-client write")
	}
	keys := parseSecretKeysJSON(secretKeysJSON)
	if len(keys) != 1 || keys[0] != "API_KEY" {
		t.Fatalf("expected secret_keys [API_KEY], got %v", keys)
	}

	bodyLegacy := []byte(`{"name":"legacy","variables":{"API_KEY":"legacy-secret"}}`)
	wLegacy := doAPIRequest(r, http.MethodPost, "/api/environments", bodyLegacy, cookieA)
	if wLegacy.Code != http.StatusCreated && wLegacy.Code != http.StatusOK {
		t.Fatalf("legacy create env: expected success, got %d body=%s", wLegacy.Code, wLegacy.Body.String())
	}
	err = pool.QueryRow(ctx, `SELECT variables FROM environments WHERE owner_id=$1 AND name=$2`, userA.ID, "legacy").Scan(&varsJSON)
	if err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal(varsJSON, &vars)
	if vars["API_KEY"] != "legacy-secret" {
		t.Fatalf("expected legacy API_KEY preserved in cloud, got %v", vars)
	}
}

func TestEnvironmentEndpoints_LegacySchemaWithoutSecretColumns(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)

	_, _ = pool.Exec(ctx, `ALTER TABLE environments DROP COLUMN IF EXISTS variable_meta`)
	_, _ = pool.Exec(ctx, `ALTER TABLE environments DROP COLUMN IF EXISTS secret_keys`)
	t.Cleanup(func() {
		cleanupCtx := context.Background()
		_, _ = pool.Exec(cleanupCtx, `ALTER TABLE environments ADD COLUMN IF NOT EXISTS secret_keys JSONB NOT NULL DEFAULT '[]'::jsonb`)
		_, _ = pool.Exec(cleanupCtx, `ALTER TABLE environments ADD COLUMN IF NOT EXISTS variable_meta JSONB NOT NULL DEFAULT '{}'::jsonb`)
	})

	userA := seedUser(ctx, pool, "google-oauth2", "legacy-env-schema")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	wList := doAPIRequest(r, http.MethodGet, "/api/environments", nil, cookieA)
	if wList.Code != http.StatusOK {
		t.Fatalf("legacy list: expected 200, got %d body=%s", wList.Code, wList.Body.String())
	}

	createBody := []byte(`{"name":"prod","variables":{"API_KEY":"secret-value","BASE_URL":"https://api.example.com"},"secretKeys":["API_KEY"],"variableMeta":{"API_KEY":{"isSecret":true}}}`)
	wCreate := doAPIRequest(r, http.MethodPost, "/api/environments", createBody, cookieA)
	if wCreate.Code != http.StatusCreated {
		t.Fatalf("legacy create: expected 201, got %d body=%s", wCreate.Code, wCreate.Body.String())
	}

	var varsJSON []byte
	err := pool.QueryRow(ctx, `SELECT variables FROM environments WHERE owner_id=$1 AND name=$2`, userA.ID, "prod").Scan(&varsJSON)
	if err != nil {
		t.Fatal(err)
	}
	var vars map[string]string
	_ = json.Unmarshal(varsJSON, &vars)
	if vars["API_KEY"] != "secret-value" {
		t.Fatalf("expected API_KEY preserved in cloud variables on legacy schema, got %v", vars)
	}
	if vars["BASE_URL"] != "https://api.example.com" {
		t.Fatalf("expected BASE_URL preserved, got %v", vars)
	}

	updateBody := []byte(`{"variables":{"API_KEY":"rotated-secret","BASE_URL":"https://new.example.com"}}`)
	wUpdate := doAPIRequest(r, http.MethodPut, "/api/environments/prod", updateBody, cookieA)
	if wUpdate.Code != http.StatusOK {
		t.Fatalf("legacy update: expected 200, got %d body=%s", wUpdate.Code, wUpdate.Body.String())
	}
	err = pool.QueryRow(ctx, `SELECT variables FROM environments WHERE owner_id=$1 AND name=$2`, userA.ID, "prod").Scan(&varsJSON)
	if err != nil {
		t.Fatal(err)
	}
	_ = json.Unmarshal(varsJSON, &vars)
	if vars["API_KEY"] != "rotated-secret" {
		t.Fatalf("expected rotated API_KEY in cloud variables, got %v", vars)
	}
	if vars["BASE_URL"] != "https://new.example.com" {
		t.Fatalf("expected updated BASE_URL, got %v", vars)
	}

	wListAfter := doAPIRequest(r, http.MethodGet, "/api/environments", nil, cookieA)
	if wListAfter.Code != http.StatusOK {
		t.Fatalf("legacy list after writes: expected 200, got %d body=%s", wListAfter.Code, wListAfter.Body.String())
	}
	var listed []types.Environment
	if err := json.Unmarshal(wListAfter.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed) != 1 {
		t.Fatalf("expected 1 environment, got %d", len(listed))
	}
	if listed[0].SecretKeys != nil {
		t.Fatalf("expected nil secretKeys on legacy schema list, got %v", listed[0].SecretKeys)
	}
	if listed[0].VariableMeta != nil {
		t.Fatalf("expected nil variableMeta on legacy schema list, got %v", listed[0].VariableMeta)
	}
}

func TestUpdateEnvironment_PreservesSecretKeysOnPartialUpdate(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "partial-update-env-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	createBody := []byte(`{"name":"prod","variables":{"BASE_URL":"https://api.example.com","API_KEY":"top-secret"},"secretKeys":["API_KEY"],"variableMeta":{"API_KEY":{"isSecret":true}}}`)
	wCreate := doAPIRequest(r, http.MethodPost, "/api/environments", createBody, cookieA)
	if wCreate.Code != http.StatusCreated && wCreate.Code != http.StatusOK {
		t.Fatalf("create env: expected success, got %d body=%s", wCreate.Code, wCreate.Body.String())
	}

	partialBody := []byte(`{"variables":{"BASE_URL":"https://new.example.com"}}`)
	wUpdate := doAPIRequest(r, http.MethodPut, "/api/environments/prod", partialBody, cookieA)
	if wUpdate.Code != http.StatusOK {
		t.Fatalf("partial update env: expected 200, got %d body=%s", wUpdate.Code, wUpdate.Body.String())
	}

	var varsJSON, secretKeysJSON, metaJSON []byte
	err := pool.QueryRow(ctx,
		`SELECT variables, secret_keys, variable_meta FROM environments WHERE owner_id=$1 AND name=$2`,
		userA.ID, "prod").Scan(&varsJSON, &secretKeysJSON, &metaJSON)
	if err != nil {
		t.Fatal(err)
	}
	var vars map[string]string
	_ = json.Unmarshal(varsJSON, &vars)
	if vars["BASE_URL"] != "https://new.example.com" {
		t.Fatalf("expected updated BASE_URL, got %v", vars)
	}
	keys := parseSecretKeysJSON(secretKeysJSON)
	if len(keys) != 1 || keys[0] != "API_KEY" {
		t.Fatalf("expected secret_keys preserved as [API_KEY], got %v", keys)
	}
	meta := parseVariableMetaJSON(metaJSON)
	if meta == nil || !meta["API_KEY"].IsSecret {
		t.Fatalf("expected variable_meta preserved, got %v", meta)
	}

	var resp types.Environment
	if err := json.Unmarshal(wUpdate.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if len(resp.SecretKeys) != 1 || resp.SecretKeys[0] != "API_KEY" {
		t.Fatalf("expected response secretKeys [API_KEY], got %v", resp.SecretKeys)
	}
}

func TestUpdateEnvironment_UpdatesSecretKeysWhenProvided(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "explicit-update-env-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	createBody := []byte(`{"name":"staging","variables":{"BASE_URL":"https://api.example.com","API_KEY":"secret"},"secretKeys":["API_KEY"],"variableMeta":{"API_KEY":{"isSecret":true}}}`)
	wCreate := doAPIRequest(r, http.MethodPost, "/api/environments", createBody, cookieA)
	if wCreate.Code != http.StatusCreated && wCreate.Code != http.StatusOK {
		t.Fatalf("create env: expected success, got %d body=%s", wCreate.Code, wCreate.Body.String())
	}

	updateBody := []byte(`{"variables":{"BASE_URL":"https://api.example.com"},"secretKeys":[],"variableMeta":{}}`)
	wUpdate := doAPIRequest(r, http.MethodPut, "/api/environments/staging", updateBody, cookieA)
	if wUpdate.Code != http.StatusOK {
		t.Fatalf("explicit clear secrets: expected 200, got %d body=%s", wUpdate.Code, wUpdate.Body.String())
	}

	var secretKeysJSON []byte
	err := pool.QueryRow(ctx,
		`SELECT secret_keys FROM environments WHERE owner_id=$1 AND name=$2`,
		userA.ID, "staging").Scan(&secretKeysJSON)
	if err != nil {
		t.Fatal(err)
	}
	keys := parseSecretKeysJSON(secretKeysJSON)
	if len(keys) != 0 {
		t.Fatalf("expected secret_keys cleared, got %v", keys)
	}
}

func TestCreateEnvironment_PersistsVariableMeta(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "varmeta-env-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	body := []byte(`{"name":"staging","variables":{"BASE_URL":"https://api.example.com","API_KEY":"not-secret"},"secretKeys":["BASE_URL"],"variableMeta":{"BASE_URL":{"isSecret":true},"API_KEY":{"isSecret":false}}}`)
	w := doAPIRequest(r, http.MethodPost, "/api/environments", body, cookieA)
	if w.Code != http.StatusCreated && w.Code != http.StatusOK {
		t.Fatalf("create env with variableMeta: expected success, got %d body=%s", w.Code, w.Body.String())
	}

	var metaJSON []byte
	err := pool.QueryRow(ctx, `SELECT variable_meta FROM environments WHERE owner_id=$1 AND name=$2`, userA.ID, "staging").Scan(&metaJSON)
	if err != nil {
		t.Fatal(err)
	}
	meta := parseVariableMetaJSON(metaJSON)
	if meta == nil || !meta["BASE_URL"].IsSecret {
		t.Fatalf("expected BASE_URL isSecret true in variable_meta, got %v", meta)
	}
	if meta["API_KEY"].IsSecret {
		t.Fatalf("expected API_KEY isSecret false in variable_meta, got %v", meta)
	}

	wList := doAPIRequest(r, http.MethodGet, "/api/environments", nil, cookieA)
	if wList.Code != http.StatusOK {
		t.Fatalf("list envs: expected 200, got %d body=%s", wList.Code, wList.Body.String())
	}
	var listed []types.Environment
	if err := json.Unmarshal(wList.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	var staging *types.Environment
	for i := range listed {
		if listed[i].Name == "staging" {
			staging = &listed[i]
			break
		}
	}
	if staging == nil {
		t.Fatal("expected staging environment in list response")
	}
	if staging.VariableMeta == nil || !staging.VariableMeta["BASE_URL"].IsSecret {
		t.Fatalf("expected BASE_URL isSecret in list variableMeta, got %v", staging.VariableMeta)
	}
	if staging.VariableMeta["API_KEY"].IsSecret {
		t.Fatalf("expected API_KEY isSecret false in list variableMeta, got %v", staging.VariableMeta)
	}
}

func TestCreateEnvironment_Scoped(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "createenv-a")
	userB := seedUser(ctx, pool, "google-oauth2", "createenv-b")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	cookieB := sessionCookieForUser(r, userB.ID, userB.Sub, false)

	body := []byte(`{"name":"scoped-env","variables":{"k":"v"}}`)
	w := doAPIRequest(r, http.MethodPost, "/api/environments", body, cookieA)
	if w.Code != http.StatusCreated && w.Code != http.StatusOK {
		t.Fatalf("create env A: expected success, got %d body=%s", w.Code, w.Body.String())
	}
	wDel := doAPIRequest(r, http.MethodDelete, "/api/environments/scoped-env", nil, cookieB)
	if wDel.Code != http.StatusNotFound {
		t.Fatalf("B should not delete A env, got %d", wDel.Code)
	}
	wDelA := doAPIRequest(r, http.MethodDelete, "/api/environments/scoped-env", nil, cookieA)
	if wDelA.Code != http.StatusOK {
		t.Fatalf("A should delete own env, got %d", wDelA.Code)
	}
}

func TestSampleCollection_SeededOnList(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-new")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var cols []map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &cols)
	foundSample := false
	for _, c := range cols {
		if isSample, _ := c["isSample"].(bool); isSample {
			foundSample = true
		}
		if name, _ := c["name"].(string); name == sampleCollectionName {
			foundSample = true
		}
	}
	if !foundSample {
		t.Fatalf("expected sample collection in list: %s", w.Body.String())
	}
}

func TestListCollections_IncludesStats(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "stats-list")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	var cols []map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &cols); err != nil {
		t.Fatal(err)
	}
	if len(cols) == 0 {
		t.Fatal("expected at least one collection")
	}
	for _, c := range cols {
		stats, ok := c["stats"].(map[string]interface{})
		if !ok {
			t.Fatalf("collection missing stats: %v", c)
		}
		for _, key := range []string{"httpRequestCount", "rpcMethodCount", "itemCount", "protosReady"} {
			if _, present := stats[key]; !present {
				t.Fatalf("stats missing %s: %v", key, stats)
			}
		}
		if isSample, _ := c["isSample"].(bool); isSample {
			rpcCount, _ := stats["rpcMethodCount"].(float64)
			if rpcCount < 1 {
				t.Fatalf("expected sample collection rpcMethodCount >= 1, got %v", stats)
			}
		}
	}
}

func TestSampleCollection_OwnedByUser(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-own-a")
	userB := seedUser(ctx, pool, "google-oauth2", "sample-own-b")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	cookieB := sessionCookieForUser(r, userB.ID, userB.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	var cols []map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &cols)
	var sampleID string
	for _, c := range cols {
		if isSample, _ := c["isSample"].(bool); isSample {
			sampleID, _ = c["id"].(string)
		}
	}
	if sampleID == "" {
		t.Fatal("no sample collection id")
	}
	wGet := doAPIRequest(r, http.MethodGet, "/api/collections/"+sampleID, nil, cookieA)
	if wGet.Code != http.StatusOK {
		t.Fatalf("A should access own sample, got %d", wGet.Code)
	}
	wGetB := doAPIRequest(r, http.MethodGet, "/api/collections/"+sampleID, nil, cookieB)
	if wGetB.Code != http.StatusNotFound {
		t.Fatalf("B should not access A sample, got %d", wGetB.Code)
	}
}

func TestSampleCollection_DemoProtoDeleteBlocked(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-demo-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	var cols []map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &cols)
	var sampleID string
	for _, c := range cols {
		if isSample, _ := c["isSample"].(bool); isSample {
			sampleID, _ = c["id"].(string)
		}
	}
	if sampleID == "" {
		t.Fatal("no sample collection")
	}
	wProtos := doAPIRequest(r, http.MethodGet, "/api/collections/"+sampleID+"/protobufs", nil, cookieA)
	var protoResp map[string]interface{}
	_ = json.Unmarshal(wProtos.Body.Bytes(), &protoResp)
	colProtos, _ := protoResp["collection"].([]interface{})
	var demoID string
	for _, item := range colProtos {
		p, _ := item.(map[string]interface{})
		if name, _ := p["name"].(string); name == demoProtoFilename {
			switch id := p["id"].(type) {
			case float64:
				demoID = fmt.Sprintf("%.0f", id)
			case string:
				demoID = id
			}
		}
	}
	if demoID == "" {
		t.Fatal("demo.proto not found in sample collection")
	}
	wDel := doAPIRequest(r, http.MethodDelete, "/api/collections/"+sampleID+"/protobufs/"+demoID, nil, cookieA)
	if wDel.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 blocking demo.proto delete, got %d body=%s", wDel.Code, wDel.Body.String())
	}
}

func TestSampleCollection_NotDuplicated(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-dup-a")
	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	var cols []map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &cols)
	sampleCount := 0
	for _, c := range cols {
		if isSample, _ := c["isSample"].(bool); isSample {
			sampleCount++
		}
	}
	if sampleCount != 1 {
		t.Fatalf("expected exactly one sample collection, got %d", sampleCount)
	}
}

func TestSampleCollection_AfterBackfillMigration(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "backfill-a")
	colID := seedLegacySubCollection(ctx, pool, userA, "Backfill Sample")
	_, _ = pool.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, colID)

	if _, err := pool.Exec(ctx, readBackfill000007SQL(t)); err != nil {
		t.Fatal(err)
	}

	var ownerID *uuid.UUID
	_ = pool.QueryRow(ctx, `SELECT owner_id FROM collections WHERE id=$1`, colID).Scan(&ownerID)
	if ownerID == nil || *ownerID != userA.ID {
		t.Fatalf("expected owner_id backfilled to user A")
	}

	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 after backfill, got %d", w.Code)
	}
	var cols []map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &cols)
	found := false
	for _, c := range cols {
		if id, _ := c["id"].(string); id == colID.String() {
			found = true
		}
	}
	if !found {
		t.Fatal("backfilled collection should still be listed")
	}
}

func TestLegacyOwnerIDOnlyCollection_AfterBackfillMigration(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "owner-id-only-a")
	colID := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO collections (id, name, owner_id, owner_sub) VALUES ($1,$2,$3,'')`,
		colID, "Payments Legacy", userA.ID)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := pool.Exec(ctx, readBackfill000007SQL(t)); err != nil {
		t.Fatal(err)
	}

	var ownerSub string
	if err := pool.QueryRow(ctx, `SELECT owner_sub FROM collections WHERE id=$1`, colID).Scan(&ownerSub); err != nil {
		t.Fatal(err)
	}
	if ownerSub != userA.Sub {
		t.Fatalf("expected owner_sub %q, got %q", userA.Sub, ownerSub)
	}

	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 after backfill, got %d body=%s", w.Code, w.Body.String())
	}
	var cols []map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &cols); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, c := range cols {
		if id, _ := c["id"].(string); id == colID.String() {
			found = true
		}
	}
	if !found {
		t.Fatal("owner_id-only legacy collection should be listed after 000007 backfill")
	}
}

func TestSampleCollection_RefreshesStaleProto(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-stale-proto")
	colID := seedCollection(ctx, pool, userA, sampleCollectionName)
	_, _ = pool.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, colID)
	_, _ = pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,true)
		ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, userA.ID, sampleSeedPreferenceKey)
	seedCollectionProto(ctx, pool, colID, demoProtoFilename, `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
}

message CreateUserRequest {
  string name = 1;
}`)

	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}

	var cols []map[string]interface{}
	if err := json.Unmarshal(w.Body.Bytes(), &cols); err != nil {
		t.Fatal(err)
	}
	var sampleCol map[string]interface{}
	for _, c := range cols {
		if id, _ := c["id"].(string); id == colID.String() {
			sampleCol = c
			break
		}
	}
	if sampleCol == nil {
		t.Fatalf("expected sample collection in list response: %s", w.Body.String())
	}
	requests, _ := sampleCol["requests"].([]interface{})
	if len(requests) != len(sampleRequests()) {
		t.Fatalf("expected %d requests in list response after in-place upgrade, got %d", len(sampleRequests()), len(requests))
	}

	var protoContent string
	if err := pool.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, colID, demoProtoFilename).Scan(&protoContent); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(protoContent, "rpc StreamUsers") {
		t.Fatal("expected known stale stock proto to be refreshed during v1 upgrade")
	}

	stats, ok := sampleCol["stats"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected stats on sample collection in list response: %v", sampleCol)
	}
	rpcCount, _ := stats["rpcMethodCount"].(float64)
	if rpcCount < 5 {
		t.Fatalf("expected upgraded rpcMethodCount in list response, got %v", stats)
	}

	var seedVersion sql.NullString
	if err := pool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key=$2`, userA.ID, sampleSeedVersionPreferenceKey).Scan(&seedVersion); err != nil {
		t.Fatal(err)
	}
	if !seedVersion.Valid || seedVersion.String != "2" {
		t.Fatalf("expected sample seed version 2, got %v", seedVersion)
	}

	wRPC := doAPIRequest(r, http.MethodGet, "/api/collections/"+colID.String()+"/rpc-methods", nil, cookieA)
	if wRPC.Code != http.StatusOK {
		t.Fatalf("expected rpc-methods 200, got %d body=%s", wRPC.Code, wRPC.Body.String())
	}
	var methods []map[string]interface{}
	_ = json.Unmarshal(wRPC.Body.Bytes(), &methods)
	if len(methods) != 5 {
		t.Fatalf("expected 5 rpc methods after proto refresh, got %d: %s", len(methods), wRPC.Body.String())
	}
}

func TestSampleCollection_V2PreservesUserEditedProto(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-v2-preserve")
	colID := seedCollection(ctx, pool, userA, sampleCollectionName)
	_, _ = pool.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, colID)
	_, _ = pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,true)
		ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, userA.ID, sampleSeedPreferenceKey)
	_, _ = pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,$2,$3)
		ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, userA.ID, sampleSeedVersionPreferenceKey, "2")

	trimmedProto := `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}

message CreateUserRequest {
  string name = 1;
}

message GetUserRequest {
  string id = 1;
}

message ErrorResponse {
  string code = 1;
  string message = 2;
}
`
	seedCollectionProto(ctx, pool, colID, demoProtoFilename, trimmedProto)

	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}

	var protoContent string
	if err := pool.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, colID, demoProtoFilename).Scan(&protoContent); err != nil {
		t.Fatal(err)
	}
	if protoContent != trimmedProto {
		t.Fatal("expected user-edited proto to be preserved at seed version 2")
	}
}

func TestSampleCollection_V1UpgradePreservesUserEditedProto(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-v1-preserve")
	colID := seedCollection(ctx, pool, userA, sampleCollectionName)
	_, _ = pool.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, colID)
	_, _ = pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,true)
		ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, userA.ID, sampleSeedPreferenceKey)

	trimmedProto := `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}

message CreateUserRequest {
  string name = 1;
}

message GetUserRequest {
  string id = 1;
}

message ErrorResponse {
  string code = 1;
  string message = 2;
}
`
	seedCollectionProto(ctx, pool, colID, demoProtoFilename, trimmedProto)

	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}

	var protoContent string
	if err := pool.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, colID, demoProtoFilename).Scan(&protoContent); err != nil {
		t.Fatal(err)
	}
	if protoContent != trimmedProto {
		t.Fatal("expected user-edited proto to be preserved during v1 seed upgrade")
	}

	var seedVersion sql.NullString
	if err := pool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key=$2`, userA.ID, sampleSeedVersionPreferenceKey).Scan(&seedVersion); err != nil {
		t.Fatal(err)
	}
	if !seedVersion.Valid || seedVersion.String != "2" {
		t.Fatalf("expected sample seed version 2 after upgrade, got %v", seedVersion)
	}
}

func TestSampleCollection_V2UpgradePreservesExtraRequest(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	userA := seedUser(ctx, pool, "google-oauth2", "sample-v2-extra-req")
	colID := seedCollection(ctx, pool, userA, sampleCollectionName)
	_, _ = pool.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, colID)
	_, _ = pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,true)
		ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, userA.ID, sampleSeedPreferenceKey)
	seedCollectionProto(ctx, pool, colID, demoProtoFilename, `syntax = "proto3";
package demo.v1;
message ErrorResponse { string code = 1; }`)
	customReqID := seedRequest(ctx, pool, colID, "My Custom Request")

	r := newIntegrationTestRouter(pool)
	cookieA := sessionCookieForUser(r, userA.ID, userA.Sub, false)
	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookieA)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}

	var reqCount int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM requests WHERE collection_id=$1`, colID).Scan(&reqCount); err != nil {
		t.Fatal(err)
	}
	if reqCount < 5 {
		t.Fatalf("expected at least 5 requests (4 template + 1 custom), got %d", reqCount)
	}

	var stillThere uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM requests WHERE id=$1`, customReqID).Scan(&stillThere); err != nil {
		t.Fatalf("expected custom request to be preserved: %v", err)
	}
}

func containsSubstring(s, sub string) bool {
	return len(sub) == 0 || (len(s) >= len(sub) && (s == sub || len(s) > 0 && stringContains(s, sub)))
}

func stringContains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}
