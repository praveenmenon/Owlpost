package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

func TestRequireAPISession_Unauthenticated_Collections(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401 not_authenticated, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestRequireAPISession_Unauthenticated_Environments(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodGet, "/api/environments", nil, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestRequireAPISession_Unauthenticated_Encode(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodPost, "/api/encode", []byte("{}"), nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestRequireAPISession_Unauthenticated_Run(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodPost, "/api/run", []byte("{}"), nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestRequireAPISession_Unauthenticated_Canny(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodGet, "/api/canny/sso-token", nil, nil)
	if !responseIsUnauthorized(w) {
		t.Fatalf("expected 401, got %d", w.Code)
	}
}

func TestRequireAPISession_Authenticated_Collections(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	user := seedUser(ctx, pool, "google-oauth2", "user-a")
	r := newIntegrationTestRouter(pool)
	cookie := sessionCookieForUser(r, user.ID, user.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestPublicAllowlist_DesktopUpdates(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodGet, "/api/desktop-updates/prod/latest.yml", nil, nil)
	if responseIsUnauthorized(w) {
		t.Fatalf("desktop-updates should not require auth, got 401")
	}
}

func TestPublicAllowlist_Releases(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	r := newIntegrationTestRouter(pool)

	w := doAPIRequest(r, http.MethodGet, "/api/releases/latest", nil, nil)
	if responseIsUnauthorized(w) {
		t.Fatalf("releases should not require auth, got 401")
	}
}

func TestLazyUserIDResolution(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	user := seedUser(ctx, pool, "google-oauth2", "lazy-user")
	r := newIntegrationTestRouter(pool)
	cookie := sessionCookieForUser(r, user.ID, user.Sub, true)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 with lazy user_id resolution, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestStaleSessionUserID_MigratesCollections(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	user := seedUser(ctx, pool, "google-oauth2", "stale-session-user")
	staleID := uuid.New()
	colID := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO collections (id, name, owner_id, owner_sub) VALUES ($1,$2,$3,'')`,
		colID, "Orphan Collection", staleID)
	if err != nil {
		t.Fatal(err)
	}

	r := newIntegrationTestRouter(pool)
	cookie := sessionCookieForUser(r, staleID, user.Sub, false)

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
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
		t.Fatal("orphan collection should be visible after stale session user_id migration")
	}
	var ownerID uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT owner_id FROM collections WHERE id=$1`, colID).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	if ownerID != user.ID {
		t.Fatalf("expected owner_id migrated to %s, got %s", user.ID, ownerID)
	}
}

func TestStaleOwnerIDSessionTracking_ReclaimsAfterSessionCorrected(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()
	truncateAuthTestData(ctx, pool)
	user := seedUser(ctx, pool, "google-oauth2", "tracked-stale-user")
	staleID := uuid.New()
	colID := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO collections (id, name, owner_id, owner_sub) VALUES ($1,$2,$3,'')`,
		colID, "Delayed Orphan", staleID)
	if err != nil {
		t.Fatal(err)
	}

	r := newIntegrationTestRouter(pool)
	staleJSON, _ := json.Marshal([]string{staleID.String()})
	wSetup := httptest.NewRecorder()
	setupReq := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/__test/session?uid=%s&sub=%s&stale=%s",
		user.ID.String(), user.Sub, string(staleJSON)), nil)
	r.ServeHTTP(wSetup, setupReq)
	var cookie *http.Cookie
	for _, c := range wSetup.Result().Cookies() {
		if c.Name == sessionCookieName {
			cookie = c
		}
	}
	if cookie == nil {
		t.Fatal("expected session cookie")
	}

	w := doAPIRequest(r, http.MethodGet, "/api/collections", nil, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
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
		t.Fatal("collection should be reclaimed via stale_owner_ids session tracking")
	}
}
