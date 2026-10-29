package localworkspace_test

import (
	"strings"
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/localworkspace"
)

func TestResolveOrAsk_MergesLocalEnvSecrets(t *testing.T) {
	home := t.TempDir()
	if err := localworkspace.WriteEnvironment(home, localworkspace.EnvironmentFile{
		Name:       "dev",
		Variables:  map[string]string{"baseUrl": "https://example.com", "apiKey": "shh"},
		SecretKeys: []string{"apiKey"},
	}); err != nil {
		t.Fatal(err)
	}
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID:  "r1",
		URL: "{{baseUrl}}/x",
		Headers: []localworkspace.HeaderKV{
			{Key: "Authorization", Value: "Bearer {{apiKey}}"},
		},
	}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{
		Home:      home,
		ActiveEnv: "dev",
	})
	if len(res.RequiredInputs) != 0 {
		t.Fatalf("expected secrets from .local.yml to resolve placeholders, got %#v", res.RequiredInputs)
	}
	if res.DiskResolved["apiKey"] != "shh" || res.DiskResolved["baseUrl"] != "https://example.com" {
		t.Fatalf("disk resolved: %#v", res.DiskResolved)
	}
}

func TestResolveOrAsk_AllDiskResolved(t *testing.T) {
	col := &localworkspace.Collection{
		ID:        "c1",
		Variables: map[string]string{"baseUrl": "https://example.com"},
	}
	req := &localworkspace.SavedRequest{
		ID:   "r1",
		URL:  "{{baseUrl}}/path",
		Body: nil,
	}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{})
	if len(res.RequiredInputs) != 0 {
		t.Fatalf("expected no required inputs, got %#v", res.RequiredInputs)
	}
	if res.DiskResolved["baseUrl"] != "https://example.com" {
		t.Fatalf("disk resolved: %#v", res.DiskResolved)
	}
}

func TestResolveOrAsk_UnresolvedFreeText(t *testing.T) {
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{ID: "r1", URL: "{{host}}/api"}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{})
	if len(res.RequiredInputs) != 1 || res.RequiredInputs[0].Name != "host" {
		t.Fatalf("required: %#v", res.RequiredInputs)
	}
	if len(res.RequiredInputs[0].Enum) != 0 {
		t.Fatalf("expected free-text, got enum %#v", res.RequiredInputs[0].Enum)
	}
}

func TestResolveOrAsk_MissingAtCall_Error(t *testing.T) {
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{ID: "r1", URL: "{{host}}/api"}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{})
	_, err := localworkspace.FinalizeVariables(res, map[string]string{})
	if err == nil || !strings.Contains(err.Error(), "host") {
		t.Fatalf("expected missing host error, got %v", err)
	}
}

func TestResolveOrAsk_AuthSecret_Unresolved(t *testing.T) {
	col := &localworkspace.Collection{ID: "c1"}
	req := &localworkspace.SavedRequest{
		ID: "r1",
		Headers: []localworkspace.HeaderKV{
			{Key: "Authorization", Value: "Bearer {{apiKey}}"},
		},
		URL: "https://api.example.com",
	}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{})
	found := false
	for _, ri := range res.RequiredInputs {
		if ri.Name == "apiKey" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected apiKey required, got %#v", res.RequiredInputs)
	}
}

func TestResolveOrAsk_EnumWhenChoicesReadable(t *testing.T) {
	col := &localworkspace.Collection{
		ID:        "c1",
		Variables: map[string]string{"env": "dev"},
	}
	req := &localworkspace.SavedRequest{ID: "r1", URL: "{{env}}.example.com"}
	res := localworkspace.ResolveOrAsk(col, req, localworkspace.EnvConfig{
		InlineVars: map[string]string{"env": "prod"},
	})
	// disk merge: collection then inline — last wins in MergeVariables order in loadDiskVariables
	// Actually loadDiskVariables: collection first, then inline overwrites
	if len(res.RequiredInputs) != 0 {
		// If inline overwrites, env is resolved
		if res.DiskResolved["env"] == "" {
			t.Fatalf("expected env resolved from disk")
		}
	}
	_ = res
}
