package httpapi

import (
	"context"
)

type environmentSchemaCaps struct {
	hasSecretKeys   bool
	hasVariableMeta bool
}

func (api *API) environmentSchemaCaps(ctx context.Context) environmentSchemaCaps {
	if api.pool == nil {
		return environmentSchemaCaps{}
	}
	api.envSchemaOnce.Do(func() {
		var hasSecretKeys, hasVariableMeta bool
		_ = api.pool.QueryRow(ctx, `
			SELECT
				EXISTS(
					SELECT 1 FROM information_schema.columns
					WHERE table_schema = current_schema()
					  AND table_name = 'environments'
					  AND column_name = 'secret_keys'
				),
				EXISTS(
					SELECT 1 FROM information_schema.columns
					WHERE table_schema = current_schema()
					  AND table_name = 'environments'
					  AND column_name = 'variable_meta'
				)`).Scan(&hasSecretKeys, &hasVariableMeta)
		api.envSchemaCaps = environmentSchemaCaps{
			hasSecretKeys:   hasSecretKeys,
			hasVariableMeta: hasVariableMeta,
		}
	})
	return api.envSchemaCaps
}
