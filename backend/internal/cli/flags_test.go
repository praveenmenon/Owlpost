package cli

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestParseFlagsBeforeAndAfterPath(t *testing.T) {
	tests := []struct {
		name string
		args []string
	}{
		{"flags before", []string{"--output", "json", "--timeout", "5s", "fixtures"}},
		{"flags after", []string{"fixtures", "--output", "json", "--timeout", "5s"}},
		{"split", []string{"--output", "json", "fixtures", "--timeout", "5s"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var stderr bytes.Buffer
			opts, code := parseCommandFlags("run", tt.args, &stderr, false)
			if code != 0 || opts == nil {
				t.Fatalf("code=%d stderr=%s", code, stderr.String())
			}
			if opts.path != "fixtures" {
				t.Errorf("path=%q", opts.path)
			}
			if opts.output != "json" {
				t.Errorf("output=%q", opts.output)
			}
			if opts.timeout != 5*time.Second {
				t.Errorf("timeout=%s", opts.timeout)
			}
		})
	}
}

func TestParseFlagsRejectsTwoPaths(t *testing.T) {
	var stderr bytes.Buffer
	_, code := parseCommandFlags("validate", []string{"a", "b"}, &stderr, true)
	if code != ExitUsage {
		t.Fatalf("code=%d, want %d", code, ExitUsage)
	}
	requireContains(t, stderr.String(), "only one path")
}

func TestParseFlagsTimeoutIntegerSeconds(t *testing.T) {
	var stderr bytes.Buffer
	opts, code := parseCommandFlags("run", []string{"dir", "--timeout", "12"}, &stderr, false)
	if code != 0 {
		t.Fatalf("code=%d stderr=%s", code, stderr.String())
	}
	if opts.timeout != 12*time.Second {
		t.Fatalf("timeout=%s", opts.timeout)
	}
}

func TestParseFlagsRepeatableVar(t *testing.T) {
	var stderr bytes.Buffer
	opts, code := parseCommandFlags("validate", []string{"--var", "A=1", "dir", "--var", "B=2"}, &stderr, true)
	if code != 0 {
		t.Fatalf("code=%d stderr=%s", code, stderr.String())
	}
	if opts.vars["A"] != "1" || opts.vars["B"] != "2" {
		t.Fatalf("vars=%v", opts.vars)
	}
}

func TestParseFlagsAllowPartialValidateOnly(t *testing.T) {
	var stderr bytes.Buffer
	opts, code := parseCommandFlags("validate", []string{"dir", "--allow-partial"}, &stderr, true)
	if code != 0 || !opts.allowPartial {
		t.Fatalf("validate --allow-partial code=%d opts=%v stderr=%s", code, opts, stderr.String())
	}
	stderr.Reset()
	_, code = parseCommandFlags("run", []string{"dir", "--allow-partial"}, &stderr, false)
	if code != ExitUsage {
		t.Fatalf("run --allow-partial code=%d, want %d", code, ExitUsage)
	}
	if !strings.Contains(stderr.String(), "allow-partial") && !strings.Contains(stderr.String(), "flag provided but not defined") {
		t.Fatalf("stderr=%q", stderr.String())
	}
}

func TestParseFlagsHelp(t *testing.T) {
	var stderr bytes.Buffer
	opts, code := parseCommandFlags("validate", []string{"-h"}, &stderr, true)
	if opts != nil || code != ExitOK {
		t.Fatalf("help: opts=%v code=%d", opts, code)
	}
}

func TestParseFlagsInvalidOutput(t *testing.T) {
	var stderr bytes.Buffer
	_, code := parseCommandFlags("run", []string{"dir", "--output", "xml"}, &stderr, false)
	if code != ExitUsage {
		t.Fatalf("code=%d", code)
	}
}

func TestUnknownCommand(t *testing.T) {
	_, stderr, code := execCLI(t, nil, []string{"export"}, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d", code)
	}
	requireContains(t, stderr, "unknown command")
}

func TestNoArgs(t *testing.T) {
	_, stderr, code := execCLI(t, nil, nil, nil)
	if code != ExitUsage {
		t.Fatalf("code=%d", code)
	}
	requireContains(t, stderr, "Usage:")
}
