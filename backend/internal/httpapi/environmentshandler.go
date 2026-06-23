package httpapi

import (
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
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
		ownerWhere := environmentOwnerWhereSQL()
		rows, err := api.pool.Query(ctx,
			`SELECT name, variables, secret_keys, variable_meta FROM environments WHERE `+ownerWhere+` ORDER BY name`,
			user.UserID, user.Sub)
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
			if err := rows.Scan(&name, &varsJSON, &secretKeysJSON, &variableMetaJSON); err == nil {
				vars := map[string]string{}
				_ = json.Unmarshal(varsJSON, &vars)
				out = append(out, types.Environment{
					Name:         name,
					Variables:    vars,
					SecretKeys:   parseSecretKeysJSON(secretKeysJSON),
					VariableMeta: parseVariableMetaJSON(variableMetaJSON),
				})
			}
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
	variableMetaJSON   []byte
	updateVariableMeta bool
}

func prepareEnvironmentWrite(env types.Environment) environmentWritePayload {
	if env.Variables == nil {
		env.Variables = map[string]string{}
	}
	keys := normalizeSecretKeys(env.SecretKeys, env.Variables, env.VariableMeta)
	if env.SecretKeys != nil || len(env.VariableMeta) > 0 {
		env.Variables = stripSecretValues(env.Variables, keys, env.VariableMeta)
	}
	payload := environmentWritePayload{
		vars:           env.Variables,
		secretKeysJSON: marshalSecretKeysJSON(keys),
	}
	if env.VariableMeta != nil {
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
		write := prepareEnvironmentWrite(env)
		varsBuf, _ := json.Marshal(write.vars)
		variableMetaJSON := write.variableMetaJSON
		if len(variableMetaJSON) == 0 {
			variableMetaJSON = []byte("{}")
		}
		_, err := api.pool.Exec(ctx,
			`INSERT INTO environments(name, variables, secret_keys, variable_meta, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5,$6)
			 ON CONFLICT (owner_id, name) DO UPDATE SET
			   variables=EXCLUDED.variables,
			   secret_keys=EXCLUDED.secret_keys,
			   variable_meta=CASE WHEN $7 THEN EXCLUDED.variable_meta ELSE environments.variable_meta END,
			   updated_at=NOW()`,
			env.Name, varsBuf, write.secretKeysJSON, variableMetaJSON, user.UserID, user.Sub, write.updateVariableMeta)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to upsert environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save environment"})
			return
		}
		env.Variables = write.vars
		env.SecretKeys = parseSecretKeysJSON(write.secretKeysJSON)
		if write.updateVariableMeta {
			env.VariableMeta = parseVariableMetaJSON(write.variableMetaJSON)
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
		write := prepareEnvironmentWrite(env)
		varsBuf, _ := json.Marshal(write.vars)
		ct, err := api.pool.Exec(ctx,
			`UPDATE environments SET
			   variables=$3,
			   secret_keys=$4,
			   variable_meta=CASE WHEN $6 THEN $5::jsonb ELSE variable_meta END,
			   updated_at=NOW()
			 WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $7 AND owner_sub <> ''))`,
			name, user.UserID, varsBuf, write.secretKeysJSON, write.variableMetaJSON, write.updateVariableMeta, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to update environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update environment"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Environment not found"})
			return
		}
		env.Variables = write.vars
		env.SecretKeys = parseSecretKeysJSON(write.secretKeysJSON)
		if write.updateVariableMeta {
			env.VariableMeta = parseVariableMetaJSON(write.variableMetaJSON)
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
