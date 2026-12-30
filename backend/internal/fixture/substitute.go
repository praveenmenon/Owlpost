package fixture

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"google.golang.org/protobuf/reflect/protoreflect"
)

var (
	varRe      = regexp.MustCompile(`\{\{\s*([^{}]+?)\s*\}\}`)
	wholeVarRe = regexp.MustCompile(`^\{\{\s*([^{}]+?)\s*\}\}$`)
)

const (
	wktAny       = "google.protobuf.Any"
	wktStruct    = "google.protobuf.Struct"
	wktValue     = "google.protobuf.Value"
	wktListValue = "google.protobuf.ListValue"
	wktTimestamp = "google.protobuf.Timestamp"
	wktDuration  = "google.protobuf.Duration"
	wktFieldMask = "google.protobuf.FieldMask"
	wktEmpty     = "google.protobuf.Empty"
)

type subResult struct {
	JSON     []byte
	Src      []byte
	marks    posMarks
	Missing  []string
	Partials bool
}

type posMarks struct {
	rew  []int
	orig []int
}

func (p *posMarks) add(rew, orig int) {
	if p == nil {
		return
	}
	if n := len(p.rew); n > 0 && p.rew[n-1] == rew {
		return
	}
	p.rew = append(p.rew, rew)
	p.orig = append(p.orig, orig)
}

func (p posMarks) origOffset(rew int) int {
	if len(p.rew) == 0 {
		return rew
	}
	i := sort.SearchInts(p.rew, rew+1) - 1
	if i < 0 {
		return p.orig[0]
	}
	return p.orig[i] + (rew - p.rew[i])
}

type subCtx struct {
	src          []byte
	dec          *json.Decoder
	vars         map[string]string
	allowPartial bool
	missing      []string
	missingSet   map[string]bool
	origAt       int
	copied       int
	marks        posMarks
	types        *typeResolver
}

func (c *subCtx) addMissing(name string) {
	if name == "" || c.missingSet[name] {
		return
	}
	if c.missingSet == nil {
		c.missingSet = map[string]bool{}
	}
	c.missingSet[name] = true
	c.missing = append(c.missing, name)
}

func skipJSONToToken(src []byte, i int) int {
	for i < len(src) {
		switch src[i] {
		case ' ', '\t', '\n', '\r', ',', ':':
			i++
		default:
			return i
		}
	}
	return i
}

func (c *subCtx) token() (json.Token, error) {
	start := skipJSONToToken(c.src, int(c.dec.InputOffset()))
	tok, err := c.dec.Token()
	c.origAt = start
	return tok, err
}

func (c *subCtx) tokenEnd() int {
	end := int(c.dec.InputOffset())
	if end > len(c.src) {
		return len(c.src)
	}
	if end < 0 {
		return 0
	}
	return end
}

func (c *subCtx) copyTo(buf *bytes.Buffer, to int) {
	if to > len(c.src) {
		to = len(c.src)
	}
	if to <= c.copied {
		return
	}
	c.marks.add(buf.Len(), c.copied)
	buf.Write(c.src[c.copied:to])
	c.copied = to
}

func (c *subCtx) keepToken(buf *bytes.Buffer) {
	c.copyTo(buf, c.tokenEnd())
}

func (c *subCtx) replaceToken(buf *bytes.Buffer, repl string) {
	c.copyTo(buf, c.origAt)
	c.marks.add(buf.Len(), c.origAt)
	buf.WriteString(repl)
	c.copied = c.tokenEnd()
	if c.copied < c.origAt {
		c.copied = c.origAt
	}
}

func substitutePayload(src []byte, md protoreflect.MessageDescriptor, vars map[string]string, allowPartial bool, types *typeResolver) (subResult, error) {
	src = bytes.TrimPrefix(src, []byte{0xEF, 0xBB, 0xBF})
	if len(bytes.TrimSpace(src)) == 0 {
		return subResult{}, fmt.Errorf("payload is empty")
	}
	if vars == nil {
		vars = map[string]string{}
	}
	dec := json.NewDecoder(bytes.NewReader(src))
	dec.UseNumber()
	c := &subCtx{
		src:          src,
		dec:          dec,
		vars:         vars,
		allowPartial: allowPartial,
		missingSet:   map[string]bool{},
		types:        types,
	}
	var buf bytes.Buffer
	if err := rewriteValue(c, &buf, md, nil, false, false, false); err != nil {
		return subResult{}, err
	}
	if err := skipTrailing(c); err != nil {
		return subResult{}, err
	}
	c.copyTo(&buf, len(src))
	res := subResult{JSON: buf.Bytes(), Src: src, marks: c.marks, Missing: c.missing, Partials: len(c.missing) > 0}
	if len(c.missing) > 0 && !allowPartial {
		return res, fmt.Errorf("unresolved payload variables: %s", strings.Join(c.missing, ", "))
	}
	return res, nil
}

func skipTrailing(c *subCtx) error {
	tok, err := c.dec.Token()
	if err == io.EOF {
		return nil
	}
	if err != nil {
		return jsonPosError(c, err)
	}
	line, col := offsetLineCol(c.src, c.dec.InputOffset())
	return &posError{line: line, col: col, msg: fmt.Sprintf("trailing JSON after payload, unexpected %v", tok)}
}

func rewriteValue(c *subCtx, buf *bytes.Buffer, md protoreflect.MessageDescriptor, fd protoreflect.FieldDescriptor, inAny, free, elem bool) error {
	tok, err := c.token()
	if err != nil {
		return jsonPosError(c, err)
	}
	switch v := tok.(type) {
	case json.Delim:
		switch v {
		case '{':
			c.keepToken(buf)
			return rewriteObject(c, buf, md, fd, inAny, free)
		case '[':
			c.keepToken(buf)
			return rewriteArray(c, buf, fd, inAny, free)
		default:
			return jsonPosError(c, fmt.Errorf("unexpected delimiter %q", v))
		}
	case string:
		return writeStringValue(c, buf, v, fd, inAny, free, elem)
	case bool, json.Number, nil, float64:
		c.keepToken(buf)
		return nil
	default:
		return jsonPosError(c, fmt.Errorf("unexpected JSON token %T", v))
	}
}

func rewriteObject(c *subCtx, buf *bytes.Buffer, md protoreflect.MessageDescriptor, fd protoreflect.FieldDescriptor, inAny, free bool) error {
	modeAny, modeFree, childMD, mapVal := objectMode(md, fd, inAny, free)
	packedAny := false
	if messageName(md, fd) == wktAny {
		if url := peekAnyTypeURL(c.src, c.origAt, c.vars); url != "" {
			if inner := messageFromURL(c.types, url); inner != nil {
				if string(inner.FullName()) == wktAny {
					packedAny = true
				} else {
					childMD = inner
					modeFree = false
				}
			}
		}
	}
	seen := map[string]bool{}
	for c.dec.More() {
		keyTok, err := c.token()
		if err != nil {
			return jsonPosError(c, err)
		}
		key, ok := keyTok.(string)
		if !ok {
			return jsonPosError(c, fmt.Errorf("object key is not a string"))
		}
		if seen[key] {
			line, col := offsetLineCol(c.src, c.dec.InputOffset())
			return &posError{line: line, col: col, msg: fmt.Sprintf("duplicate key %q", key)}
		}
		seen[key] = true
		c.keepToken(buf)

		if packedAny && key == "value" {
			anyMD := messageFromURL(c.types, "type.googleapis.com/"+wktAny)
			if err := rewriteValue(c, buf, anyMD, nil, true, false, false); err != nil {
				return err
			}
			continue
		}

		var childFd protoreflect.FieldDescriptor
		childFree := modeFree
		childAny := modeAny
		var nextMD protoreflect.MessageDescriptor
		switch {
		case mapVal != nil:
			childFd = mapVal
		case childMD != nil:
			childFd = lookupField(childMD, key)
			if childFd != nil && childFd.Kind() == protoreflect.MessageKind {
				nextMD = childFd.Message()
			}
		default:
			childFree = true
		}
		if err := rewriteValue(c, buf, nextMD, childFd, childAny, childFree, false); err != nil {
			return err
		}
	}
	if _, err := expectDelim(c, '}'); err != nil {
		return err
	}
	c.keepToken(buf)
	return nil
}

func rewriteArray(c *subCtx, buf *bytes.Buffer, fd protoreflect.FieldDescriptor, inAny, free bool) error {
	elemFd := fd
	elemFree := free
	if fd != nil && fd.Kind() == protoreflect.MessageKind {
		switch string(fd.Message().FullName()) {
		case wktListValue, wktValue:
			elemFd = nil
			elemFree = true
		}
	}
	for c.dec.More() {
		var elemMD protoreflect.MessageDescriptor
		if elemFd != nil && elemFd.Kind() == protoreflect.MessageKind {
			elemMD = elemFd.Message()
		}
		if err := rewriteValue(c, buf, elemMD, elemFd, inAny, elemFree, true); err != nil {
			return err
		}
	}
	if _, err := expectDelim(c, ']'); err != nil {
		return err
	}
	c.keepToken(buf)
	return nil
}

func objectMode(md protoreflect.MessageDescriptor, fd protoreflect.FieldDescriptor, inAny, free bool) (modeAny, modeFree bool, child protoreflect.MessageDescriptor, mapVal protoreflect.FieldDescriptor) {
	modeAny = inAny
	modeFree = free
	name := messageName(md, fd)
	switch {
	case fd != nil && fd.IsMap():
		mapVal = fd.MapValue()
		return modeAny, false, nil, mapVal
	case name == wktAny:
		return true, true, nil, nil
	case name == wktStruct || name == wktValue:
		return modeAny, true, nil, nil
	case fd != nil && fd.Kind() == protoreflect.MessageKind:
		return modeAny, false, fd.Message(), nil
	case md != nil:
		return modeAny, false, md, nil
	default:
		return modeAny, true, nil, nil
	}
}

func messageName(md protoreflect.MessageDescriptor, fd protoreflect.FieldDescriptor) string {
	if fd != nil && fd.Kind() == protoreflect.MessageKind && !fd.IsMap() {
		return string(fd.Message().FullName())
	}
	if md != nil {
		return string(md.FullName())
	}
	return ""
}

func expectDelim(c *subCtx, want json.Delim) (json.Delim, error) {
	tok, err := c.token()
	if err != nil {
		return 0, jsonPosError(c, err)
	}
	d, ok := tok.(json.Delim)
	if !ok || d != want {
		return 0, jsonPosError(c, fmt.Errorf("expected %q, got %v", want, tok))
	}
	return d, nil
}

func writeStringValue(c *subCtx, buf *bytes.Buffer, s string, fd protoreflect.FieldDescriptor, inAny, free, elem bool) error {
	matches := varRe.FindAllStringSubmatchIndex(s, -1)
	if len(matches) == 0 {
		c.keepToken(buf)
		return nil
	}
	fieldExists := fd != nil || free
	if whole := wholeVarRe.FindStringSubmatch(s); whole != nil {
		name := strings.TrimSpace(whole[1])
		if val, ok := c.vars[name]; ok {
			if err := writeResolvedWhole(c, buf, val, fd, elem); err != nil {
				return posWrap(c, err)
			}
			return nil
		}
		if err := checkUnresolved(name, fieldExists, inAny); err != nil {
			return posWrap(c, err)
		}
		c.addMissing(name)
		if !c.allowPartial {
			c.keepToken(buf)
			return nil
		}
		if err := writeStandIn(c, buf, fd, free, elem); err != nil {
			return posWrap(c, err)
		}
		return nil
	}

	var b strings.Builder
	last := 0
	for _, m := range matches {
		b.WriteString(s[last:m[0]])
		name := strings.TrimSpace(s[m[2]:m[3]])
		if val, ok := c.vars[name]; ok {
			b.WriteString(val)
		} else {
			if err := checkUnresolved(name, fieldExists, inAny); err != nil {
				return posWrap(c, err)
			}
			c.addMissing(name)
			if !c.allowPartial {
				b.WriteString(s[m[0]:m[1]])
			}
		}
		last = m[1]
	}
	b.WriteString(s[last:])
	enc, err := json.Marshal(b.String())
	if err != nil {
		return posWrap(c, err)
	}
	c.replaceToken(buf, string(enc))
	return nil
}

func checkUnresolved(name string, fieldExists, inAny bool) error {
	if inAny {
		return fmt.Errorf("cannot fill unresolved variable %s inside google.protobuf.Any", name)
	}
	if !fieldExists {
		return fmt.Errorf("unresolved variable %s: field does not exist", name)
	}
	return nil
}

func shouldEmitJSONBool(fd protoreflect.FieldDescriptor, elem bool) bool {
	if fd == nil {
		return false
	}
	if !elem && (fd.IsList() || fd.IsMap()) {
		return false
	}
	if fd.Kind() == protoreflect.BoolKind {
		return true
	}
	return fd.Kind() == protoreflect.MessageKind && string(fd.Message().FullName()) == "google.protobuf.BoolValue"
}

func writeResolvedWhole(c *subCtx, buf *bytes.Buffer, val string, fd protoreflect.FieldDescriptor, elem bool) error {
	if shouldEmitJSONBool(fd, elem) {
		b, err := strconv.ParseBool(val)
		if err != nil {
			return fmt.Errorf("bool placeholder did not resolve to true or false")
		}
		if b {
			c.replaceToken(buf, "true")
		} else {
			c.replaceToken(buf, "false")
		}
		return nil
	}
	enc, err := json.Marshal(val)
	if err != nil {
		return err
	}
	c.replaceToken(buf, string(enc))
	return nil
}

func peekAnyTypeURL(src []byte, open int, vars map[string]string) string {
	if open < 0 || open >= len(src) || src[open] != '{' {
		return ""
	}
	dec := json.NewDecoder(bytes.NewReader(src[open:]))
	var raw json.RawMessage
	if err := dec.Decode(&raw); err != nil {
		return ""
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return ""
	}
	typeRaw, ok := obj["@type"]
	if !ok {
		return ""
	}
	var s string
	if err := json.Unmarshal(typeRaw, &s); err != nil {
		return ""
	}
	return expandPlaceholders(s, vars)
}

func expandPlaceholders(s string, vars map[string]string) string {
	matches := varRe.FindAllStringSubmatchIndex(s, -1)
	if len(matches) == 0 {
		return s
	}
	var b strings.Builder
	last := 0
	for _, m := range matches {
		b.WriteString(s[last:m[0]])
		name := strings.TrimSpace(s[m[2]:m[3]])
		val, ok := vars[name]
		if !ok {
			return ""
		}
		b.WriteString(val)
		last = m[1]
	}
	b.WriteString(s[last:])
	return b.String()
}

func messageFromURL(types *typeResolver, url string) protoreflect.MessageDescriptor {
	if types == nil || url == "" {
		return nil
	}
	mt, err := types.FindMessageByURL(url)
	if err != nil || mt == nil {
		return nil
	}
	return mt.Descriptor()
}

func writeStandIn(c *subCtx, buf *bytes.Buffer, fd protoreflect.FieldDescriptor, free, elem bool) error {
	repl, err := standInJSON(fd, free, elem)
	if err != nil {
		return err
	}
	c.replaceToken(buf, repl)
	return nil
}

func standInJSON(fd protoreflect.FieldDescriptor, free, elem bool) (string, error) {
	if fd == nil {
		if free {
			return `""`, nil
		}
		return "", fmt.Errorf("cannot build a stand-in for an unknown field")
	}
	if !elem && fd.IsList() {
		return "[]", nil
	}
	if !elem && fd.IsMap() {
		return "{}", nil
	}
	switch fd.Kind() {
	case protoreflect.BoolKind:
		return "false", nil
	case protoreflect.StringKind, protoreflect.BytesKind:
		return `""`, nil
	case protoreflect.EnumKind:
		if ev := fd.Enum().Values().ByNumber(0); ev != nil {
			b, err := json.Marshal(string(ev.Name()))
			if err != nil {
				return "", err
			}
			return string(b), nil
		}
		return "0", nil
	case protoreflect.MessageKind:
		name := string(fd.Message().FullName())
		switch name {
		case wktAny:
			return "", fmt.Errorf("cannot build a stand-in for google.protobuf.Any")
		case wktTimestamp:
			return `"1970-01-01T00:00:00Z"`, nil
		case wktDuration:
			return `"0s"`, nil
		case wktFieldMask:
			return `""`, nil
		case wktValue:
			return "null", nil
		case wktListValue:
			return "[]", nil
		case wktStruct, wktEmpty:
			return "{}", nil
		case "google.protobuf.BoolValue":
			return "false", nil
		case "google.protobuf.StringValue", "google.protobuf.BytesValue":
			return `""`, nil
		case "google.protobuf.Int32Value", "google.protobuf.Int64Value",
			"google.protobuf.UInt32Value", "google.protobuf.UInt64Value",
			"google.protobuf.FloatValue", "google.protobuf.DoubleValue":
			return `"0"`, nil
		default:
			return "{}", nil
		}
	default:
		return `"0"`, nil
	}
}

func lookupField(md protoreflect.MessageDescriptor, key string) protoreflect.FieldDescriptor {
	if md == nil {
		return nil
	}
	fields := md.Fields()
	if fd := fields.ByJSONName(key); fd != nil {
		return fd
	}
	if fd := fields.ByName(protoreflect.Name(key)); fd != nil {
		return fd
	}
	if fd := fields.ByTextName(key); fd != nil {
		return fd
	}
	return nil
}

type posError struct {
	line int
	col  int
	msg  string
}

func (e *posError) Error() string {
	if e.line > 0 {
		return fmt.Sprintf("(line %d:%d): %s", e.line, e.col, e.msg)
	}
	return e.msg
}

func posWrap(c *subCtx, err error) error {
	if err == nil {
		return nil
	}
	if _, ok := err.(*posError); ok {
		return err
	}
	line, col := offsetLineCol(c.src, c.dec.InputOffset())
	return &posError{line: line, col: col, msg: err.Error()}
}

func jsonPosError(c *subCtx, err error) error {
	if err == nil {
		return nil
	}
	var offset int64
	if se, ok := err.(*json.SyntaxError); ok {
		offset = se.Offset
	} else {
		offset = c.dec.InputOffset()
	}
	line, col := offsetLineCol(c.src, offset)
	return &posError{line: line, col: col, msg: err.Error()}
}
