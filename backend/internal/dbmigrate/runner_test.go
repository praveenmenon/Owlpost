package dbmigrate

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestLatestFileVersion(t *testing.T) {
	latest, err := LatestFileVersion("testdata/migrations")
	if err != nil {
		t.Fatalf("LatestFileVersion() error = %v", err)
	}
	if latest != 2 {
		t.Fatalf("expected latest version 2, got %d", latest)
	}
}

func TestErrIfDirtyMigration(t *testing.T) {
	t.Run("clean", func(t *testing.T) {
		if err := errIfDirtyMigration(Status{Dirty: false}); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})
	t.Run("dirty", func(t *testing.T) {
		err := errIfDirtyMigration(Status{Dirty: true, CurrentVersion: 4})
		if err == nil {
			t.Fatal("expected error for dirty migration")
		}
		if !strings.Contains(err.Error(), "dirty") {
			t.Fatalf("expected dirty message, got %v", err)
		}
		if !strings.Contains(err.Error(), "4") {
			t.Fatalf("expected version in message, got %v", err)
		}
	})
}

func TestRunMigrationsFromDirContextCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := RunMigrationsFromDirContext(ctx, "postgres://invalid", "testdata/migrations")
	if err == nil {
		t.Fatal("expected error for canceled context")
	}
	if !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("expected timeout message, got %v", err)
	}
}

func TestErrIfPostMigrationVerifyFailed(t *testing.T) {
	if err := errIfPostMigrationVerifyFailed(nil); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	root := errors.New("connection refused")
	wrapped := errIfPostMigrationVerifyFailed(root)
	if wrapped == nil {
		t.Fatal("expected wrapped error")
	}
	if !strings.Contains(wrapped.Error(), "failed to verify status") {
		t.Fatalf("unexpected message: %v", wrapped)
	}
	if !errors.Is(wrapped, root) {
		t.Fatalf("expected wrapped root cause, got %v", wrapped)
	}
}
