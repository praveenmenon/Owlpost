package httpapi

import (
	"testing"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

func TestPrepareEnvironmentWrite_LegacySchemaPreservesSecrets(t *testing.T) {
	env := types.Environment{
		Name:       "prod",
		Variables:  map[string]string{"BASE_URL": "https://api.example.com", "API_KEY": "top-secret"},
		SecretKeys: []string{"API_KEY"},
		VariableMeta: map[string]types.VariableMetaEntry{
			"API_KEY": {IsSecret: true},
		},
	}
	write := prepareEnvironmentWrite(env, environmentSchemaCaps{})

	if write.updateSecretKeys {
		t.Fatal("expected no secret_keys update on legacy schema")
	}
	if write.updateVariableMeta {
		t.Fatal("expected no variable_meta update on legacy schema")
	}
	if _, ok := write.vars["API_KEY"]; !ok {
		t.Fatalf("expected API_KEY preserved in variables on legacy schema, got %v", write.vars)
	}
}

func TestPrepareEnvironmentWrite_FullSchemaStripsSecrets(t *testing.T) {
	env := types.Environment{
		Name:       "prod",
		Variables:  map[string]string{"BASE_URL": "https://api.example.com", "API_KEY": "top-secret"},
		SecretKeys: []string{"API_KEY"},
		VariableMeta: map[string]types.VariableMetaEntry{
			"API_KEY": {IsSecret: true},
		},
	}
	write := prepareEnvironmentWrite(env, environmentSchemaCaps{hasSecretKeys: true, hasVariableMeta: true})

	if !write.updateSecretKeys {
		t.Fatal("expected secret_keys update when column exists")
	}
	if _, ok := write.vars["API_KEY"]; ok {
		t.Fatalf("expected API_KEY stripped from cloud variables, got %v", write.vars)
	}
}
