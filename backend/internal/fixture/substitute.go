package fixture

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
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
	Missing  []string
	Partials bool
}

type subCtx struct {
	src          []byte
	dec          *json.Decoder
	vars         map[string]string
	allowPartial bool
	missing      []string
	missingSet   map[string]bool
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

func substitutePayload(src []byte, md protoreflect.MessageDescriptor, vars map[string]string, allowPartial bool) (subResult, error) {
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
	}
	var buf bytes.Buffer
	if err := rewriteValue(c, &buf, md, nil, false, false, false); err != nil {
		return subResult{}, err
	}
	if err := skipTrailing(c); err != nil {
		return subResult{}, err
	}
	res := subResult{JSON: buf.Bytes(), Missing: c.missing, Partials: len(c.missing) > 0}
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
	tok, err := c.dec.Token()
	if err != nil {
		return jsonPosError(c, err)
	}
	switch v := tok.(type) {
	case json.Delim:
		switch v {
		case '{':
			buf.WriteByte('{')
			return rewriteObject(c, buf, md, fd, inAny, free)
		case '[':
			buf.WriteByte('[')
			return rewriteArray(c, buf, fd, inAny, free)
		default:
			return jsonPosError(c, fmt.Errorf("unexpected delimiter %q", v))
		}
	case string:
		return writeStringValue(c, buf, v, fd, inAny, free, elem)
	case bool:
		if v {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
		return nil
	case json.Number:
		buf.WriteString(string(v))
		return nil
	case nil:
		buf.WriteString("null")
		return nil
	case float64:
		buf.WriteString(strconv.FormatFloat(v, 'g', -1, 64))
		return nil
	default:
		return jsonPosError(c, fmt.Errorf("unexpected JSON token %T", v))
	}
}

func rewriteObject(c *subCtx, buf *bytes.Buffer, md protoreflect.MessageDescriptor, fd protoreflect.FieldDescriptor, inAny, free bool) error {
	modeAny, modeFree, childMD, mapVal := objectMode(md, fd, inAny, free)
	first := true
	seen := map[string]bool{}
	for c.dec.More() {
		keyTok, err := c.dec.Token()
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
		if !first {
			buf.WriteByte(',')
		}
		first = false
		writeJSONString(buf, key)
		buf.WriteByte(':')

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
	buf.WriteByte('}')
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
	first := true
	for c.dec.More() {
		if !first {
			buf.WriteByte(',')
		}
		first = false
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
	buf.WriteByte(']')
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
	tok, err := c.dec.Token()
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
		writeJSONString(buf, s)
		return nil
	}
	fieldExists := fd != nil || free
	if whole := wholeVarRe.FindStringSubmatch(s); whole != nil {
		name := strings.TrimSpace(whole[1])
		if val, ok := c.vars[name]; ok {
			if err := writeResolvedWhole(buf, val, fd, elem); err != nil {
				return posWrap(c, err)
			}
			return nil
		}
		if err := checkUnresolved(name, fieldExists, inAny); err != nil {
			return posWrap(c, err)
		}
		c.addMissing(name)
		if !c.allowPartial {
			writeJSONString(buf, s)
			return nil
		}
		if err := writeStandIn(buf, fd, free, elem); err != nil {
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
	writeJSONString(buf, b.String())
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

func writeResolvedWhole(buf *bytes.Buffer, val string, fd protoreflect.FieldDescriptor, elem bool) error {
	if fd != nil && fd.Kind() == protoreflect.BoolKind && (elem || (!fd.IsList() && !fd.IsMap())) {
		b, err := strconv.ParseBool(val)
		if err != nil {
			return fmt.Errorf("bool placeholder did not resolve to true or false")
		}
		if b {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
		return nil
	}
	writeJSONString(buf, val)
	return nil
}

func writeStandIn(buf *bytes.Buffer, fd protoreflect.FieldDescriptor, free, elem bool) error {
	if fd == nil {
		if free {
			buf.WriteString(`""`)
			return nil
		}
		return fmt.Errorf("cannot build a stand-in for an unknown field")
	}
	if !elem && fd.IsList() {
		buf.WriteString("[]")
		return nil
	}
	if !elem && fd.IsMap() {
		buf.WriteString("{}")
		return nil
	}
	switch fd.Kind() {
	case protoreflect.BoolKind:
		buf.WriteString("false")
	case protoreflect.StringKind, protoreflect.BytesKind:
		buf.WriteString(`""`)
	case protoreflect.EnumKind:
		if ev := fd.Enum().Values().ByNumber(0); ev != nil {
			writeJSONString(buf, string(ev.Name()))
		} else {
			buf.WriteString("0")
		}
	case protoreflect.MessageKind:
		name := string(fd.Message().FullName())
		switch name {
		case wktAny:
			return fmt.Errorf("cannot build a stand-in for google.protobuf.Any")
		case wktTimestamp:
			writeJSONString(buf, "1970-01-01T00:00:00Z")
		case wktDuration:
			writeJSONString(buf, "0s")
		case wktFieldMask:
			writeJSONString(buf, "")
		case wktValue:
			buf.WriteString("null")
		case wktListValue:
			buf.WriteString("[]")
		case wktStruct, wktEmpty:
			buf.WriteString("{}")
		case "google.protobuf.BoolValue":
			buf.WriteString("false")
		case "google.protobuf.StringValue", "google.protobuf.BytesValue":
			buf.WriteString(`""`)
		case "google.protobuf.Int32Value", "google.protobuf.Int64Value",
			"google.protobuf.UInt32Value", "google.protobuf.UInt64Value",
			"google.protobuf.FloatValue", "google.protobuf.DoubleValue":
			writeJSONString(buf, "0")
		default:
			buf.WriteString("{}")
		}
	default:
		writeJSONString(buf, "0")
	}
	return nil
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

func writeJSONString(buf *bytes.Buffer, s string) {
	b, err := json.Marshal(s)
	if err != nil {
		buf.WriteString(`""`)
		return
	}
	buf.Write(b)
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
