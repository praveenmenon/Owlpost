package fixture

import (
	"encoding/json"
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
// punch a hole in a longer secret. JSON and Go-quoted forms are also redacted
// because protojson diagnostics echo escaped representations.
func maskValues(msg string, vars map[string]string) string {
	if msg == "" || len(vars) == 0 {
		return msg
	}
	values := make([]string, 0, len(vars)*3)
	seen := make(map[string]bool, len(vars)*3)
	add := func(v string) {
		if v == "" || seen[v] {
			return
		}
		seen[v] = true
		values = append(values, v)
	}
	for _, v := range vars {
		add(v)
		for _, alt := range escapedValueForms(v) {
			add(alt)
		}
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

func escapedValueForms(v string) []string {
	if len(v) < 2 {
		return nil
	}
	var out []string
	if b, err := json.Marshal(v); err == nil && len(b) >= 2 {
		inner := string(b[1 : len(b)-1])
		if inner != v {
			out = append(out, inner, string(b))
		}
	}
	if q := strconv.Quote(v); len(q) >= 2 {
		inner := q[1 : len(q)-1]
		if inner != v {
			out = append(out, inner, q)
		}
	}
	return out
}

func lineColToOffset(src []byte, line, col int) int64 {
	if line < 1 {
		line = 1
	}
	if col < 1 {
		col = 1
	}
	curLine, curCol := 1, 1
	for i := 0; i < len(src); {
		if curLine == line && curCol == col {
			return int64(i)
		}
		r, size := utf8.DecodeRune(src[i:])
		if r == '\n' {
			if curLine == line {
				return int64(i)
			}
			curLine++
			curCol = 1
		} else {
			curCol++
		}
		i += size
	}
	return int64(len(src))
}

func translateDecodePos(msg string, rewritten, orig []byte, marks posMarks) (string, int, int) {
	m := lineColRe.FindStringSubmatch(msg)
	if len(m) != 3 {
		return msg, 0, 0
	}
	rLine, _ := strconv.Atoi(m[1])
	rCol, _ := strconv.Atoi(m[2])
	off := lineColToOffset(rewritten, rLine, rCol)
	origOff := marks.origOffset(int(off))
	line, col := offsetLineCol(orig, int64(origOff))
	msg = strings.Replace(msg, m[0], fmt.Sprintf("line %d:%d", line, col), 1)
	return msg, line, col
}
