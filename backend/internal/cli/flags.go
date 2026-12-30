package cli

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

type options struct {
	target         string
	envFile        string
	vars           map[string]string
	timeout        time.Duration
	cacert         string
	output         string
	showResponse   bool
	allowPlaintext bool
	allowPartial   bool
	path           string
}

func parseCommandFlags(command string, args []string, stderr io.Writer, allowPartial bool) (*options, int) {
	opts := &options{
		vars:    map[string]string{},
		timeout: defaultTimeout,
		output:  "text",
	}
	remaining := args
	var path string
	for {
		fs := newFlagSet(command, stderr, opts, allowPartial)
		if err := fs.Parse(remaining); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				return nil, ExitOK
			}
			return nil, ExitUsage
		}
		rest := fs.Args()
		if len(rest) == 0 {
			break
		}
		if path != "" {
			fmt.Fprintf(stderr, "only one path is allowed\n")
			return nil, ExitUsage
		}
		path = rest[0]
		remaining = rest[1:]
	}
	if path == "" {
		fmt.Fprintf(stderr, "path is required\n")
		newFlagSet(command, stderr, opts, allowPartial).Usage()
		return nil, ExitUsage
	}
	switch strings.ToLower(strings.TrimSpace(opts.output)) {
	case "text":
		opts.output = "text"
	case "json":
		opts.output = "json"
	default:
		fmt.Fprintf(stderr, "invalid --output %q (want text or json)\n", opts.output)
		return nil, ExitUsage
	}
	if opts.timeout <= 0 {
		fmt.Fprintf(stderr, "timeout must be positive\n")
		return nil, ExitUsage
	}
	opts.path = path
	return opts, 0
}

func newFlagSet(command string, stderr io.Writer, opts *options, allowPartial bool) *flag.FlagSet {
	fs := flag.NewFlagSet("owlpost "+command, flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&opts.target, "target", opts.target, "gRPC target (`https://` or `http://`)")
	fs.StringVar(&opts.envFile, "env-file", opts.envFile, "environment YAML file")
	fs.Var(varFlag{m: &opts.vars}, "var", "set a variable (`NAME=VALUE`); repeatable")
	fs.Var(timeoutFlag{d: &opts.timeout}, "timeout", "per-call timeout (default 30s)")
	fs.StringVar(&opts.cacert, "cacert", opts.cacert, "PEM file with extra CA certificates")
	fs.StringVar(&opts.output, "output", opts.output, "output format (`text` or `json`)")
	fs.BoolVar(&opts.showResponse, "show-response", opts.showResponse, "print response bodies and status messages")
	fs.BoolVar(&opts.allowPlaintext, "allow-plaintext", opts.allowPlaintext, "allow auth metadata over plaintext to a non-loopback host")
	if allowPartial {
		fs.BoolVar(&opts.allowPartial, "allow-partial", opts.allowPartial, "fill unresolved payload variables with stand-ins")
	}
	fs.Usage = func() {
		fmt.Fprintf(fs.Output(), "Usage: owlpost %s [flags] <path>\n\n", command)
		fs.PrintDefaults()
	}
	return fs
}

type varFlag struct {
	m *map[string]string
}

func (f varFlag) String() string { return "" }

func (f varFlag) Set(s string) error {
	name, val, ok := strings.Cut(s, "=")
	name = strings.TrimSpace(name)
	if !ok || name == "" {
		return fmt.Errorf("--var must be NAME=VALUE")
	}
	if *f.m == nil {
		*f.m = map[string]string{}
	}
	(*f.m)[name] = val
	return nil
}

type timeoutFlag struct {
	d *time.Duration
}

func (f timeoutFlag) String() string {
	if f.d == nil {
		return defaultTimeout.String()
	}
	return f.d.String()
}

func (f timeoutFlag) Set(s string) error {
	s = strings.TrimSpace(s)
	if n, err := strconv.ParseInt(s, 10, 64); err == nil {
		if n <= 0 {
			return fmt.Errorf("timeout must be positive")
		}
		*f.d = time.Duration(n) * time.Second
		return nil
	}
	d, err := time.ParseDuration(s)
	if err != nil {
		return fmt.Errorf("invalid timeout %q", s)
	}
	if d <= 0 {
		return fmt.Errorf("timeout must be positive")
	}
	*f.d = d
	return nil
}

func jsonOutput(opts *options) bool {
	return opts != nil && opts.output == "json"
}
