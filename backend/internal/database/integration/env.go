package integration

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

const integrationTestDatabaseName = "datahopper_test"

// IntegrationDatabaseURL returns the DSN for integration tests (datahopper_test by default).
func IntegrationDatabaseURL() string {
	if dsn := os.Getenv("INTEGRATION_DATABASE_URL"); dsn != "" {
		return dsn
	}
	base := os.Getenv("DATABASE_URL")
	if base == "" {
		base = "postgres://datahopper:datahopper@localhost:5432/datahopper?sslmode=disable"
	}
	return WithDatabaseName(base, integrationTestDatabaseName)
}

// WithDatabaseName replaces the database name in a PostgreSQL DSN.
func WithDatabaseName(dsn, dbName string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return dsn
	}
	u.Path = "/" + dbName
	return u.String()
}

// DatabaseNameFromDSN extracts the database name from a PostgreSQL DSN path.
func DatabaseNameFromDSN(dsn string) string {
	u, err := url.Parse(dsn)
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(u.Path, "/")
}

// MigrationsDir returns the canonical path to backend/db/migrations.
func MigrationsDir() string {
	_, filename, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(filename), "..", "..", "..", "db", "migrations")
}

// DefaultMigrationsDir returns the migrations directory for runtime use (with legacy fallback).
func DefaultMigrationsDir() string {
	if d := strings.TrimSpace(os.Getenv("MIGRATIONS_DIR")); d != "" {
		return d
	}
	if dirExists("db/migrations") {
		return "db/migrations"
	}
	if dirExists("migrations") {
		return "migrations"
	}
	return "db/migrations"
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// DatabaseURLFromEnv returns DATABASE_URL from the environment.
func DatabaseURLFromEnv() string {
	return os.Getenv("DATABASE_URL")
}

// EnsureIntegrationTestDatabase creates datahopper_test when missing.
func EnsureIntegrationTestDatabase(testDSN string) error {
	dbName := DatabaseNameFromDSN(testDSN)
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
	adminDSN := WithDatabaseName(testDSN, "postgres")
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
			return fmt.Errorf("create database %q: %w", dbName, err)
		}
	}
	return nil
}
