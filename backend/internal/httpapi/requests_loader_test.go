package httpapi

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
)

func TestWrapRequestRowScanError(t *testing.T) {
	if wrapRequestRowScanError(nil) != nil {
		t.Fatal("expected nil for nil input")
	}
	root := sql.ErrNoRows
	wrapped := wrapRequestRowScanError(root)
	if wrapped == nil {
		t.Fatal("expected wrapped error")
	}
	if !strings.Contains(wrapped.Error(), "scan request row") {
		t.Fatalf("unexpected message: %v", wrapped)
	}
	if !errors.Is(wrapped, root) {
		t.Fatalf("expected errors.Is(wrapped, root), got %v", wrapped)
	}
}
