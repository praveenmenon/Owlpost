package cli

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
	"time"
)

const (
	// ExitOK is a successful validate or run.
	ExitOK = 0
	// ExitFail is a call that failed or returned an unexpected status.
	ExitFail = 1
	// ExitUsage is invalid input, configuration, or payload.
	ExitUsage = 2
	// ExitInterrupt is SIGINT/SIGTERM (128 + 2).
	ExitInterrupt = 130
)

const (
	defaultTimeout = 30 * time.Second
	envTargetName  = "OWLPOST_TARGET"
	envVarPrefix   = "OWLPOST_VAR_"
	maxEnvBytes    = 1 << 20
	maxCACertBytes = 1 << 20
)

// Main is the standalone owlpost entry. args[0] is the subcommand.
func Main(args []string, stdout, stderr io.Writer, environ []string) int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return Execute(ctx, args, stdout, stderr, environ)
}

// Execute runs a command under ctx. Tests use this to inject cancellation.
func Execute(ctx context.Context, args []string, stdout, stderr io.Writer, environ []string) int {
	if stdout == nil {
		stdout = io.Discard
	}
	if stderr == nil {
		stderr = io.Discard
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if len(args) == 0 {
		printRootUsage(stderr)
		return ExitUsage
	}
	switch args[0] {
	case "validate":
		return cmdValidate(ctx, args[1:], stdout, stderr, environ)
	case "run":
		return cmdRun(ctx, args[1:], stdout, stderr, environ)
	case "version":
		return cmdVersion(stdout)
	case "help", "-h", "-help", "--help":
		printRootUsage(stdout)
		return ExitOK
	default:
		fmt.Fprintf(stderr, "unknown command %q\n", args[0])
		printRootUsage(stderr)
		return ExitUsage
	}
}

func interruptCode(ctx context.Context, stdout, stderr io.Writer, opts *options, vars map[string]string, fixtures []item) int {
	if ctx == nil || ctx.Err() == nil {
		return 0
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return writeReport(stdout, stderr, opts, report{OK: false, Error: "interrupted", Fixtures: fixtures}, ExitInterrupt)
	}
	return writeConfigError(stdout, stderr, opts, vars, ctx.Err())
}

func printRootUsage(w io.Writer) {
	fmt.Fprint(w, `owlpost validates and runs portable gRPC fixtures.

Usage:
  owlpost validate [flags] <path>
  owlpost run [flags] <path>
  owlpost version

<path> is a fixture directory or a payload JSON file.
`)
}
