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
	ConfirmDeleteRequest   *bool   `json:"confirmDeleteRequest"`
	ActiveEnvironment      *string `json:"activeEnvironment,omitempty"`
	ProtoUseBuiltinWKTs    *bool   `json:"protoUseBuiltinWKTs,omitempty"`
	ProtoWKTStrict         *bool   `json:"protoWKTStrict,omitempty"`
	ProtoWKTVersion        *string `json:"protoWKTVersion,omitempty"`
	OnboardingDismissed    *bool   `json:"onboardingDismissed,omitempty"`
	HasCompletedOnboarding *bool   `json:"hasCompletedOnboarding,omitempty"`
}

func (api *API) getPreferences(c *gin.Context) {
	if api.pool == nil {
		c.JSON(http.StatusOK, Preferences{ConfirmDeleteRequest: ptrBool(true)})
		return
	}
	user, ok := api.requireAuthUser(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	uid := user.UserID

	confirm := api.prefBool(ctx, uid, "confirm_delete_request", true)
	active := api.prefText(ctx, uid, "active_environment")
	useWKTs := api.prefBool(ctx, uid, "proto_use_builtin_wkts", true)
	strict := api.prefBool(ctx, uid, "proto_wkt_strict", true)
	ver := api.prefTextDefault(ctx, uid, "proto_wkt_version", "v25.1")
	dismissed := api.prefBoolOptional(ctx, uid, "onboarding_dismissed")
	completed := api.prefBoolOptional(ctx, uid, "has_completed_onboarding")

	var ae *string
	if active.Valid && strings.TrimSpace(active.String) != "" {
		s := active.String
		ae = &s
	}

	c.JSON(http.StatusOK, Preferences{
		ConfirmDeleteRequest:   ptrBool(confirm),
		ActiveEnvironment:      ae,
		ProtoUseBuiltinWKTs:    ptrBool(useWKTs),
		ProtoWKTStrict:         ptrBool(strict),
		ProtoWKTVersion:        &ver,
		OnboardingDismissed:    dismissed,
		HasCompletedOnboarding: completed,
	})
}

func (api *API) updatePreferences(c *gin.Context) {
	var p Preferences
	if err := c.ShouldBindJSON(&p); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if api.pool == nil {
		c.JSON(http.StatusOK, p)
		return
	}
	user, ok := api.requireAuthUser(c)
	if !ok {
		return
	}
	ctx := c.Request.Context()
	uid := user.UserID

	if p.ConfirmDeleteRequest != nil {
		api.upsertPrefBool(ctx, uid, "confirm_delete_request", *p.ConfirmDeleteRequest)
	}
	if p.ActiveEnvironment != nil {
		api.upsertPrefText(ctx, uid, "active_environment", *p.ActiveEnvironment)
	}
	if p.ProtoUseBuiltinWKTs != nil {
		api.upsertPrefBool(ctx, uid, "proto_use_builtin_wkts", *p.ProtoUseBuiltinWKTs)
	}
	if p.ProtoWKTStrict != nil {
		api.upsertPrefBool(ctx, uid, "proto_wkt_strict", *p.ProtoWKTStrict)
	}
	if p.ProtoWKTVersion != nil {
		api.upsertPrefText(ctx, uid, "proto_wkt_version", *p.ProtoWKTVersion)
	}
	if p.OnboardingDismissed != nil {
		api.upsertPrefBool(ctx, uid, "onboarding_dismissed", *p.OnboardingDismissed)
	}
	if p.HasCompletedOnboarding != nil {
		api.upsertPrefBool(ctx, uid, "has_completed_onboarding", *p.HasCompletedOnboarding)
	}
	c.JSON(http.StatusOK, p)
}

func (api *API) prefBool(ctx context.Context, ownerID interface{}, key string, defaultVal bool) bool {
	var v sql.NullBool
	_ = api.pool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, key).Scan(&v)
	if !v.Valid {
		return defaultVal
	}
	return v.Bool
}

func (api *API) prefBoolOptional(ctx context.Context, ownerID interface{}, key string) *bool {
	var v sql.NullBool
	_ = api.pool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, key).Scan(&v)
	if !v.Valid {
		return nil
	}
	return ptrBool(v.Bool)
}

func (api *API) prefText(ctx context.Context, ownerID interface{}, key string) sql.NullString {
	var v sql.NullString
	_ = api.pool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, key).Scan(&v)
	return v
}

func (api *API) prefTextDefault(ctx context.Context, ownerID interface{}, key, defaultVal string) string {
	var v sql.NullString
	_ = api.pool.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key=$2`, ownerID, key).Scan(&v)
	if !v.Valid || strings.TrimSpace(v.String) == "" {
		return defaultVal
	}
	return v.String
}

func (api *API) upsertPrefBool(ctx context.Context, ownerID interface{}, key string, val bool) {
	if _, err := api.pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,$3)
		ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, ownerID, key, val); err != nil {
		api.logger.Error().Err(err).Str("key", key).Msg("Failed to save preference")
	}
}

func (api *API) upsertPrefText(ctx context.Context, ownerID interface{}, key, val string) {
	if _, err := api.pool.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,$2,$3)
		ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, ownerID, key, val); err != nil {
		api.logger.Error().Err(err).Str("key", key).Msg("Failed to save preference")
	}
}

func ptrBool(b bool) *bool { return &b }
