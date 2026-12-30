package main

import (
	"bytes"
	"context"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/cli"
)

func TestExampleFixturesValidate(t *testing.T) {
	t.Parallel()
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	root := filepath.Clean(filepath.Join(filepath.Dir(thisFile), "..", "..", ".."))
	fixtures := filepath.Join(root, "examples", "orders", "fixtures")

	var stdout, stderr bytes.Buffer
	code := cli.Execute(context.Background(), []string{"validate", fixtures}, &stdout, &stderr, nil)
	if code != cli.ExitOK {
		t.Fatalf("validate %s exited %d\nstdout=%s\nstderr=%s", fixtures, code, stdout.String(), stderr.String())
	}
}
