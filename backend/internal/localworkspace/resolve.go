package localworkspace

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/interpolate"
)

var placeholderRegex = regexp.MustCompile(`\{\{\s*([^}]+?)\s*\}\}`)

// RequiredInput describes an unresolved variable the agent must supply.
type RequiredInput struct {
	Name        string   `json:"name"`
	Type        string   `json:"type"` // "string" or enum via jsonschema
	Enum        []string `json:"enum,omitempty"`
	Description string   `json:"description,omitempty"`
}

// ResolveResult is the output of ResolveOrAsk for one saved request.
type ResolveResult struct {
	DiskResolved   map[string]string
	RequiredInputs []RequiredInput
	RunSchema      map[string]any
}

// ResolveOrAsk scans placeholders, resolves from disk sources, and builds runSchema for unresolved vars.
func ResolveOrAsk(col *Collection, req *SavedRequest, cfg EnvConfig) ResolveResult {
	placeholders := collectPlaceholders(req)
	disk := loadDiskVariables(col, cfg)

	required := make([]RequiredInput, 0)
	resolved := make(map[string]string)
	for _, name := range placeholders {
		if v, ok := disk[name]; ok && v != "" {
			resolved[name] = v
			continue
		}
		choices := enumChoicesFor(name, disk, cfg)
		if len(choices) > 1 {
			required = append(required, RequiredInput{
				Name:        name,
				Type:        "string",
				Enum:        choices,
				Description: fmt.Sprintf("Select a saved value for %s", name),
			})
		} else {
			required = append(required, RequiredInput{
				Name:        name,
				Type:        "string",
				Description: fmt.Sprintf("Provide value for %s", name),
			})
		}
	}

	runSchema := buildRunSchema(required)
	return ResolveResult{
		DiskResolved:   resolved,
		RequiredInputs: required,
		RunSchema:      runSchema,
	}
}

// FinalizeVariables merges disk-resolved and agent-supplied values; error if any required missing.
func FinalizeVariables(res ResolveResult, agentVars map[string]string) (map[string]string, error) {
	merged := interpolate.MergeVariables(res.DiskResolved, agentVars)
	var missing []string
	for _, ri := range res.RequiredInputs {
		if _, ok := merged[ri.Name]; !ok {
			missing = append(missing, ri.Name)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		return nil, fmt.Errorf("missing required variable(s): %s", strings.Join(missing, ", "))
	}
	// Ensure no literal placeholders remain in merged set used for interpolation checks
	for _, name := range collectNames(res.RequiredInputs) {
		if strings.Contains(merged[name], "{{") {
			return nil, fmt.Errorf("variable %q is still unresolved", name)
		}
	}
	return merged, nil
}

func collectNames(inputs []RequiredInput) []string {
	out := make([]string, len(inputs))
	for i, in := range inputs {
		out[i] = in.Name
	}
	return out
}

func buildRunSchema(required []RequiredInput) map[string]any {
	props := map[string]any{
		"collectionId": map[string]any{"type": "string", "description": "Collection id"},
		"requestId":    map[string]any{"type": "string", "description": "Saved request id"},
		"variables": map[string]any{
			"type":        "object",
			"description": "Values for unresolved {{VAR}} placeholders",
			"properties":  map[string]any{},
		},
	}
	req := []any{"collectionId", "requestId"}
	varProps := props["variables"].(map[string]any)["properties"].(map[string]any)
	varRequired := make([]any, 0, len(required))
	for _, ri := range required {
		spec := map[string]any{"type": "string"}
		if len(ri.Enum) > 0 {
			spec["enum"] = ri.Enum
		}
		if ri.Description != "" {
			spec["description"] = ri.Description
		}
		varProps[ri.Name] = spec
		varRequired = append(varRequired, ri.Name)
	}
	if len(varRequired) > 0 {
		props["variables"].(map[string]any)["required"] = varRequired
		req = append(req, "variables")
	}
	return map[string]any{
		"type":       "object",
		"properties": props,
		"required":   req,
	}
}

func collectPlaceholders(req *SavedRequest) []string {
	seen := make(map[string]bool)
	var names []string
	add := func(s string) {
		for _, n := range extractVarNames(s) {
			if !seen[n] {
				seen[n] = true
				names = append(names, n)
			}
		}
	}
	add(req.URL)
	add(req.RawJSONBody)
	for _, h := range req.Headers {
		add(h.Value)
	}
	for _, b := range req.Body {
		add(fmt.Sprint(b.Value))
	}
	sort.Strings(names)
	return names
}

func extractVarNames(s string) []string {
	matches := placeholderRegex.FindAllStringSubmatch(s, -1)
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			name := strings.TrimSpace(m[1])
			if name != "" {
				out = append(out, name)
			}
		}
	}
	return out
}

func loadDiskVariables(col *Collection, cfg EnvConfig) map[string]string {
	vars := make(map[string]string)
	if col != nil && col.Variables != nil {
		for k, v := range col.Variables {
			vars[k] = v
		}
	}
	// Public + same-machine .local.yml secrets for the active environment.
	// Guest secrets live in the companion file, not the Electron userData
	// store, so MCP must merge them here to match the desktop view.
	if cfg.ActiveEnv != "" && cfg.Home != "" {
		if env, err := ReadEnvironment(cfg.Home, cfg.ActiveEnv); err == nil {
			for k, v := range env.Variables {
				vars[k] = v
			}
		}
	}
	if cfg.InlineVars != nil {
		for k, v := range cfg.InlineVars {
			vars[k] = v
		}
	}
	var secretsUpdatedAt string
	var secretsLoaded bool
	if cfg.UserDataDir != "" && cfg.OwnerSub != "" && cfg.ActiveEnv != "" {
		secrets, updatedAt, loaded := loadUserDataSecrets(cfg.UserDataDir, cfg.OwnerSub, cfg.ActiveEnv)
		secretsLoaded = loaded
		secretsUpdatedAt = updatedAt
		for k, v := range secrets {
			vars[k] = v
		}
	}
	if cfg.BridgeVars != nil && bridgeVarsShouldApply(cfg.BridgeVarsUpdatedAt, secretsUpdatedAt, secretsLoaded) {
		for k, v := range cfg.BridgeVars {
			vars[k] = v
		}
	}
	return vars
}

// bridgeVarsShouldApply returns whether MCP snapshot vars may override on-disk secrets.
// When secrets exist with a newer updatedAt than the snapshot, secrets win.
func bridgeVarsShouldApply(bridgeUpdatedAt, secretsUpdatedAt string, secretsLoaded bool) bool {
	if !secretsLoaded {
		return true
	}
	bridgeTime := parseUpdatedAt(bridgeUpdatedAt)
	secretsTime := parseUpdatedAt(secretsUpdatedAt)
	if secretsTime.IsZero() {
		return true
	}
	if bridgeTime.IsZero() {
		return false
	}
	return !bridgeTime.Before(secretsTime)
}

func parseUpdatedAt(value string) time.Time {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, value); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func enumChoicesFor(name string, disk map[string]string, cfg EnvConfig) []string {
	seen := make(map[string]bool)
	var choices []string
	add := func(v string) {
		v = strings.TrimSpace(v)
		if v == "" || seen[v] {
			return
		}
		seen[v] = true
		choices = append(choices, v)
	}
	if v, ok := disk[name]; ok {
		add(v)
	}
	// Multiple inline env keys with same name aren't typical; scan OWLPOST_ENV_VARS JSON for alt values per key from collection.variables keys only
	if raw := strings.TrimSpace(os.Getenv("OWLPOST_ENV_VARS")); raw != "" {
		var inline map[string]string
		if json.Unmarshal([]byte(raw), &inline) == nil {
			if v, ok := inline[name]; ok {
				add(v)
			}
		}
	}
	sort.Strings(choices)
	return choices
}

func loadUserDataSecrets(userDataDir, ownerSub, envName string) (map[string]string, string, bool) {
	// Mirror desktop/src/secrets-store.ts path layout (read-only).
	path, err := environmentSecretsPath(userDataDir, ownerSub, envName)
	if err != nil {
		return nil, "", false
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, "", false
	}
	var payload struct {
		Variables map[string]string `json:"variables"`
		UpdatedAt string            `json:"updatedAt,omitempty"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, "", false
	}
	return payload.Variables, payload.UpdatedAt, true
}
