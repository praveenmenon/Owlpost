package localapi

import (
	"fmt"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

// FlattenMessageFields returns flattened field metadata for a message FQN.
func FlattenMessageFields(reg *registry.Service, fqn string) ([]map[string]any, error) {
	visited := make(map[string]bool)
	collected := make(map[string]bool)
	return flattenMessageFields(reg, fqn, "", visited, 0, collected)
}

func flattenMessageFields(reg *registry.Service, fqn, prefix string, visited map[string]bool, depth int, collected map[string]bool) ([]map[string]any, error) {
	if depth > 20 {
		return nil, fmt.Errorf("max nesting depth exceeded for %s", fqn)
	}
	key := prefix + "|" + fqn
	if visited[key] {
		return []map[string]any{}, nil
	}
	visited[key] = true

	comprehensive, err := reg.GetComprehensiveMessageFields(fqn)
	if err != nil {
		if depth == 0 {
			return nil, fmt.Errorf("message not found: %s", fqn)
		}
		return []map[string]any{}, nil
	}

	var out []map[string]any
	for _, raw := range comprehensive {
		name, _ := raw["name"].(string)
		path := name
		if rp, ok := raw["path"].(string); ok && rp != "" {
			path = rp
		} else if prefix != "" {
			path = prefix + "." + name
		}
		if collected[path] {
			continue
		}
		collected[path] = true

		entry := map[string]any{
			"path": path,
			"name": name,
		}
		for k, v := range raw {
			if k == "name" || k == "path" {
				continue
			}
			entry[k] = v
		}
		out = append(out, entry)
	}
	return out, nil
}
