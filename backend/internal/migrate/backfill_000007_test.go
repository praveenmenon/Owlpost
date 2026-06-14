package migrate

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func requireIntegrationDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	if os.Getenv("INTEGRATION_DB") != "1" {
		t.Skip("INTEGRATION_DB=1 required")
	}
	dsn := os.Getenv("INTEGRATION_DATABASE_URL")
	if dsn == "" {
		base := os.Getenv("DATABASE_URL")
		if base == "" {
			base = "postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable"
		}
		u, err := url.Parse(base)
		if err != nil {
			t.Fatal(err)
		}
		u.Path = "/datahopper_test"
		dsn = u.String()
	}
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	return pool
}

func backendMigrationsDir() string {
	_, filename, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(filename), "..", "..", "migrations")
}

func readMigration000007SQL(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(backendMigrationsDir(), "000007_backfill_owner_id.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestMigration000007_BackfillOwnerIDFromOwnerSub(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()

	migrationsDir := backendMigrationsDir()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable"
	}
	if _, err := RunMigrationsFromDir(dsn, migrationsDir); err != nil {
		t.Fatal(err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	userID := uuid.New()
	identityID := uuid.New()
	provider := "google-oauth2"
	subject := "migration-backfill-" + userID.String()
	sub := provider + "|" + subject
	colID := uuid.New()

	if _, err := tx.Exec(ctx, `INSERT INTO users (id) VALUES ($1)`, userID); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_identities (id, user_id, provider, subject, is_primary) VALUES ($1,$2,$3,$4,true)`,
		identityID, userID, provider, subject); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, owner_sub) VALUES ($1,$2,$3)`, colID, "Backfill Test "+userID.String(), sub); err != nil {
		t.Fatal(err)
	}

	if _, err := tx.Exec(ctx, readMigration000007SQL(t)); err != nil {
		t.Fatal(err)
	}

	var ownerID *uuid.UUID
	if err := tx.QueryRow(ctx, `SELECT owner_id FROM collections WHERE id=$1`, colID).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	if ownerID == nil || *ownerID != userID {
		t.Fatalf("expected owner_id %s, got %v", userID, ownerID)
	}
}

func TestMigration000007_BackfillOwnerSubFromOwnerID(t *testing.T) {
	pool := requireIntegrationDB(t)
	ctx := context.Background()

	migrationsDir := backendMigrationsDir()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable"
	}
	if _, err := RunMigrationsFromDir(dsn, migrationsDir); err != nil {
		t.Fatal(err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	userID := uuid.New()
	identityID := uuid.New()
	provider := "google-oauth2"
	subject := "migration-owner-sub-" + userID.String()
	expectedSub := provider + "|" + subject
	colID := uuid.New()
	envName := "env-" + userID.String()

	if _, err := tx.Exec(ctx, `INSERT INTO users (id) VALUES ($1)`, userID); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_identities (id, user_id, provider, subject, is_primary) VALUES ($1,$2,$3,$4,true)`,
		identityID, userID, provider, subject); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, owner_id, owner_sub) VALUES ($1,$2,$3,'')`,
		colID, "Owner ID Only "+userID.String(), userID); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO environments (name, variables, owner_id, owner_sub) VALUES ($1,'{}',$2,'')`,
		envName, userID); err != nil {
		t.Fatal(err)
	}

	if _, err := tx.Exec(ctx, readMigration000007SQL(t)); err != nil {
		t.Fatal(err)
	}

	var ownerSub string
	if err := tx.QueryRow(ctx, `SELECT owner_sub FROM collections WHERE id=$1`, colID).Scan(&ownerSub); err != nil {
		t.Fatal(err)
	}
	if ownerSub != expectedSub {
		t.Fatalf("expected collection owner_sub %q, got %q", expectedSub, ownerSub)
	}

	if err := tx.QueryRow(ctx, `SELECT owner_sub FROM environments WHERE name=$1`, envName).Scan(&ownerSub); err != nil {
		t.Fatal(err)
	}
	if ownerSub != expectedSub {
		t.Fatalf("expected environment owner_sub %q, got %q", expectedSub, ownerSub)
	}
}
