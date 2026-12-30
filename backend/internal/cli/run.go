package cli

import (
	"context"
	"errors"
	"io"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

func cmdRun(ctx context.Context, args []string, stdout, stderr io.Writer, environ []string) int {
	opts, code := parseCommandFlags("run", args, stderr, false)
	if opts == nil {
		return code
	}
	vars, envTarget, err := resolveVars(opts, environ)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, nil, err)
	}
	opts.vars = vars
	target, err := resolveTarget(opts.target, envTarget, environ)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}
	tls, err := tlsSettings(target, opts.cacert)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}

	in, err := locateInput(opts.path)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}
	man, entries, err := loadEntries(in)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}
	metadata := fixture.ResolveMetadata(man.Metadata, vars)
	if err := checkPlaintextAuth(target, metadata, opts.allowPlaintext); err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}
	reg, err := compileRegistry(man)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}

	prepOpts := fixture.Options{Vars: vars}
	results := make([]*fixture.Result, 0, len(entries))
	var failed []item
	for _, entry := range entries {
		res, err := fixture.Prepare(reg, man.Dir, entry, prepOpts)
		if err != nil {
			failed = append(failed, prepareItem(entry, err, vars))
			continue
		}
		results = append(results, res)
	}
	if len(failed) > 0 {
		rep := report{OK: false, Fixtures: failed, Error: "payload validation failed"}
		return writeReport(stdout, stderr, opts, rep, ExitUsage)
	}

	svc := newRunner(reg)
	rep := report{OK: true}
	exit := ExitOK
	for _, res := range results {
		if err := ctx.Err(); err != nil {
			if errors.Is(err, context.Canceled) {
				rep.OK = false
				rep.Error = "interrupted"
				return writeReport(stdout, stderr, opts, rep, ExitInterrupt)
			}
			return writeConfigError(stdout, stderr, opts, vars, err)
		}
		it, callErr := runOne(ctx, svc, reg, target, tls, metadata, res, opts, vars)
		if errors.Is(ctx.Err(), context.Canceled) {
			rep.OK = false
			rep.Error = "interrupted"
			if it.Payload != "" {
				rep.Fixtures = append(rep.Fixtures, it)
			}
			return writeReport(stdout, stderr, opts, rep, ExitInterrupt)
		}
		if callErr {
			rep.OK = false
			exit = ExitFail
		}
		rep.Fixtures = append(rep.Fixtures, it)
	}
	return writeReport(stdout, stderr, opts, rep, exit)
}

func runOne(ctx context.Context, svc *runner.Service, reg *registry.Service, target string, tls runner.TLSSettings, metadata map[string]string, res *fixture.Result, opts *options, vars map[string]string) (item, bool) {
	expect := res.Entry.ExpectCode()
	it := item{
		Payload:  res.Entry.Payload,
		RPC:      res.Entry.RPC,
		Expected: res.Entry.Expect,
	}
	callCtx, cancel := context.WithTimeout(ctx, opts.timeout)
	defer cancel()
	out, err := svc.RunUnary(callCtx, runner.UnaryCall{
		Target:       target,
		FullMethod:   res.Entry.RPC,
		Request:      res.Message,
		RequestDesc:  res.Method.Input(),
		ResponseDesc: res.Method.Output(),
		Metadata:     metadata,
		TLS:          tls,
	})
	if err != nil {
		ok := false
		it.OK = &ok
		it.Status = "error"
		it.Error = maskValues(err.Error(), vars)
		return it, true
	}
	got := statusName(out.Status)
	it.Status = got
	ok := out.Status == expect
	it.OK = &ok
	if opts.showResponse {
		it.Message = out.StatusMessage
		raw, err := marshalResponse(reg, out.Response)
		if err != nil {
			failed := false
			it.OK = &failed
			it.Error = maskValues("encode response: "+err.Error(), vars)
			return it, true
		}
		it.Response = raw
	}
	if !ok {
		return it, true
	}
	return it, false
}
