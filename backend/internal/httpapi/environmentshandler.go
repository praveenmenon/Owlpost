package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/datahopper/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Environments
func (api *API) listEnvironments(c *gin.Context) {
	if apiRunnerPool != nil {
		ctx := context.Background()
		uid, ok := api.getUserID(c)
		var rows pgx.Rows
		var err error
		if ok {
			rows, err = apiRunnerPool.Query(ctx, `SELECT name, variables FROM environments WHERE owner_id=$1 ORDER BY name`, uid)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				rows, err = apiRunnerPool.Query(ctx, `SELECT name, variables FROM environments WHERE owner_sub=$1 ORDER BY name`, ownerSub)
			} else {
				rows, err = apiRunnerPool.Query(ctx, `SELECT name, variables FROM environments ORDER BY name`)
			}
		}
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

	if apiRunnerPool != nil {
		ctx := context.Background()
		if env.Variables == nil {
			env.Variables = map[string]string{}
		}
		buf, _ := json.Marshal(env.Variables)
		uid, has := api.getUserID(c)
		var err error
		if has {
			_, err = apiRunnerPool.Exec(ctx, `INSERT INTO environments(name, variables, owner_id) VALUES ($1,$2,$3) ON CONFLICT (owner_id, name) DO UPDATE SET variables=EXCLUDED.variables, updated_at=NOW()`, env.Name, buf, uid)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				_, err = apiRunnerPool.Exec(ctx, `INSERT INTO environments(name, variables, owner_sub) VALUES ($1,$2,$3) ON CONFLICT (owner_sub, name) DO UPDATE SET variables=EXCLUDED.variables, updated_at=NOW()`, env.Name, buf, ownerSub)
			} else {
				_, err = apiRunnerPool.Exec(ctx, `INSERT INTO environments(name, variables) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET variables=EXCLUDED.variables, updated_at=NOW()`, env.Name, buf)
			}
		}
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
	if apiRunnerPool != nil {
		ctx := context.Background()
		if env.Variables == nil {
			env.Variables = map[string]string{}
		}
		buf, _ := json.Marshal(env.Variables)
		uid, has := api.getUserID(c)
		var ct pgconn.CommandTag
		var err error
		if has {
			ct, err = apiRunnerPool.Exec(ctx, `UPDATE environments SET variables=$3, updated_at=NOW() WHERE name=$1 AND owner_id=$2`, name, uid, buf)
		} else {
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				ct, err = apiRunnerPool.Exec(ctx, `UPDATE environments SET variables=$3, updated_at=NOW() WHERE name=$1 AND owner_sub=$2`, name, ownerSub, buf)
			} else {
				ct, err = apiRunnerPool.Exec(ctx, `UPDATE environments SET variables=$2, updated_at=NOW() WHERE name=$1`, name, buf)
			}
		}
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
	if apiRunnerPool != nil {
		ctx := context.Background()
		ct, err := apiRunnerPool.Exec(ctx, `DELETE FROM environments WHERE name=$1`, name)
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
