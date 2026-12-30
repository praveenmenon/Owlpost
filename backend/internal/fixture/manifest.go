// Package fixture loads v1 OwlPost gRPC fixture manifests, resolves
// {{VAR}} placeholders inside JSON string values, and strictly decodes
// payloads with default protojson. It contains no network code.
package fixture

import (
	"bytes"
	"fmt"
	"io"
	"path/filepath"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/interpolate"
	"google.golang.org/grpc/codes"
	"gopkg.in/yaml.v3"
)

const (
	// ManifestName is the v1 fixture directory file.
	ManifestName = "owlpost.yaml"
	// Version is the only supported manifest version.
	Version = 1
	// DefaultExpect is used when a fixture omits expect.
	DefaultExpect = "OK"
)

// Manifest is a v1 owlpost.yaml.
type Manifest struct {
	Dir        string            `yaml:"-"`
	Version    int               `yaml:"version"`
	ProtoPaths []string          `yaml:"protoPaths"`
	Metadata   map[string]string `yaml:"metadata"`
	Fixtures   []Entry           `yaml:"fixtures"`
}

// Entry is one payload in a manifest. Payload identifies the fixture.
type Entry struct {
	Payload string `yaml:"payload"`
	RPC     string `yaml:"rpc"`
	Expect  string `yaml:"expect"`
}

// LoadManifest reads owlpost.yaml from dir, rejecting unknown keys, unknown
// versions, empty fixture lists, duplicate payloads, and absolute paths.
func LoadManifest(dir string) (*Manifest, error) {
	real, err := realDir(dir)
	if err != nil {
		return nil, fmt.Errorf("open fixture directory: %w", err)
	}
	data, err := readCapped(filepath.Join(real, ManifestName), maxManifestBytes)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", ManifestName, err)
	}

	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	var man Manifest
	if err := dec.Decode(&man); err != nil {
		return nil, fmt.Errorf("%s: %w", ManifestName, err)
	}
	var extra yaml.Node
	if err := dec.Decode(&extra); err != io.EOF {
		if err == nil {
			return nil, fmt.Errorf("%s: must contain a single YAML document", ManifestName)
		}
		return nil, fmt.Errorf("%s: %w", ManifestName, err)
	}

	if man.Version != Version {
		return nil, fmt.Errorf("%s: unknown version %d (want %d)", ManifestName, man.Version, Version)
	}
	if len(man.Fixtures) == 0 {
		return nil, fmt.Errorf("%s: fixtures list is empty", ManifestName)
	}
	if man.Metadata == nil {
		man.Metadata = map[string]string{}
	}
	for i, p := range man.ProtoPaths {
		p = strings.TrimSpace(p)
		if err := validateRelativeForwardSlash(p, "proto"); err != nil {
			return nil, fmt.Errorf("%s: protoPaths[%d]: %w", ManifestName, i, err)
		}
		man.ProtoPaths[i] = p
	}

	seen := make(map[string]int, len(man.Fixtures))
	for i := range man.Fixtures {
		e := &man.Fixtures[i]
		e.Payload = strings.TrimSpace(e.Payload)
		e.RPC = strings.TrimSpace(e.RPC)
		e.Expect = strings.TrimSpace(e.Expect)
		if e.Payload == "" {
			return nil, fmt.Errorf("%s: fixtures[%d]: payload is required", ManifestName, i)
		}
		if err := validateRelativeForwardSlash(e.Payload, "payload"); err != nil {
			return nil, fmt.Errorf("%s: fixtures[%d]: %w", ManifestName, i, err)
		}
		cleaned := cleanRelative(e.Payload)
		if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
			return nil, fmt.Errorf("%s: fixtures[%d]: payload path %q is outside the fixture directory", ManifestName, i, e.Payload)
		}
		if prev, ok := seen[cleaned]; ok {
			return nil, fmt.Errorf("%s: duplicate fixture payload %q (fixtures[%d] and fixtures[%d])", ManifestName, e.Payload, prev, i)
		}
		seen[cleaned] = i
		e.Payload = cleaned
		if e.RPC == "" {
			return nil, fmt.Errorf("%s: fixtures[%d]: rpc is required", ManifestName, i)
		}
		name, err := CanonicalExpect(e.Expect)
		if err != nil {
			return nil, fmt.Errorf("%s: fixtures[%d]: %w", ManifestName, i, err)
		}
		e.Expect = name
	}
	man.Dir = real
	return &man, nil
}

// FindEntry returns the fixture whose payload path matches payloadRel.
func (m *Manifest) FindEntry(payloadRel string) (Entry, error) {
	if m == nil {
		return Entry{}, fmt.Errorf("nil manifest")
	}
	want := cleanRelative(strings.TrimSpace(payloadRel))
	for _, e := range m.Fixtures {
		if e.Payload == want {
			return e, nil
		}
	}
	return Entry{}, fmt.Errorf("fixture not in manifest: %s", payloadRel)
}

var expectByName = map[string]codes.Code{
	"OK":                  codes.OK,
	"CANCELLED":           codes.Canceled,
	"CANCELED":            codes.Canceled,
	"UNKNOWN":             codes.Unknown,
	"INVALID_ARGUMENT":    codes.InvalidArgument,
	"DEADLINE_EXCEEDED":   codes.DeadlineExceeded,
	"NOT_FOUND":           codes.NotFound,
	"ALREADY_EXISTS":      codes.AlreadyExists,
	"PERMISSION_DENIED":   codes.PermissionDenied,
	"RESOURCE_EXHAUSTED":  codes.ResourceExhausted,
	"FAILED_PRECONDITION": codes.FailedPrecondition,
	"ABORTED":             codes.Aborted,
	"OUT_OF_RANGE":        codes.OutOfRange,
	"UNIMPLEMENTED":       codes.Unimplemented,
	"INTERNAL":            codes.Internal,
	"UNAVAILABLE":         codes.Unavailable,
	"DATA_LOSS":           codes.DataLoss,
	"UNAUTHENTICATED":     codes.Unauthenticated,
}

var expectNameByCode = map[codes.Code]string{
	codes.OK:                 "OK",
	codes.Canceled:           "CANCELLED",
	codes.Unknown:            "UNKNOWN",
	codes.InvalidArgument:    "INVALID_ARGUMENT",
	codes.DeadlineExceeded:   "DEADLINE_EXCEEDED",
	codes.NotFound:           "NOT_FOUND",
	codes.AlreadyExists:      "ALREADY_EXISTS",
	codes.PermissionDenied:   "PERMISSION_DENIED",
	codes.ResourceExhausted:  "RESOURCE_EXHAUSTED",
	codes.FailedPrecondition: "FAILED_PRECONDITION",
	codes.Aborted:            "ABORTED",
	codes.OutOfRange:         "OUT_OF_RANGE",
	codes.Unimplemented:      "UNIMPLEMENTED",
	codes.Internal:           "INTERNAL",
	codes.Unavailable:        "UNAVAILABLE",
	codes.DataLoss:           "DATA_LOSS",
	codes.Unauthenticated:    "UNAUTHENTICATED",
}

// CanonicalExpect returns the SCREAMING_SNAKE gRPC status name. Empty means OK.
func CanonicalExpect(s string) (string, error) {
	if s == "" {
		return DefaultExpect, nil
	}
	key := strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(s), "-", "_"))
	code, ok := expectByName[key]
	if !ok {
		return "", fmt.Errorf("unknown expect status %q", s)
	}
	return expectNameByCode[code], nil
}

// ExpectCode maps a canonical expect name to a gRPC code.
func ExpectCode(name string) (codes.Code, error) {
	n, err := CanonicalExpect(name)
	if err != nil {
		return codes.Unknown, err
	}
	return expectByName[n], nil
}

// ExpectCode returns the expected status, defaulting to OK.
func (e Entry) ExpectCode() codes.Code {
	c, err := ExpectCode(e.Expect)
	if err != nil {
		return codes.OK
	}
	return c
}

// ResolveMetadata interpolates {{VAR}} in shared metadata values. Unresolved
// placeholders are left in place; they do not fail validation.
func ResolveMetadata(metadata map[string]string, vars map[string]string) map[string]string {
	if len(metadata) == 0 {
		return map[string]string{}
	}
	out := make(map[string]string, len(metadata))
	for k, v := range metadata {
		out[k] = interpolate.String(v, vars)
	}
	return out
}
