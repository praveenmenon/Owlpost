package dbmigrate

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/database/integration"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database/postgres"
	_ "github.com/golang-migrate/migrate/v4/source/file"
	_ "github.com/lib/pq"
)

// Status describes current vs latest migration version.
type Status struct {
	CurrentVersion uint
	LatestVersion  uint
	Dirty          bool
	Pending        bool
}

// LatestFileVersion returns the highest NNNNNN prefix from migrations/*.up.sql under migrationsDir.
func LatestFileVersion(migrationsDir string) (uint, error) {
	entries, err := os.ReadDir(migrationsDir)
	if err != nil {
		return 0, fmt.Errorf("read migrations dir: %w", err)
	}
	var versions []uint
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".up.sql") {
			continue
		}
		prefix := strings.SplitN(e.Name(), "_", 2)[0]
		v, err := strconv.ParseUint(prefix, 10, 32)
		if err != nil {
			continue
		}
		versions = append(versions, uint(v))
	}
	if len(versions) == 0 {
		return 0, fmt.Errorf("no .up.sql migrations found in %s", migrationsDir)
	}
	sort.Slice(versions, func(i, j int) bool { return versions[i] < versions[j] })
	return versions[len(versions)-1], nil
}

func newMigrator(ctx context.Context, databaseURL, migrationsDir string) (*migrate.Migrate, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	db, err := sql.Open("postgres", databaseURL)
	if err != nil {
		return nil, fmt.Errorf("failed to open database: %w", err)
	}
	if err := configureMigrationSession(ctx, db); err != nil {
		db.Close()
		return nil, fmt.Errorf("configure migration session: %w", err)
	}
	// Caller must close migrate instance; driver holds db reference.
	driver, err := postgres.WithInstance(db, &postgres.Config{})
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("failed to create postgres driver: %w", err)
	}
	sourceURL := "file://" + filepath.ToSlash(migrationsDir)
	m, err := migrate.NewWithDatabaseInstance(sourceURL, "postgres", driver)
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("failed to create migrate instance: %w", err)
	}
	return m, nil
}

func configureMigrationSession(ctx context.Context, db *sql.DB) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	deadline, ok := ctx.Deadline()
	if !ok {
		return nil
	}
	remaining := time.Until(deadline)
	if remaining <= 0 {
		return context.DeadlineExceeded
	}
	seconds := int(remaining.Round(time.Second) / time.Second)
	if seconds < 1 {
		seconds = 1
	}
	timeout := fmt.Sprintf("%ds", seconds)
	for _, setting := range []string{"lock_timeout", "statement_timeout"} {
		query := fmt.Sprintf("SET %s = '%s'", setting, timeout)
		if _, err := db.ExecContext(ctx, query); err != nil {
			return fmt.Errorf("set %s: %w", setting, err)
		}
	}
	return nil
}

func runUpWithContext(ctx context.Context, m *migrate.Migrate) error {
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("database migrations timed out: %w", err)
	}

	var closeOnce sync.Once
	closeMigrator := func() {
		closeOnce.Do(func() {
			_, _ = m.Close()
		})
	}
	defer closeMigrator()

	type upResult struct {
		err error
	}
	done := make(chan upResult, 1)
	go func() {
		err := m.Up()
		if err != nil && !errors.Is(err, migrate.ErrNoChange) {
			done <- upResult{err: fmt.Errorf("failed to run migrations: %w", err)}
			return
		}
		done <- upResult{}
	}()

	select {
	case <-ctx.Done():
		closeMigrator()
		return fmt.Errorf("database migrations timed out: %w", ctx.Err())
	case r := <-done:
		return r.err
	}
}

// GetStatus compares DB version to latest migration file.
func GetStatus(ctx context.Context, databaseURL, migrationsDir string) (Status, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	latest, err := LatestFileVersion(migrationsDir)
	if err != nil {
		return Status{}, err
	}
	m, err := newMigrator(ctx, databaseURL, migrationsDir)
	if err != nil {
		return Status{}, err
	}
	defer m.Close()

	var current uint
	dirty := false
	pending := false
	version, d, verr := m.Version()
	if verr != nil {
		if errors.Is(verr, migrate.ErrNilVersion) {
			pending = latest > 0
		} else {
			return Status{}, fmt.Errorf("failed to get migration version: %w", verr)
		}
	} else {
		current = version
		dirty = d
		pending = current < latest
	}
	return Status{
		CurrentVersion: current,
		LatestVersion:  latest,
		Dirty:          dirty,
		Pending:        pending,
	}, nil
}

// RunMigrations runs all pending migrations using golang-migrate.
// Returns true when at least one migration was applied.
func RunMigrations(databaseURL string) (bool, error) {
	return RunMigrationsFromDir(databaseURL, integration.DefaultMigrationsDir())
}

func errIfDirtyMigration(before Status) error {
	if before.Dirty {
		return fmt.Errorf("migration version %d is dirty; fix manually before running migrations", before.CurrentVersion)
	}
	return nil
}

func errIfPostMigrationVerifyFailed(statusErr error) error {
	if statusErr == nil {
		return nil
	}
	return fmt.Errorf("migrations ran but failed to verify status: %w", statusErr)
}

// RunMigrationsFromDir runs pending migrations from migrationsDir (relative or absolute).
func RunMigrationsFromDir(databaseURL, migrationsDir string) (bool, error) {
	return RunMigrationsFromDirContext(context.Background(), databaseURL, migrationsDir)
}

// RunMigrationsFromDirContext runs pending migrations with a caller-provided deadline.
func RunMigrationsFromDirContext(ctx context.Context, databaseURL, migrationsDir string) (bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	return runMigrationsFromDir(ctx, databaseURL, migrationsDir)
}

func runMigrationsFromDir(ctx context.Context, databaseURL, migrationsDir string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, fmt.Errorf("database migrations timed out: %w", err)
	}

	before, err := GetStatus(ctx, databaseURL, migrationsDir)
	if err != nil {
		return false, err
	}
	if err := errIfDirtyMigration(before); err != nil {
		return false, err
	}
	if !before.Pending {
		return false, nil
	}

	m, err := newMigrator(ctx, databaseURL, migrationsDir)
	if err != nil {
		return false, err
	}

	if err := runUpWithContext(ctx, m); err != nil {
		return false, err
	}

	after, err := GetStatus(ctx, databaseURL, migrationsDir)
	if verifyErr := errIfPostMigrationVerifyFailed(err); verifyErr != nil {
		return false, verifyErr
	}
	if after.Pending {
		return true, fmt.Errorf("migrations still pending after up (current=%d latest=%d dirty=%v)",
			after.CurrentVersion, after.LatestVersion, after.Dirty)
	}
	log.Printf("Database migrations applied (v%d -> v%d)", before.CurrentVersion, after.LatestVersion)
	return true, nil
}

// RunMigrationsFromEnv runs migrations using DATABASE_URL environment variable.
func RunMigrationsFromEnv() (bool, error) {
	databaseURL := integration.DatabaseURLFromEnv()
	if databaseURL == "" {
		return false, fmt.Errorf("DATABASE_URL environment variable is required")
	}
	return RunMigrations(databaseURL)
}

// GetMigrationVersion returns the current migration version.
func GetMigrationVersion(databaseURL string) (uint, bool, error) {
	m, err := newMigrator(context.Background(), databaseURL, integration.DefaultMigrationsDir())
	if err != nil {
		return 0, false, err
	}
	defer m.Close()

	version, dirty, err := m.Version()
	if err != nil {
		if errors.Is(err, migrate.ErrNilVersion) {
			return 0, false, nil
		}
		return 0, false, fmt.Errorf("failed to get migration version: %w", err)
	}
	return version, dirty, nil
}

// RollbackMigration rolls back the last migration.
func RollbackMigration(databaseURL string) error {
	m, err := newMigrator(context.Background(), databaseURL, integration.DefaultMigrationsDir())
	if err != nil {
		return err
	}
	defer m.Close()

	if err := m.Steps(-1); err != nil {
		return fmt.Errorf("failed to rollback migration: %w", err)
	}

	log.Println("Migration rollback completed successfully")
	return nil
}
