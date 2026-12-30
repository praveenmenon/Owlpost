package cli

import (
	"context"
	"io"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
)

func cmdValidate(ctx context.Context, args []string, stdout, stderr io.Writer, environ []string) int {
	opts, code := parseCommandFlags("validate", args, stderr, true)
	if opts == nil {
		return code
	}
	vars, _, err := resolveVars(opts, environ)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, nil, err)
	}
	opts.vars = vars
	if code := interruptCode(ctx, stdout, stderr, opts, vars, nil); code != 0 {
		return code
	}

	in, err := locateInput(opts.path)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}
	man, entries, err := loadEntries(in)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}
	reg, err := compileRegistry(man)
	if err != nil {
		return writeConfigError(stdout, stderr, opts, vars, err)
	}

	prepOpts := fixture.Options{Vars: vars, AllowPartial: opts.allowPartial}
	rep := report{OK: true, Warnings: literalAuthWarnings(man.Metadata)}
	for _, entry := range entries {
		if code := interruptCode(ctx, stdout, stderr, opts, vars, rep.Fixtures); code != 0 {
			return code
		}
		res, err := fixture.Prepare(reg, man.Dir, entry, prepOpts)
		if err != nil {
			rep.OK = false
			rep.Fixtures = append(rep.Fixtures, prepareItem(entry, err, vars))
			continue
		}
		it := item{
			Payload: res.Entry.Payload,
			RPC:     res.Entry.RPC,
			Status:  "valid",
		}
		if res.Partial {
			it.Status = "partial"
			it.Missing = append([]string(nil), res.Missing...)
		}
		rep.Fixtures = append(rep.Fixtures, it)
	}
	exit := ExitOK
	if !rep.OK {
		exit = ExitUsage
	}
	return writeReport(stdout, stderr, opts, rep, exit)
}

func prepareItem(entry fixture.Entry, err error, vars map[string]string) item {
	it := item{
		Payload: entry.Payload,
		RPC:     entry.RPC,
		Status:  "error",
		Error:   maskValues(err.Error(), vars),
	}
	if fe, ok := err.(*fixture.Error); ok {
		it.Payload = fe.Payload
		it.RPC = fe.RPC
		it.Error = fe.Msg
		it.Line = fe.Line
		it.Column = fe.Column
	}
	if me, ok := err.(*fixture.MultiError); ok && len(me.Errors) == 1 && me.Errors[0] != nil {
		fe := me.Errors[0]
		it.Payload = fe.Payload
		it.RPC = fe.RPC
		it.Error = fe.Msg
		it.Line = fe.Line
		it.Column = fe.Column
	}
	return it
}
