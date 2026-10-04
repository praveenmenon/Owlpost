package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// Environments
func (api *API) listEnvironments(c *gin.Context) {
	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		caps := api.environmentSchemaCaps(ctx)
		ownerWhere := environmentOwnerWhereSQL()
		listQuery := `SELECT name, variables FROM environments WHERE ` + ownerWhere + ` ORDER BY name`
		if caps.hasSecretKeys && caps.hasVariableMeta {
			listQuery = `SELECT name, variables, secret_keys, variable_meta FROM environments WHERE ` + ownerWhere + ` ORDER BY name`
		} else if caps.hasSecretKeys {
			listQuery = `SELECT name, variables, secret_keys FROM environments WHERE ` + ownerWhere + ` ORDER BY name`
		} else if caps.hasVariableMeta {
			listQuery = `SELECT name, variables, variable_meta FROM environments WHERE ` + ownerWhere + ` ORDER BY name`
		}
		rows, err := api.pool.Query(ctx, listQuery, user.UserID, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to query environments")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to list environments"})
			return
		}
		defer rows.Close()
		out := make([]types.Environment, 0)
		for rows.Next() {
			var name string
			var varsJSON []byte
			var secretKeysJSON []byte
			var variableMetaJSON []byte
			var scanErr error
			switch {
			case caps.hasSecretKeys && caps.hasVariableMeta:
				scanErr = rows.Scan(&name, &varsJSON, &secretKeysJSON, &variableMetaJSON)
			case caps.hasSecretKeys:
				scanErr = rows.Scan(&name, &varsJSON, &secretKeysJSON)
			case caps.hasVariableMeta:
				scanErr = rows.Scan(&name, &varsJSON, &variableMetaJSON)
			default:
				scanErr = rows.Scan(&name, &varsJSON)
			}
			if scanErr != nil {
				continue
			}
			vars := map[string]string{}
			_ = json.Unmarshal(varsJSON, &vars)
			env := types.Environment{Name: name, Variables: vars}
			if caps.hasSecretKeys {
				env.SecretKeys = parseSecretKeysJSON(secretKeysJSON)
			}
			if caps.hasVariableMeta {
				env.VariableMeta = parseVariableMetaJSON(variableMetaJSON)
			}
			out = append(out, env)
		}
		c.JSON(http.StatusOK, out)
		return
	}

	environments, err := api.workspace.ListEnvironments()
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to list environments")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, environments)
}

type environmentWritePayload struct {
	vars               map[string]string
	secretKeysJSON     []byte
	updateSecretKeys   bool
	variableMetaJSON   []byte
	updateVariableMeta bool
}

func prepareEnvironmentWrite(env types.Environment, caps environmentSchemaCaps) environmentWritePayload {
	if env.Variables == nil {
		env.Variables = map[string]string{}
	}
	keys := normalizeSecretKeys(env.SecretKeys, env.Variables, env.VariableMeta)
	payload := environmentWritePayload{
		vars:           env.Variables,
		secretKeysJSON: marshalSecretKeysJSON(keys),
	}
	if caps.hasSecretKeys && (env.SecretKeys != nil || len(env.VariableMeta) > 0) {
		env.Variables = stripSecretValues(env.Variables, keys, env.VariableMeta)
		payload.vars = env.Variables
		payload.updateSecretKeys = true
	}
	if caps.hasVariableMeta && env.VariableMeta != nil {
		payload.updateVariableMeta = true
		payload.variableMetaJSON = marshalVariableMetaJSON(env.VariableMeta)
	}
	return payload
}

func (api *API) createEnvironment(c *gin.Context) {
	var env types.Environment
	if err := c.ShouldBindJSON(&env); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		caps := api.environmentSchemaCaps(ctx)
		write := prepareEnvironmentWrite(env, caps)
		varsBuf, _ := json.Marshal(write.vars)
		var err error
		switch {
		case caps.hasSecretKeys && caps.hasVariableMeta:
			variableMetaJSON := write.variableMetaJSON
			if len(variableMetaJSON) == 0 {
				variableMetaJSON = []byte("{}")
			}
			_, err = api.pool.Exec(ctx,
				`INSERT INTO environments(name, variables, secret_keys, variable_meta, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5,$6)
				 ON CONFLICT (owner_id, name) DO UPDATE SET
				   variables=EXCLUDED.variables,
				   secret_keys=EXCLUDED.secret_keys,
				   variable_meta=CASE WHEN $7 THEN EXCLUDED.variable_meta ELSE environments.variable_meta END,
				   updated_at=NOW()`,
				env.Name, varsBuf, write.secretKeysJSON, variableMetaJSON, user.UserID, user.Sub, write.updateVariableMeta)
		case caps.hasSecretKeys:
			_, err = api.pool.Exec(ctx,
				`INSERT INTO environments(name, variables, secret_keys, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5)
				 ON CONFLICT (owner_id, name) DO UPDATE SET
				   variables=EXCLUDED.variables,
				   secret_keys=EXCLUDED.secret_keys,
				   updated_at=NOW()`,
				env.Name, varsBuf, write.secretKeysJSON, user.UserID, user.Sub)
		case caps.hasVariableMeta:
			variableMetaJSON := write.variableMetaJSON
			if len(variableMetaJSON) == 0 {
				variableMetaJSON = []byte("{}")
			}
			_, err = api.pool.Exec(ctx,
				`INSERT INTO environments(name, variables, variable_meta, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5)
				 ON CONFLICT (owner_id, name) DO UPDATE SET
				   variables=EXCLUDED.variables,
				   variable_meta=CASE WHEN $6 THEN EXCLUDED.variable_meta ELSE environments.variable_meta END,
				   updated_at=NOW()`,
				env.Name, varsBuf, variableMetaJSON, user.UserID, user.Sub, write.updateVariableMeta)
		default:
			_, err = api.pool.Exec(ctx,
				`INSERT INTO environments(name, variables, owner_id, owner_sub) VALUES ($1,$2,$3,$4)
				 ON CONFLICT (owner_id, name) DO UPDATE SET
				   variables=EXCLUDED.variables,
				   updated_at=NOW()`,
				env.Name, varsBuf, user.UserID, user.Sub)
		}
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to upsert environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save environment"})
			return
		}
		env.Variables = write.vars
		if caps.hasSecretKeys {
			env.SecretKeys = parseSecretKeysJSON(write.secretKeysJSON)
		} else {
			env.SecretKeys = nil
		}
		if caps.hasVariableMeta && write.updateVariableMeta {
			env.VariableMeta = parseVariableMetaJSON(write.variableMetaJSON)
		} else if !caps.hasVariableMeta {
			env.VariableMeta = nil
		}
		c.JSON(http.StatusCreated, env)
		return
	}

	if err := api.workspace.CreateEnvironment(&env); err != nil {
		api.logger.Error().Err(err).Msg("Failed to create environment")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, env)
}

func (api *API) updateEnvironment(c *gin.Context) {
	name := c.Param("name")
	var env types.Environment
	if err := c.ShouldBindJSON(&env); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	env.Name = name
	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		caps := api.environmentSchemaCaps(ctx)
		write := prepareEnvironmentWrite(env, caps)
		varsBuf, _ := json.Marshal(write.vars)
		var secretKeysJSON, variableMetaJSON []byte
		var err error
		switch {
		case caps.hasSecretKeys && caps.hasVariableMeta:
			err = api.pool.QueryRow(ctx,
				`UPDATE environments SET
				   variables=$3,
				   secret_keys=CASE WHEN $6 THEN $4::jsonb ELSE secret_keys END,
				   variable_meta=CASE WHEN $7 THEN $5::jsonb ELSE variable_meta END,
				   updated_at=NOW()
				 WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $8 AND owner_sub <> ''))
				 RETURNING secret_keys, variable_meta`,
				name, user.UserID, varsBuf, write.secretKeysJSON, write.variableMetaJSON, write.updateSecretKeys, write.updateVariableMeta, user.Sub).
				Scan(&secretKeysJSON, &variableMetaJSON)
		case caps.hasSecretKeys:
			err = api.pool.QueryRow(ctx,
				`UPDATE environments SET
				   variables=$3,
				   secret_keys=CASE WHEN $5 THEN $4::jsonb ELSE secret_keys END,
				   updated_at=NOW()
				 WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $6 AND owner_sub <> ''))
				 RETURNING secret_keys`,
				name, user.UserID, varsBuf, write.secretKeysJSON, write.updateSecretKeys, user.Sub).
				Scan(&secretKeysJSON)
		case caps.hasVariableMeta:
			err = api.pool.QueryRow(ctx,
				`UPDATE environments SET
				   variables=$3,
				   variable_meta=CASE WHEN $5 THEN $4::jsonb ELSE variable_meta END,
				   updated_at=NOW()
				 WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $6 AND owner_sub <> ''))
				 RETURNING variable_meta`,
				name, user.UserID, varsBuf, write.variableMetaJSON, write.updateVariableMeta, user.Sub).
				Scan(&variableMetaJSON)
		default:
			ct, execErr := api.pool.Exec(ctx,
				`UPDATE environments SET variables=$3, updated_at=NOW()
				 WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $4 AND owner_sub <> ''))`,
				name, user.UserID, varsBuf, user.Sub)
			err = execErr
			if err == nil && ct.RowsAffected() == 0 {
				err = pgx.ErrNoRows
			}
		}
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				c.JSON(http.StatusNotFound, gin.H{"error": "Environment not found"})
				return
			}
			api.logger.Error().Err(err).Msg("Failed to update environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update environment"})
			return
		}
		env.Variables = write.vars
		if caps.hasSecretKeys {
			env.SecretKeys = parseSecretKeysJSON(secretKeysJSON)
		} else {
			env.SecretKeys = nil
		}
		if caps.hasVariableMeta {
			env.VariableMeta = parseVariableMetaJSON(variableMetaJSON)
		} else {
			env.VariableMeta = nil
		}
		c.JSON(http.StatusOK, env)
		return
	}
	if err := api.workspace.UpdateEnvironment(&env); err != nil {
		api.logger.Error().Err(err).Msg("Failed to update environment")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, env)
}

func (api *API) deleteEnvironment(c *gin.Context) {
	name := c.Param("name")
	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		ct, err := api.pool.Exec(ctx,
			`DELETE FROM environments WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $3 AND owner_sub <> ''))`,
			name, user.UserID, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to delete environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete environment"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Environment not found"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"message": "Environment deleted successfully"})
		return
	}

	if err := api.workspace.DeleteEnvironment(name); err != nil {
		api.logger.Error().Err(err).Msg("Failed to delete environment")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Environment deleted successfully"})
}
