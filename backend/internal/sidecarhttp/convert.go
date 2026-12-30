package sidecarhttp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/praveenmenon/Owlpost/backend/internal/dotpath"
	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/runner"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

type convertReq struct {
	RPC          string            `json:"rpc" binding:"required"`
	Payload      string            `json:"payload" binding:"required"`
	Expect       string            `json:"expect"`
	Fields       []types.BodyField `json:"fields"`
	Metadata     map[string]string `json:"metadata"`
	ProtoPaths   []string          `json:"protoPaths"`
	ManifestText string            `json:"manifestText"`
}

type convertRes struct {
	JSON         string `json:"json"`
	ManifestText string `json:"manifestText"`
}

var (
	convertArrayIndexRe = regexp.MustCompile(`^([^[]+)\[(\d+)\]$`)
	convertWholeVarRe   = regexp.MustCompile(`^\{\{\s*([^{}]+?)\s*\}\}$`)
	convertVarRe        = regexp.MustCompile(`\{\{\s*([^{}]+?)\s*\}\}`)
)

func (s *State) handleFixtureConvert(c *gin.Context) {
	var req convertReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	reg, err := s.registry()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	run := runner.NewService(reg)
	run.SetLogger(zerolog.Nop())

	res, err := convertEditorRequest(reg, run, req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, res)
}

func convertEditorRequest(reg *registry.Service, run *runner.Service, req convertReq) (convertRes, error) {
	if int64(len(req.ManifestText)) > 1<<20 {
		return convertRes{}, fmt.Errorf("%s: file exceeds the %d byte limit", fixture.ManifestName, 1<<20)
	}
	payload, err := fixture.CleanPayloadPath(req.Payload)
	if err != nil {
		return convertRes{}, err
	}
	expect, err := fixture.CanonicalExpect(req.Expect)
	if err != nil {
		return convertRes{}, err
	}
	md, err := reg.GetMethodDescriptor(req.RPC)
	if err != nil {
		return convertRes{}, err
	}
	if md.IsStreamingClient() || md.IsStreamingServer() {
		return convertRes{}, fmt.Errorf("only unary RPCs are supported")
	}
	input := md.Input()

	fields := make([]types.BodyField, len(req.Fields))
	copy(fields, req.Fields)
	restores, err := prepareFieldsForEncode(input, fields)
	if err != nil {
		return convertRes{}, err
	}
	if err := rejectDroppedFields(input, fields); err != nil {
		return convertRes{}, err
	}

	encoded, err := run.EncodeBodyDescriptor(input, fields)
	if err != nil {
		return convertRes{}, fmt.Errorf("encode request: %w", err)
	}

	dyn := dynamicpb.NewMessage(input)
	if err := proto.Unmarshal(encoded, dyn); err != nil {
		return convertRes{}, fmt.Errorf("decode encoded request: %w", err)
	}
	jsonBytes, err := fixture.FormatPayloadJSON(dyn)
	if err != nil {
		return convertRes{}, err
	}
	if len(restores) > 0 {
		jsonBytes, err = restoreJSONPlaceholders(jsonBytes, restores)
		if err != nil {
			return convertRes{}, err
		}
	}

	manifestText, err := fixture.UpsertManifestText(req.ManifestText, fixture.Entry{
		Payload: payload,
		RPC:     registry.RPCName(md),
		Expect:  expect,
	}, req.ProtoPaths, req.Metadata)
	if err != nil {
		return convertRes{}, err
	}

	return convertRes{
		JSON:         string(jsonBytes),
		ManifestText: manifestText,
	}, nil
}

type placeholderRestore struct {
	jsonPath string
	value    string
}

func prepareFieldsForEncode(md protoreflect.MessageDescriptor, fields []types.BodyField) ([]placeholderRestore, error) {
	var restores []placeholderRestore
	seen := map[string]string{}
	for i := range fields {
		path := strings.TrimSpace(fields[i].Path)
		if path == "" {
			continue
		}
		resolved, err := resolveBodyPath(md, path)
		if err != nil {
			return nil, fmt.Errorf("field would be dropped: %s", path)
		}
		if resolved.wktJSONPath != "" {
			if valueHasPlaceholder(fields[i].Value) {
				return nil, fmt.Errorf("field would be dropped: %s", path)
			}
			continue
		}
		if err := prepareValue(resolved.fd, resolved.isElem, &fields[i].Value, resolved.jsonPath, &restores, seen); err != nil {
			return nil, err
		}
	}
	return restores, nil
}

func valueHasPlaceholder(v any) bool {
	switch x := v.(type) {
	case string:
		return convertVarRe.MatchString(x)
	case []any:
		for _, item := range x {
			if valueHasPlaceholder(item) {
				return true
			}
		}
	case map[string]any:
		for _, item := range x {
			if valueHasPlaceholder(item) {
				return true
			}
		}
	}
	return false
}

func prepareValue(fd protoreflect.FieldDescriptor, elem bool, v *any, jsonPath string, restores *[]placeholderRestore, seen map[string]string) error {
	if v == nil || *v == nil || fd == nil {
		return nil
	}
	if s, ok := (*v).(string); ok && convertVarRe.MatchString(s) && !looksLikeJSONStructure(s) {
		if isJSONStringKind(fd, elem) {
			return nil
		}
		return restoreWhole(fd, elem, v, jsonPath, s, restores, seen)
	}
	*v = parseStructuredValue(fd, elem, *v)
	if err := rejectWKTComponentPlaceholders(fd, *v, jsonPath); err != nil {
		return err
	}

	if !elem && fd.IsList() {
		arr, ok := asArray(*v)
		if !ok {
			return nil
		}
		for i := range arr {
			item := arr[i]
			if err := prepareValue(fd, true, &item, jsonPath+"["+strconv.Itoa(i)+"]", restores, seen); err != nil {
				return err
			}
			arr[i] = item
		}
		*v = arr
		return nil
	}
	if !elem && fd.IsMap() {
		obj, ok := asObject(*v)
		if !ok {
			return nil
		}
		valFd := fd.MapValue()
		for mk, mv := range obj {
			item := mv
			if err := prepareValue(valFd, true, &item, joinJSONPath(jsonPath, mk), restores, seen); err != nil {
				return err
			}
			obj[mk] = item
		}
		*v = obj
		return nil
	}

	if fd.Kind() == protoreflect.MessageKind && !isWKTJSONScalar(fd) && !isFreeFormJSONMessage(fd.Message()) {
		obj, ok := asObject(*v)
		if ok {
			for k, mv := range obj {
				childFd := lookupPathField(fd.Message(), k)
				if childFd == nil {
					continue
				}
				item := mv
				childPath := joinJSONPath(jsonPath, childFd.JSONName())
				if err := prepareValue(childFd, false, &item, childPath, restores, seen); err != nil {
					return err
				}
				obj[k] = item
			}
			*v = obj
			return nil
		}
	}

	s, ok := (*v).(string)
	if !ok || !convertVarRe.MatchString(s) {
		return nil
	}
	if isJSONStringKind(fd, elem) {
		return nil
	}
	return restoreWhole(fd, elem, v, jsonPath, s, restores, seen)
}

func restoreWhole(fd protoreflect.FieldDescriptor, elem bool, v *any, jsonPath, s string, restores *[]placeholderRestore, seen map[string]string) error {
	if !isWholeValuePlaceholder(s) {
		return fmt.Errorf("placeholder %s must be the whole value of %s", s, jsonPath)
	}
	if isRegularJSONObjectMessage(fd, elem) {
		return fmt.Errorf("placeholder %s cannot be restored on message field %s", s, jsonPath)
	}
	if prev, ok := seen[jsonPath]; ok && prev != s {
		return fmt.Errorf("conflicting placeholders on %s", jsonPath)
	}
	seen[jsonPath] = s
	standIn, err := standInValue(fd, false, elem)
	if err != nil {
		return fmt.Errorf("%s: %w", jsonPath, err)
	}
	*v = standIn
	*restores = append(*restores, placeholderRestore{jsonPath: jsonPath, value: s})
	return nil
}

func isWholeValuePlaceholder(s string) bool {
	return convertWholeVarRe.MatchString(strings.TrimSpace(s))
}

func isJSONStringKind(fd protoreflect.FieldDescriptor, elem bool) bool {
	if fd == nil {
		return false
	}
	if !elem && (fd.IsList() || fd.IsMap()) {
		return false
	}
	return fd.Kind() == protoreflect.StringKind
}

func isWKTJSONScalar(fd protoreflect.FieldDescriptor) bool {
	if fd == nil || fd.Kind() != protoreflect.MessageKind {
		return false
	}
	switch string(fd.Message().FullName()) {
	case "google.protobuf.Timestamp", "google.protobuf.Duration", "google.protobuf.FieldMask",
		"google.protobuf.BoolValue", "google.protobuf.StringValue", "google.protobuf.BytesValue",
		"google.protobuf.Int32Value", "google.protobuf.Int64Value",
		"google.protobuf.UInt32Value", "google.protobuf.UInt64Value",
		"google.protobuf.FloatValue", "google.protobuf.DoubleValue":
		return true
	default:
		return false
	}
}

func isRegularJSONObjectMessage(fd protoreflect.FieldDescriptor, elem bool) bool {
	if fd == nil || fd.Kind() != protoreflect.MessageKind {
		return false
	}
	if !elem && (fd.IsList() || fd.IsMap()) {
		return false
	}
	if isWKTJSONScalar(fd) || isFreeFormJSONMessage(fd.Message()) {
		return false
	}
	return true
}

func isFreeFormJSONMessage(md protoreflect.MessageDescriptor) bool {
	if md == nil {
		return false
	}
	switch string(md.FullName()) {
	case "google.protobuf.Struct", "google.protobuf.Value", "google.protobuf.ListValue", "google.protobuf.Any":
		return true
	default:
		return false
	}
}

func standInValue(fd protoreflect.FieldDescriptor, wktParent, elem bool) (any, error) {
	if wktParent {
		return 1, nil
	}
	if fd == nil {
		return "", fmt.Errorf("cannot build a stand-in for an unknown field")
	}
	if !elem && fd.IsList() {
		item, err := standInValue(fd, false, true)
		if err != nil {
			return nil, err
		}
		return []any{item}, nil
	}
	if !elem && fd.IsMap() {
		item, err := standInValue(fd.MapValue(), false, true)
		if err != nil {
			return nil, err
		}
		return map[string]any{standInMapKey(fd): item}, nil
	}
	switch fd.Kind() {
	case protoreflect.BoolKind:
		return true, nil
	case protoreflect.EnumKind:
		values := fd.Enum().Values()
		if values.Len() > 1 {
			return string(values.Get(1).Name()), nil
		}
		if values.Len() == 1 {
			return string(values.Get(0).Name()), nil
		}
		return int32(1), nil
	case protoreflect.BytesKind:
		return "YQ==", nil
	case protoreflect.StringKind:
		return "x", nil
	case protoreflect.MessageKind:
		switch string(fd.Message().FullName()) {
		case "google.protobuf.Timestamp":
			return "1970-01-02T00:00:00Z", nil
		case "google.protobuf.Duration":
			return "1s", nil
		case "google.protobuf.FieldMask":
			return "a", nil
		case "google.protobuf.BoolValue":
			return true, nil
		case "google.protobuf.StringValue":
			return "x", nil
		case "google.protobuf.BytesValue":
			return "YQ==", nil
		case "google.protobuf.Int32Value", "google.protobuf.Int64Value",
			"google.protobuf.UInt32Value", "google.protobuf.UInt64Value",
			"google.protobuf.FloatValue", "google.protobuf.DoubleValue":
			return 1, nil
		case "google.protobuf.Value":
			return 1, nil
		case "google.protobuf.ListValue":
			return []any{1}, nil
		case "google.protobuf.Struct":
			return map[string]any{"k": 1}, nil
		case "google.protobuf.Any":
			return nil, fmt.Errorf("cannot fill a placeholder inside google.protobuf.Any")
		default:
			return map[string]any{}, nil
		}
	default:
		return 1, nil
	}
}

func rejectDroppedFields(md protoreflect.MessageDescriptor, fields []types.BodyField) error {
	for _, f := range fields {
		path := strings.TrimSpace(f.Path)
		if path == "" {
			continue
		}
		if _, err := resolveBodyPath(md, path); err != nil {
			return fmt.Errorf("field would be dropped: %s", path)
		}
	}
	body, err := bodyMapFromFields(fields)
	if err != nil {
		return err
	}
	return walkMessage(md, body, "")
}

func bodyMapFromFields(fields []types.BodyField) (map[string]any, error) {
	items := make([]any, len(fields))
	for i, f := range fields {
		items[i] = map[string]any{"path": f.Path, "value": f.Value}
	}
	return dotpath.BuildFromFields(items)
}

func walkMessage(md protoreflect.MessageDescriptor, m map[string]any, instancePath string) error {
	if md == nil || m == nil {
		return nil
	}
	if isFreeFormJSONMessage(md) {
		return nil
	}
	oneofSeen := map[string]protoreflect.FieldNumber{}
	for k, v := range m {
		childPath := joinJSONPath(instancePath, k)
		fd := lookupPathField(md, k)
		if fd == nil {
			return fmt.Errorf("field would be dropped: %s", childPath)
		}
		if od := fd.ContainingOneof(); od != nil && !od.IsSynthetic() {
			name := string(od.Name())
			if prev, ok := oneofSeen[name]; ok && prev != fd.Number() {
				return fmt.Errorf("field would be dropped: %s", childPath)
			}
			oneofSeen[name] = fd.Number()
		}
		if err := walkValue(fd, v, childPath, false); err != nil {
			return err
		}
	}
	return nil
}

func walkValue(fd protoreflect.FieldDescriptor, v any, path string, elem bool) error {
	if fd == nil {
		return nil
	}
	v = parseStructuredValue(fd, elem, v)
	if v == nil {
		return nil
	}
	if err := rejectWKTComponentPlaceholders(fd, v, path); err != nil {
		return err
	}
	if !elem && fd.IsList() {
		arr, ok := asArray(v)
		if !ok {
			return nil
		}
		for i, item := range arr {
			if err := walkValue(fd, item, path+"["+strconv.Itoa(i)+"]", true); err != nil {
				return err
			}
		}
		return nil
	}
	if !elem && fd.IsMap() {
		obj, ok := asObject(v)
		if !ok {
			return nil
		}
		valFd := fd.MapValue()
		for mk, mv := range obj {
			if err := walkValue(valFd, mv, joinJSONPath(path, mk), true); err != nil {
				return err
			}
		}
		return nil
	}
	if fd.Kind() != protoreflect.MessageKind {
		return nil
	}
	if isFreeFormJSONMessage(fd.Message()) {
		return nil
	}
	obj, ok := asObject(v)
	if !ok {
		return nil
	}
	return walkMessage(fd.Message(), obj, path)
}

func parseStructuredValue(fd protoreflect.FieldDescriptor, elem bool, v any) any {
	s, ok := v.(string)
	if !ok || fd == nil {
		return v
	}
	if !elem && fd.IsList() {
		return parseJSONIfPrefix(s, '[')
	}
	if !elem && fd.IsMap() {
		return parseJSONIfPrefix(s, '{')
	}
	if fd.Kind() != protoreflect.MessageKind {
		return v
	}
	if isWKTJSONScalar(fd) {
		return v
	}
	switch string(fd.Message().FullName()) {
	case "google.protobuf.ListValue":
		return parseJSONIfPrefix(s, '[')
	case "google.protobuf.Struct", "google.protobuf.Any":
		return parseJSONIfPrefix(s, '{')
	case "google.protobuf.Value":
		str := strings.TrimSpace(s)
		if str == "" {
			return v
		}
		switch str[0] {
		case '{':
			return parseJSONIfPrefix(s, '{')
		case '[':
			return parseJSONIfPrefix(s, '[')
		default:
			return v
		}
	default:
		return parseJSONIfPrefix(s, '{')
	}
}

func rejectWKTComponentPlaceholders(fd protoreflect.FieldDescriptor, v any, path string) error {
	if fd == nil || fd.Kind() != protoreflect.MessageKind {
		return nil
	}
	switch string(fd.Message().FullName()) {
	case "google.protobuf.Timestamp", "google.protobuf.Duration":
	default:
		return nil
	}
	obj, ok := asObject(v)
	if !ok {
		return nil
	}
	for _, key := range []string{"seconds", "nanos"} {
		if valueHasPlaceholder(obj[key]) {
			return fmt.Errorf("field would be dropped: %s", joinJSONPath(path, key))
		}
	}
	return nil
}

func looksLikeJSONStructure(s string) bool {
	str := strings.TrimSpace(s)
	if str == "" || (str[0] != '{' && str[0] != '[') {
		return false
	}
	var out any
	return json.Unmarshal([]byte(str), &out) == nil
}

func parseJSONIfPrefix(s string, prefix byte) any {
	str := strings.TrimSpace(s)
	if str == "" || str[0] != prefix || convertWholeVarRe.MatchString(str) {
		return s
	}
	var out any
	if err := json.Unmarshal([]byte(str), &out); err != nil {
		return s
	}
	return out
}

func standInMapKey(fd protoreflect.FieldDescriptor) string {
	if fd == nil || fd.MapKey() == nil {
		return "k"
	}
	switch fd.MapKey().Kind() {
	case protoreflect.BoolKind:
		return "true"
	case protoreflect.StringKind:
		return "k"
	default:
		return "1"
	}
}

func asObject(v any) (map[string]any, bool) {
	switch m := v.(type) {
	case map[string]any:
		return m, true
	default:
		return nil, false
	}
}

func asArray(v any) ([]any, bool) {
	switch a := v.(type) {
	case []any:
		return a, true
	default:
		return nil, false
	}
}

type resolvedPath struct {
	fd          protoreflect.FieldDescriptor
	jsonPath    string
	wktJSONPath string
	isElem      bool
}

func resolveBodyPath(md protoreflect.MessageDescriptor, path string) (resolvedPath, error) {
	var out resolvedPath
	if md == nil || strings.TrimSpace(path) == "" {
		return out, fmt.Errorf("empty path")
	}
	cur := md
	jsonParts := make([]string, 0, 4)
	parts := strings.Split(path, ".")
	for i := 0; i < len(parts); i++ {
		name, index, isArr, err := splitPathPart(parts[i])
		if err != nil {
			return out, err
		}
		fd := lookupPathField(cur, name)
		if fd == nil {
			return out, fmt.Errorf("unknown field %s", name)
		}
		jsonName := fd.JSONName()
		if isArr {
			if !fd.IsList() {
				return out, fmt.Errorf("%s is not a repeated field", name)
			}
			jsonName = jsonName + "[" + strconv.Itoa(index) + "]"
		}
		jsonParts = append(jsonParts, jsonName)

		if fd.IsMap() && !isArr {
			if i == len(parts)-1 {
				out.fd = fd
				out.jsonPath = strings.Join(jsonParts, ".")
				out.isElem = false
				return out, nil
			}
			i++
			if i >= len(parts) {
				return out, fmt.Errorf("map field %s is missing a key", name)
			}
			keyName, keyIndex, keyArr, err := splitPathPart(parts[i])
			if err != nil {
				return out, err
			}
			if keyArr {
				jsonParts = append(jsonParts, keyName+"["+strconv.Itoa(keyIndex)+"]")
			} else {
				jsonParts = append(jsonParts, keyName)
			}
			val := fd.MapValue()
			if i == len(parts)-1 {
				out.fd = val
				out.jsonPath = strings.Join(jsonParts, ".")
				out.isElem = true
				return out, nil
			}
			if val.Kind() != protoreflect.MessageKind {
				return out, fmt.Errorf("extra path after %s", keyName)
			}
			cur = val.Message()
			if wktJSONName(cur) != "" {
				out.wktJSONPath = strings.Join(jsonParts, ".")
			}
			continue
		}

		if i == len(parts)-1 {
			out.fd = fd
			out.jsonPath = strings.Join(jsonParts, ".")
			out.isElem = isArr
			return out, nil
		}

		if fd.Kind() != protoreflect.MessageKind {
			return out, fmt.Errorf("extra path after %s", name)
		}
		cur = fd.Message()
		if wktJSONName(cur) != "" {
			out.wktJSONPath = strings.Join(jsonParts, ".")
		}
	}
	return out, fmt.Errorf("unknown field %s", path)
}

func wktJSONName(md protoreflect.MessageDescriptor) string {
	if md == nil {
		return ""
	}
	switch string(md.FullName()) {
	case "google.protobuf.Timestamp", "google.protobuf.Duration":
		return string(md.Name())
	default:
		return ""
	}
}

func lookupPathField(md protoreflect.MessageDescriptor, name string) protoreflect.FieldDescriptor {
	if md == nil {
		return nil
	}
	fields := md.Fields()
	if fd := fields.ByName(protoreflect.Name(name)); fd != nil {
		return fd
	}
	if fd := fields.ByJSONName(name); fd != nil {
		return fd
	}
	if fd := fields.ByTextName(name); fd != nil {
		return fd
	}
	return nil
}

func splitPathPart(part string) (name string, index int, isArr bool, err error) {
	part = strings.TrimSpace(part)
	if part == "" {
		return "", 0, false, fmt.Errorf("empty path segment")
	}
	m := convertArrayIndexRe.FindStringSubmatch(part)
	if m == nil {
		if strings.Contains(part, "[") {
			return "", 0, false, fmt.Errorf("invalid array access %s", part)
		}
		return part, 0, false, nil
	}
	idx, convErr := strconv.Atoi(m[2])
	if convErr != nil || idx < 0 {
		return "", 0, false, fmt.Errorf("invalid array index %s", part)
	}
	return m[1], idx, true, nil
}

func restoreJSONPlaceholders(src []byte, restores []placeholderRestore) ([]byte, error) {
	repl := make(map[string]string, len(restores))
	for _, r := range restores {
		if prev, ok := repl[r.jsonPath]; ok && prev != r.value {
			return nil, fmt.Errorf("conflicting placeholders on %s", r.jsonPath)
		}
		repl[r.jsonPath] = r.value
	}
	src = bytes.TrimSpace(src)
	dec := json.NewDecoder(bytes.NewReader(src))
	dec.UseNumber()
	hit := make(map[string]struct{}, len(repl))
	var buf bytes.Buffer
	if err := copyJSONValue(dec, &buf, "", repl, hit); err != nil {
		return nil, err
	}
	for path, value := range repl {
		if _, ok := hit[path]; !ok {
			return nil, fmt.Errorf("placeholder %s was omitted from encoded JSON at %s", value, path)
		}
	}
	var indented bytes.Buffer
	if err := json.Indent(&indented, buf.Bytes(), "", "  "); err != nil {
		return nil, err
	}
	indented.WriteByte('\n')
	return indented.Bytes(), nil
}

func copyJSONValue(dec *json.Decoder, buf *bytes.Buffer, path string, repl map[string]string, hit map[string]struct{}) error {
	if v, ok := repl[path]; ok && path != "" {
		if err := skipJSONValue(dec); err != nil {
			return err
		}
		hit[path] = struct{}{}
		writeJSONString(buf, v)
		return nil
	}
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	switch v := tok.(type) {
	case json.Delim:
		switch v {
		case '{':
			buf.WriteByte('{')
			first := true
			for dec.More() {
				keyTok, err := dec.Token()
				if err != nil {
					return err
				}
				key, ok := keyTok.(string)
				if !ok {
					return fmt.Errorf("object key is not a string")
				}
				if !first {
					buf.WriteByte(',')
				}
				first = false
				writeJSONString(buf, key)
				buf.WriteByte(':')
				child := joinJSONPath(path, key)
				if err := copyJSONValue(dec, buf, child, repl, hit); err != nil {
					return err
				}
			}
			if _, err := expectJSONDelim(dec, '}'); err != nil {
				return err
			}
			buf.WriteByte('}')
			return nil
		case '[':
			buf.WriteByte('[')
			first := true
			idx := 0
			for dec.More() {
				if !first {
					buf.WriteByte(',')
				}
				first = false
				child := path + "[" + strconv.Itoa(idx) + "]"
				if err := copyJSONValue(dec, buf, child, repl, hit); err != nil {
					return err
				}
				idx++
			}
			if _, err := expectJSONDelim(dec, ']'); err != nil {
				return err
			}
			buf.WriteByte(']')
			return nil
		default:
			return fmt.Errorf("unexpected delimiter %q", v)
		}
	case string:
		writeJSONString(buf, v)
		return nil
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
		return fmt.Errorf("unexpected JSON token %T", v)
	}
}

func skipJSONValue(dec *json.Decoder) error {
	tok, err := dec.Token()
	if err != nil {
		return err
	}
	d, ok := tok.(json.Delim)
	if !ok {
		return nil
	}
	var end json.Delim
	switch d {
	case '{':
		end = '}'
		for dec.More() {
			if _, err := dec.Token(); err != nil {
				return err
			}
			if err := skipJSONValue(dec); err != nil {
				return err
			}
		}
	case '[':
		end = ']'
		for dec.More() {
			if err := skipJSONValue(dec); err != nil {
				return err
			}
		}
	default:
		return fmt.Errorf("unexpected delimiter %q", d)
	}
	got, err := dec.Token()
	if err != nil {
		return err
	}
	if got != end {
		return fmt.Errorf("expected %q, got %v", end, got)
	}
	return nil
}

func expectJSONDelim(dec *json.Decoder, want json.Delim) (json.Delim, error) {
	tok, err := dec.Token()
	if err != nil {
		return 0, err
	}
	d, ok := tok.(json.Delim)
	if !ok || d != want {
		return 0, fmt.Errorf("expected %q, got %v", want, tok)
	}
	return d, nil
}

func joinJSONPath(parent, key string) string {
	if parent == "" {
		return key
	}
	return parent + "." + key
}

func writeJSONString(buf *bytes.Buffer, s string) {
	b, err := json.Marshal(s)
	if err != nil {
		buf.WriteString(`""`)
		return
	}
	buf.Write(b)
}
