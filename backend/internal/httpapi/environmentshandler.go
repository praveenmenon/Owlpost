package httpapi

import (
	"encoding/json"
	"net/http"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/gin-gonic/gin"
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
			`SELECT name, variables FROM environments WHERE `+ownerWhere+` ORDER BY name`,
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
			if err := rows.Scan(&name, &varsJSON); err == nil {
				vars := map[string]string{}
				_ = json.Unmarshal(varsJSON, &vars)
				out = append(out, types.Environment{Name: name, Variables: vars})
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
		if env.Variables == nil {
			env.Variables = map[string]string{}
		}
		buf, _ := json.Marshal(env.Variables)
		_, err := api.pool.Exec(ctx,
			`INSERT INTO environments(name, variables, owner_id, owner_sub) VALUES ($1,$2,$3,$4)
			 ON CONFLICT (owner_id, name) DO UPDATE SET variables=EXCLUDED.variables, updated_at=NOW()`,
			env.Name, buf, user.UserID, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to upsert environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save environment"})
			return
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
		if env.Variables == nil {
			env.Variables = map[string]string{}
		}
		buf, _ := json.Marshal(env.Variables)
		ct, err := api.pool.Exec(ctx,
			`UPDATE environments SET variables=$3, updated_at=NOW() WHERE name=$1 AND (owner_id = $2 OR (owner_sub = $4 AND owner_sub <> ''))`,
			name, user.UserID, buf, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to update environment")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update environment"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Environment not found"})
			return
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
