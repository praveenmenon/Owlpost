package fixture

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gopkg.in/yaml.v3"
)

// FormatPayloadJSON marshals a prepared request message as stable protojson:
// proto field order, two-space indent, trailing newline. protojson spacing is
// re-indented because it is intentionally unstable.
func FormatPayloadJSON(msg proto.Message) ([]byte, error) {
	if msg == nil {
		return nil, fmt.Errorf("nil message")
	}
	raw, err := protojson.MarshalOptions{}.Marshal(msg)
	if err != nil {
		return nil, fmt.Errorf("marshal payload json: %w", err)
	}
	var buf bytes.Buffer
	if err := json.Indent(&buf, raw, "", "  "); err != nil {
		return nil, fmt.Errorf("indent payload json: %w", err)
	}
	if buf.Len() == 0 || buf.Bytes()[buf.Len()-1] != '\n' {
		buf.WriteByte('\n')
	}
	return buf.Bytes(), nil
}

type manifestYAML struct {
	Version    int               `yaml:"version"`
	ProtoPaths []string          `yaml:"protoPaths,omitempty"`
	Metadata   map[string]string `yaml:"metadata,omitempty"`
	Fixtures   []entryYAML       `yaml:"fixtures"`
}

type entryYAML struct {
	Payload string `yaml:"payload"`
	RPC     string `yaml:"rpc"`
	Expect  string `yaml:"expect,omitempty"`
}

// UpsertManifestText returns owlpost.yaml text for entry.
//
// An empty existing document creates a new manifest and writes protoPaths and
// metadata. An existing document updates only that fixture's entry and
// preserves other entries, shared keys, and comments.
func UpsertManifestText(existing string, entry Entry, protoPaths []string, metadata map[string]string) (string, error) {
	payload, err := CleanPayloadPath(entry.Payload)
	if err != nil {
		return "", err
	}
	rpc := strings.TrimSpace(entry.RPC)
	if rpc == "" {
		return "", fmt.Errorf("rpc is required")
	}
	expect, err := CanonicalExpect(entry.Expect)
	if err != nil {
		return "", err
	}
	entry.Payload = payload
	entry.RPC = rpc
	entry.Expect = expect

	cleanedPaths := make([]string, 0, len(protoPaths))
	for i, p := range protoPaths {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if err := ValidateProtoPath(p); err != nil {
			return "", fmt.Errorf("protoPaths[%d]: %w", i, err)
		}
		cleanedPaths = append(cleanedPaths, p)
	}

	text := strings.TrimSpace(existing)
	if text == "" {
		return renderNewManifest(entry, cleanedPaths, metadata)
	}
	if int64(len(existing)) > maxManifestBytes {
		return "", fmt.Errorf("%s: file exceeds the %d byte limit", ManifestName, maxManifestBytes)
	}
	if err := validateManifestText(existing); err != nil {
		return "", err
	}
	return upsertExistingManifest(existing, entry)
}

func renderNewManifest(entry Entry, protoPaths []string, metadata map[string]string) (string, error) {
	man := manifestYAML{
		Version:    Version,
		ProtoPaths: protoPaths,
		Fixtures:   []entryYAML{toEntryYAML(entry)},
	}
	if len(metadata) > 0 {
		keys := make([]string, 0, len(metadata))
		for k := range metadata {
			if strings.TrimSpace(k) == "" {
				continue
			}
			keys = append(keys, k)
		}
		sort.Strings(keys)
		man.Metadata = make(map[string]string, len(keys))
		for _, k := range keys {
			man.Metadata[k] = metadata[k]
		}
	}
	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(man); err != nil {
		_ = enc.Close()
		return "", fmt.Errorf("%s: %w", ManifestName, err)
	}
	if err := enc.Close(); err != nil {
		return "", fmt.Errorf("%s: %w", ManifestName, err)
	}
	out := buf.Bytes()
	if len(out) == 0 || out[len(out)-1] != '\n' {
		out = append(out, '\n')
	}
	return string(out), nil
}

func toEntryYAML(entry Entry) entryYAML {
	e := entryYAML{Payload: entry.Payload, RPC: entry.RPC}
	if entry.Expect != "" && entry.Expect != DefaultExpect {
		e.Expect = entry.Expect
	}
	return e
}

func validateManifestText(text string) error {
	dec := yaml.NewDecoder(bytes.NewReader([]byte(text)))
	dec.KnownFields(true)
	var man Manifest
	if err := dec.Decode(&man); err != nil {
		return fmt.Errorf("%s: %w", ManifestName, err)
	}
	var extra yaml.Node
	if err := dec.Decode(&extra); err != io.EOF {
		if err == nil {
			return fmt.Errorf("%s: must contain a single YAML document", ManifestName)
		}
		return fmt.Errorf("%s: %w", ManifestName, err)
	}
	if man.Version != Version {
		return fmt.Errorf("%s: unknown version %d (want %d)", ManifestName, man.Version, Version)
	}
	if len(man.Fixtures) == 0 {
		return fmt.Errorf("%s: fixtures list is empty", ManifestName)
	}
	return nil
}

func upsertExistingManifest(text string, entry Entry) (string, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal([]byte(text), &doc); err != nil {
		return "", fmt.Errorf("%s: %w", ManifestName, err)
	}
	root := mappingRoot(&doc)
	if root == nil {
		return "", fmt.Errorf("%s: expected a mapping", ManifestName)
	}
	fixtures := mappingValue(root, "fixtures")
	if fixtures == nil || fixtures.Kind != yaml.SequenceNode {
		return "", fmt.Errorf("%s: fixtures list is empty", ManifestName)
	}

	replaced := false
	for _, item := range fixtures.Content {
		if item == nil || item.Kind != yaml.MappingNode {
			continue
		}
		payloadNode := mappingValue(item, "payload")
		if payloadNode == nil {
			continue
		}
		existing, err := CleanPayloadPath(payloadNode.Value)
		if err != nil {
			continue
		}
		if existing != entry.Payload {
			continue
		}
		setMappingScalar(item, "rpc", entry.RPC)
		if entry.Expect == DefaultExpect {
			deleteMappingKey(item, "expect")
		} else {
			setMappingScalar(item, "expect", entry.Expect)
		}
		replaced = true
		break
	}
	if !replaced {
		fixtures.Content = append(fixtures.Content, newEntryNode(entry))
	}

	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(&doc); err != nil {
		_ = enc.Close()
		return "", fmt.Errorf("%s: %w", ManifestName, err)
	}
	if err := enc.Close(); err != nil {
		return "", fmt.Errorf("%s: %w", ManifestName, err)
	}
	out := buf.Bytes()
	if len(out) == 0 || out[len(out)-1] != '\n' {
		out = append(out, '\n')
	}
	return string(out), nil
}

func newEntryNode(entry Entry) *yaml.Node {
	n := &yaml.Node{Kind: yaml.MappingNode}
	setMappingScalar(n, "payload", entry.Payload)
	setMappingScalar(n, "rpc", entry.RPC)
	if entry.Expect != DefaultExpect {
		setMappingScalar(n, "expect", entry.Expect)
	}
	return n
}

func mappingRoot(doc *yaml.Node) *yaml.Node {
	if doc == nil {
		return nil
	}
	if doc.Kind == yaml.DocumentNode {
		if len(doc.Content) == 0 {
			return nil
		}
		if doc.Content[0] != nil && doc.Content[0].Kind == yaml.MappingNode {
			return doc.Content[0]
		}
		return nil
	}
	if doc.Kind == yaml.MappingNode {
		return doc
	}
	return nil
}

func mappingValue(n *yaml.Node, key string) *yaml.Node {
	if n == nil || n.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		k := n.Content[i]
		if k != nil && k.Value == key {
			return n.Content[i+1]
		}
	}
	return nil
}

func setMappingScalar(n *yaml.Node, key, value string) {
	if n == nil || n.Kind != yaml.MappingNode {
		return
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		k := n.Content[i]
		if k != nil && k.Value == key {
			if n.Content[i+1] == nil {
				n.Content[i+1] = &yaml.Node{Kind: yaml.ScalarNode}
			}
			n.Content[i+1].Kind = yaml.ScalarNode
			n.Content[i+1].Tag = "!!str"
			n.Content[i+1].Value = value
			return
		}
	}
	n.Content = append(n.Content,
		&yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: key},
		&yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: value},
	)
}

func deleteMappingKey(n *yaml.Node, key string) {
	if n == nil || n.Kind != yaml.MappingNode {
		return
	}
	out := make([]*yaml.Node, 0, len(n.Content))
	for i := 0; i+1 < len(n.Content); i += 2 {
		k := n.Content[i]
		if k != nil && k.Value == key {
			continue
		}
		out = append(out, n.Content[i], n.Content[i+1])
	}
	n.Content = out
}
