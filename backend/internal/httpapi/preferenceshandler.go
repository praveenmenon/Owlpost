package httpapi

import (
	"context"
	"database/sql"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// Preferences payload
type Preferences struct {
	ConfirmDeleteRequest *bool   `json:"confirmDeleteRequest"`
	ActiveEnvironment    *string `json:"activeEnvironment,omitempty"`
	ProtoUseBuiltinWKTs  *bool   `json:"protoUseBuiltinWKTs,omitempty"`
	ProtoWKTStrict       *bool   `json:"protoWKTStrict,omitempty"`
	ProtoWKTVersion      *string `json:"protoWKTVersion,omitempty"`
    OnboardingDismissed  *bool   `json:"onboardingDismissed,omitempty"`
	HasCompletedOnboarding *bool `json:"hasCompletedOnboarding,omitempty"`
}

func (api *API) getPreferences(c *gin.Context) {
	if apiRunnerPool == nil {
		// default when no DB
		c.JSON(http.StatusOK, Preferences{ConfirmDeleteRequest: ptrBool(true)})
		return
	}
	ctx := context.Background()
	uid, hasUID := api.getUserID(c)
	var v sql.NullBool
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key='confirm_delete_request'`, uid).Scan(&v)
	} else {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE key='confirm_delete_request'`).Scan(&v)
	}
	if !v.Valid {
		v.Bool, v.Valid = true, true
	}
	var active sql.NullString
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key='active_environment'`, uid).Scan(&active)
	} else {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE key='active_environment'`).Scan(&active)
	}
	var ae *string
	if active.Valid && strings.TrimSpace(active.String) != "" {
		s := active.String
		ae = &s
	}
	// WKT preferences (with defaults)
	var useWKTs sql.NullBool
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key='proto_use_builtin_wkts'`, uid).Scan(&useWKTs)
	} else {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE key='proto_use_builtin_wkts'`).Scan(&useWKTs)
	}
	if !useWKTs.Valid {
		useWKTs.Bool, useWKTs.Valid = true, true
	}
	var strict sql.NullBool
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key='proto_wkt_strict'`, uid).Scan(&strict)
	} else {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE key='proto_wkt_strict'`).Scan(&strict)
	}
	if !strict.Valid {
		strict.Bool, strict.Valid = true, true
	}
	var ver sql.NullString
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key='proto_wkt_version'`, uid).Scan(&ver)
	} else {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE key='proto_wkt_version'`).Scan(&ver)
	}
	if !ver.Valid {
		ver.String, ver.Valid = "v25.1", true
	}
    // Onboarding dismissed flag (default false)
    var dismissed sql.NullBool
    if hasUID {
        _ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key='onboarding_dismissed'`, uid).Scan(&dismissed)
    } else {
        _ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE key='onboarding_dismissed'`).Scan(&dismissed)
    }
	// Completed onboarding flag
	var completed sql.NullBool
	if hasUID {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key='has_completed_onboarding'`, uid).Scan(&completed)
	} else {
		_ = apiRunnerPool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE key='has_completed_onboarding'`).Scan(&completed)
	}
	c.JSON(http.StatusOK, Preferences{
		ConfirmDeleteRequest: ptrBool(v.Bool),
		ActiveEnvironment:    ae,
		ProtoUseBuiltinWKTs:  ptrBool(useWKTs.Bool),
		ProtoWKTStrict:       ptrBool(strict.Bool),
        ProtoWKTVersion:      &ver.String,
        OnboardingDismissed:  func() *bool { if dismissed.Valid { return ptrBool(dismissed.Bool) }; return nil }(),
		HasCompletedOnboarding: func() *bool { if completed.Valid { return ptrBool(completed.Bool) }; return nil }(),
	})
}

func (api *API) updatePreferences(c *gin.Context) {
	var p Preferences
	if err := c.ShouldBindJSON(&p); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if apiRunnerPool == nil {
		c.JSON(http.StatusOK, p)
		return
	}
	ctx := context.Background()
	uid, hasUID := api.getUserID(c)
	if p.ConfirmDeleteRequest != nil {
		if hasUID {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'confirm_delete_request',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.ConfirmDeleteRequest); err != nil {
				api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "confirm_delete_request").Msg("Failed to save confirm_delete_request preference")
			}
		} else {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('confirm_delete_request',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.ConfirmDeleteRequest); err != nil {
				api.logger.Error().Err(err).Str("key", "confirm_delete_request").Msg("Failed to save confirm_delete_request preference (no UID)")
			}
		}
	}
	if p.ActiveEnvironment != nil {
		if hasUID {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,'active_environment',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, uid, *p.ActiveEnvironment); err != nil {
				api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "active_environment").Msg("Failed to save active_environment preference")
			}
		} else {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,text_value) VALUES('active_environment',$1)
				ON CONFLICT (key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, *p.ActiveEnvironment); err != nil {
				api.logger.Error().Err(err).Str("key", "active_environment").Msg("Failed to save active_environment preference (no UID)")
			}
		}
	}
	if p.ProtoUseBuiltinWKTs != nil {
		if hasUID {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'proto_use_builtin_wkts',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.ProtoUseBuiltinWKTs); err != nil {
				api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "proto_use_builtin_wkts").Msg("Failed to save proto_use_builtin_wkts preference")
			}
		} else {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('proto_use_builtin_wkts',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.ProtoUseBuiltinWKTs); err != nil {
				api.logger.Error().Err(err).Str("key", "proto_use_builtin_wkts").Msg("Failed to save proto_use_builtin_wkts preference (no UID)")
			}
		}
	}
	if p.ProtoWKTStrict != nil {
		if hasUID {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'proto_wkt_strict',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.ProtoWKTStrict); err != nil {
				api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "proto_wkt_strict").Msg("Failed to save proto_wkt_strict preference")
			}
		} else {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('proto_wkt_strict',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.ProtoWKTStrict); err != nil {
				api.logger.Error().Err(err).Str("key", "proto_wkt_strict").Msg("Failed to save proto_wkt_strict preference (no UID)")
			}
		}
	}
	if p.ProtoWKTVersion != nil {
		if hasUID {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,'proto_wkt_version',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, uid, *p.ProtoWKTVersion); err != nil {
				api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "proto_wkt_version").Msg("Failed to save proto_wkt_version preference")
			}
		} else {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,text_value) VALUES('proto_wkt_version',$1)
				ON CONFLICT (key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, *p.ProtoWKTVersion); err != nil {
				api.logger.Error().Err(err).Str("key", "proto_wkt_version").Msg("Failed to save proto_wkt_version preference (no UID)")
			}
		}
	}
    if p.OnboardingDismissed != nil {
        if hasUID {
            if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'onboarding_dismissed',$2)
                ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.OnboardingDismissed); err != nil {
                api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "onboarding_dismissed").Msg("Failed to save onboarding_dismissed preference")
            }
        } else {
            if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('onboarding_dismissed',$1)
                ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.OnboardingDismissed); err != nil {
                api.logger.Error().Err(err).Str("key", "onboarding_dismissed").Msg("Failed to save onboarding_dismissed preference (no UID)")
            }
        }
    }
	if p.HasCompletedOnboarding != nil {
		if hasUID {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'has_completed_onboarding',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.HasCompletedOnboarding); err != nil {
				api.logger.Error().Err(err).Str("uid", uid.String()).Str("key", "has_completed_onboarding").Msg("Failed to save has_completed_onboarding preference")
			}
		} else {
			if _, err := apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('has_completed_onboarding',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.HasCompletedOnboarding); err != nil {
				api.logger.Error().Err(err).Str("key", "has_completed_onboarding").Msg("Failed to save has_completed_onboarding preference (no UID)")
			}
		}
	}
	c.JSON(http.StatusOK, p)
}

func ptrBool(b bool) *bool { return &b }
