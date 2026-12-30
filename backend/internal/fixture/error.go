package fixture

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

var lineColRe = regexp.MustCompile(`line (\d+):(\d+)`)

// Error describes a failure preparing one fixture payload.
type Error struct {
	Payload string
	RPC     string
	Line    int
	Column  int
	Msg     string
}

func (e *Error) Error() string {
	if e == nil {
		return ""
	}
	loc := e.Payload
	if e.Line > 0 {
		if e.Column > 0 {
			loc = fmt.Sprintf("%s:%d:%d", e.Payload, e.Line, e.Column)
		} else {
			loc = fmt.Sprintf("%s:%d", e.Payload, e.Line)
		}
	}
	if e.RPC != "" {
		return fmt.Sprintf("%s (%s): %s", loc, e.RPC, e.Msg)
	}
	if loc == "" {
		return e.Msg
	}
	return fmt.Sprintf("%s: %s", loc, e.Msg)
}

// MultiError reports every fixture that failed Prepare.
type MultiError struct {
	Errors []*Error
}

func (m *MultiError) Error() string {
	if m == nil || len(m.Errors) == 0 {
		return ""
	}
	parts := make([]string, 0, len(m.Errors))
	for _, e := range m.Errors {
		if e == nil {
			continue
		}
		parts = append(parts, e.Error())
	}
	return strings.Join(parts, "\n")
}

func (m *MultiError) Unwrap() []error {
	if m == nil {
		return nil
	}
	out := make([]error, 0, len(m.Errors))
	for _, e := range m.Errors {
		if e != nil {
			out = append(out, e)
		}
	}
	return out
}

func prepareError(entry Entry, msg string, vars map[string]string) *Error {
	e := &Error{
		Payload: entry.Payload,
		RPC:     entry.RPC,
		Msg:     maskValues(msg, vars),
	}
	if m := lineColRe.FindStringSubmatch(msg); len(m) == 3 {
		e.Line, _ = strconv.Atoi(m[1])
		e.Column, _ = strconv.Atoi(m[2])
	}
	return e
}

func prepareErrorAt(entry Entry, msg string, line, col int, vars map[string]string) *Error {
	e := prepareError(entry, msg, vars)
	if line > 0 {
		e.Line = line
		e.Column = col
	}
	return e
}

func offsetLineCol(src []byte, offset int64) (line, col int) {
	line, col = 1, 1
	if offset < 0 {
		return line, col
	}
	var i int64
	for i < offset && i < int64(len(src)) {
		r, size := utf8.DecodeRune(src[i:])
		if r == '\n' {
			line++
			col = 1
		} else {
			col++
		}
		i += int64(size)
	}
	return line, col
}

// maskValues replaces resolved variable values in error text so secrets never
// appear in output. Longer values are replaced first so a short token cannot
// punch a hole in a longer secret.
func maskValues(msg string, vars map[string]string) string {
	if msg == "" || len(vars) == 0 {
		return msg
	}
	values := make([]string, 0, len(vars))
	seen := make(map[string]bool, len(vars))
	for _, v := range vars {
		if v == "" || seen[v] {
			continue
		}
		seen[v] = true
		values = append(values, v)
	}
	sort.Slice(values, func(i, j int) bool {
		if len(values[i]) != len(values[j]) {
			return len(values[i]) > len(values[j])
		}
		return values[i] < values[j]
	})
	for _, v := range values {
		msg = strings.ReplaceAll(msg, v, "***")
	}
	return msg
}
