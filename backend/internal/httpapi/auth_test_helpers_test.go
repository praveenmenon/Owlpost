package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"

	"github.com/praveenmenon/Owlpost/backend/internal/config"
	"github.com/praveenmenon/Owlpost/backend/internal/migrate"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/store"
	"github.com/praveenmenon/Owlpost/backend/internal/workspace"
)

var integrationPool *pgxpool.Pool

func TestMain(m *testing.M) {
	if os.Getenv("INTEGRATION_DB") == "1" {
		dsn := integrationDatabaseURL()
		if err := ensureIntegrationTestDatabase(dsn); err != nil {
			fmt.Fprintf(os.Stderr, "integration test database setup failed: %v\n", err)
			os.Exit(1)
		}
		migrationsDir := filepath.Join(backendRoot(), "migrations")
		if _, err := migrate.RunMigrationsFromDir(dsn, migrationsDir); err != nil {
			fmt.Fprintf(os.Stderr, "integration migrations failed: %v\n", err)
			os.Exit(1)
		}
		pool, err := pgxpool.New(context.Background(), dsn)
		if err != nil {
			fmt.Fprintf(os.Stderr, "integration pool failed: %v\n", err)
			os.Exit(1)
		}
		integrationPool = pool
	}
	os.Exit(m.Run())
}

func backendRoot() string {
	_, filename, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(filename), "..", "..")
}

func readBackfill000007SQL(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(backendRoot(), "migrations", "000007_backfill_owner_id.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

const integrationTestDatabaseName = "datahopper_test"

func integrationDatabaseURL() string {
	if dsn := os.Getenv("INTEGRATION_DATABASE_URL"); dsn != "" {
		return dsn
	}
	base := os.Getenv("DATABASE_URL")
	if base == "" {
		base = "postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable"
	}
	return withDatabaseName(base, integrationTestDatabaseName)
}

func withDatabaseName(dsn, dbName string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return dsn
	}
	u.Path = "/" + dbName
	return u.String()
}

func databaseNameFromDSN(dsn string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(u.Path, "/")
}

func ensureIntegrationTestDatabase(testDSN string) error {
	dbName := databaseNameFromDSN(testDSN)
	if dbName == "" {
		return fmt.Errorf("invalid integration DSN")
	}
	if dbName == "datahopper" {
		return fmt.Errorf("integration tests must not use the datahopper dev database; set INTEGRATION_DATABASE_URL or use default datahopper_test")
	}
	ctx := context.Background()
	if pool, err := pgxpool.New(ctx, testDSN); err == nil {
		if pingErr := pool.Ping(ctx); pingErr == nil {
			pool.Close()
			return nil
		}
		pool.Close()
	}
	adminDSN := withDatabaseName(testDSN, "postgres")
	pool, err := pgxpool.New(ctx, adminDSN)
	if err != nil {
		return fmt.Errorf("connect admin database: %w", err)
	}
	defer pool.Close()
	var exists bool
	if err := pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1)`, dbName).Scan(&exists); err != nil {
		return fmt.Errorf("check database %q: %w", dbName, err)
	}
	if !exists {
		if _, err := pool.Exec(ctx, fmt.Sprintf(`CREATE DATABASE %q OWNER %q`, dbName, "datahopper")); err != nil {
			return fmt.Errorf("create database %q: %w (as superuser run: CREATE DATABASE %s OWNER datahopper;)", dbName, err, dbName)
		}
	}
	return nil
}

func requireIntegrationDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	if os.Getenv("INTEGRATION_DB") != "1" {
		t.Skip("INTEGRATION_DB=1 required for auth integration tests")
	}
	if integrationPool == nil {
		t.Fatal("integration pool not initialized")
	}
	return integrationPool
}

func truncateAuthTestData(ctx context.Context, pool *pgxpool.Pool) {
	dbName := databaseNameFromDSN(integrationDatabaseURL())
	if dbName == "datahopper" && os.Getenv("INTEGRATION_ALLOW_TRUNCATE_DEV_DB") != "1" {
		panic("refusing to truncate datahopper dev database from integration tests; use datahopper_test or set INTEGRATION_ALLOW_TRUNCATE_DEV_DB=1")
	}
	_, _ = pool.Exec(ctx, `
		TRUNCATE TABLE
			collection_protobufs, requests, collections, environments,
			preferences, protobufs, user_identities, users
		RESTART IDENTITY CASCADE`)
}

func newIntegrationTestRouter(pool *pgxpool.Pool) *gin.Engine {
	return newIntegrationTestRouterWithConfig(pool, &config.Config{})
}

func newIntegrationTestRouterWithConfig(pool *pgxpool.Pool, cfg *config.Config) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	reg := registry.NewService()
	if pool != nil {
		reg = reg.WithRepository(registry.NewRepository(pool))
	}
	wk := workspace.NewService(store.NewInMemoryStore())
	run := runner.NewService(reg)
	logger := zerolog.New(nil).Level(zerolog.Disabled)
	if err := RegisterRoutes(r, reg, wk, run, logger, cfg, nil, pool); err != nil {
		panic(err)
	}
	registerTestSessionRoute(r)
	return r
}

func registerTestSessionRoute(r *gin.Engine) {
	r.GET("/__test/session", func(c *gin.Context) {
		uid := c.Query("uid")
		sub := c.Query("sub")
		onlySub := c.Query("only_sub") == "1"
		sess := sessions.Default(c)
		userJSON, _ := json.Marshal(map[string]string{"sub": sub})
		sess.Set(sessKeyUserJSON, string(userJSON))
		if !onlySub && uid != "" {
			sess.Set(sessKeyUserID, uid)
		}
		if stale := strings.TrimSpace(c.Query("stale")); stale != "" {
			sess.Set(sessKeyStaleOwnerIDs, stale)
		}
		if err := sess.Save(); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		c.Status(http.StatusNoContent)
	})
}

func sessionCookieForUser(r *gin.Engine, userID uuid.UUID, sub string, onlySub bool) *http.Cookie {
	w := httptest.NewRecorder()
	url := fmt.Sprintf("/__test/session?uid=%s&sub=%s", userID.String(), sub)
	if onlySub {
		url += "&only_sub=1"
	}
	req := httptest.NewRequest(http.MethodGet, url, nil)
	r.ServeHTTP(w, req)
	for _, c := range w.Result().Cookies() {
		if c.Name == sessionCookieName {
			return c
		}
	}
	return nil
}

func doAPIRequest(r *gin.Engine, method, path string, body []byte, cookie *http.Cookie) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	var req *http.Request
	if body != nil {
		req = httptest.NewRequest(method, path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	r.ServeHTTP(w, req)
	return w
}

type testUser struct {
	ID       uuid.UUID
	Provider string
	Subject  string
	Sub      string
}

func seedUser(ctx context.Context, pool *pgxpool.Pool, provider, subject string) testUser {
	userID := uuid.New()
	identityID := uuid.New()
	sub := provider + "|" + subject
	_, err := pool.Exec(ctx, `INSERT INTO users (id) VALUES ($1)`, userID)
	if err != nil {
		panic(err)
	}
	_, err = pool.Exec(ctx, `INSERT INTO user_identities (id, user_id, provider, subject, is_primary) VALUES ($1,$2,$3,$4,true)`,
		identityID, userID, provider, subject)
	if err != nil {
		panic(err)
	}
	return testUser{ID: userID, Provider: provider, Subject: subject, Sub: sub}
}

func seedCollection(ctx context.Context, pool *pgxpool.Pool, user testUser, name string) uuid.UUID {
	id := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO collections (id, name, owner_id, owner_sub) VALUES ($1,$2,$3,$4)`,
		id, name, user.ID, user.Sub)
	if err != nil {
		panic(err)
	}
	return id
}

func seedLegacySubCollection(ctx context.Context, pool *pgxpool.Pool, user testUser, name string) uuid.UUID {
	id := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO collections (id, name, owner_sub) VALUES ($1,$2,$3)`,
		id, name, user.Sub)
	if err != nil {
		panic(err)
	}
	return id
}

func seedRequest(ctx context.Context, pool *pgxpool.Pool, collectionID uuid.UUID, name string) uuid.UUID {
	id := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url) VALUES ($1,$2,$3,'GET','')`,
		id, collectionID, name)
	if err != nil {
		panic(err)
	}
	return id
}

func seedEnvironment(ctx context.Context, pool *pgxpool.Pool, user testUser, name, apiKey string) {
	_, err := pool.Exec(ctx, `INSERT INTO environments (name, variables, owner_id, owner_sub) VALUES ($1,$2,$3,$4)`,
		name, fmt.Sprintf(`{"api_key":"%s"}`, apiKey), user.ID, user.Sub)
	if err != nil {
		panic(err)
	}
}

func seedGlobalProto(ctx context.Context, pool *pgxpool.Pool, user testUser, name string) {
	seedGlobalProtoContent(ctx, pool, user, name, `syntax = "proto3"; message T {}`)
}

func seedGlobalProtoContent(ctx context.Context, pool *pgxpool.Pool, user testUser, name, content string) {
	_, err := pool.Exec(ctx, `INSERT INTO protobufs (name, content, owner_id, active) VALUES ($1,$2,$3,true)`,
		name, content, user.ID)
	if err != nil {
		panic(err)
	}
}

func seedLegacySubOnlyGlobalProto(ctx context.Context, pool *pgxpool.Pool, name, content string) {
	_, err := pool.Exec(ctx, `INSERT INTO protobufs (name, content, owner_id, active) VALUES ($1,$2,NULL,true)`,
		name, content)
	if err != nil {
		panic(err)
	}
}

func seedCollectionProto(ctx context.Context, pool *pgxpool.Pool, collectionID uuid.UUID, name, content string) {
	_, err := pool.Exec(ctx, `INSERT INTO collection_protobufs (collection_id, name, content) VALUES ($1,$2,$3)`,
		collectionID, name, content)
	if err != nil {
		panic(err)
	}
}

func minimalValidProto() []byte {
	return []byte(`syntax = "proto3";
package test;
message TestMsg { string id = 1; }`)
}

func doMultipartRequest(r *gin.Engine, method, path string, fields map[string]string, files map[string][]byte, cookie *http.Cookie) *httptest.ResponseRecorder {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	for k, v := range fields {
		_ = writer.WriteField(k, v)
	}
	for filename, content := range files {
		part, err := writer.CreateFormFile("files", filename)
		if err != nil {
			panic(err)
		}
		if _, err := io.Copy(part, bytes.NewReader(content)); err != nil {
			panic(err)
		}
	}
	_ = writer.Close()

	req := httptest.NewRequest(method, path, body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if cookie != nil {
		req.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func assertLastResponse(t *testing.T, ctx context.Context, pool *pgxpool.Pool, requestID uuid.UUID, wantDecoded string) {
	t.Helper()
	var raw []byte
	err := pool.QueryRow(ctx, `SELECT last_response FROM requests WHERE id=$1`, requestID).Scan(&raw)
	if err != nil {
		t.Fatalf("last_response query failed: %v", err)
	}
	if len(raw) == 0 {
		t.Fatal("expected last_response to be set")
	}
	var resp map[string]interface{}
	if err := json.Unmarshal(raw, &resp); err != nil {
		t.Fatalf("unmarshal last_response: %v", err)
	}
	decoded, _ := resp["decoded"].(string)
	if wantDecoded != "" && decoded != wantDecoded {
		t.Fatalf("expected decoded %q, got %q", wantDecoded, decoded)
	}
}

func lastResponseIsNull(ctx context.Context, pool *pgxpool.Pool, requestID uuid.UUID) bool {
	var raw []byte
	err := pool.QueryRow(ctx, `SELECT last_response FROM requests WHERE id=$1`, requestID).Scan(&raw)
	return err != nil || len(raw) == 0 || string(raw) == "null"
}

func responseBodyJSON(w *httptest.ResponseRecorder) map[string]interface{} {
	var m map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &m)
	return m
}

func responseIsUnauthorized(w *httptest.ResponseRecorder) bool {
	if w.Code != http.StatusUnauthorized {
		return false
	}
	body := responseBodyJSON(w)
	errVal, _ := body["error"].(string)
	return errVal == "not_authenticated"
}
