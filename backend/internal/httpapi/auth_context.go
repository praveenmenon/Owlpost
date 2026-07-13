package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/identity"
)

const ctxKeyAuthUser = "auth_user"

// AuthUser is the authenticated caller resolved by requireAPISession middleware.
type AuthUser struct {
	UserID uuid.UUID
	Sub    string
}

// apiPublicPathPrefixes defines /api routes that skip session authentication.
var apiPublicPathPrefixes = []struct {
	method string
	prefix string
}{
	{http.MethodGet, "/api/releases/"},
	{http.MethodGet, "/api/desktop-updates/"},
	{http.MethodHead, "/api/desktop-updates/"},
}

func isAPIPublicPath(method, path string) bool {
	path = strings.TrimSuffix(path, "/")
	if path == "" {
		path = "/"
	} else if path != "/" && !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	for _, p := range apiPublicPathPrefixes {
		if p.method != method {
			continue
		}
		if strings.HasSuffix(p.prefix, "/") {
			if path == strings.TrimSuffix(p.prefix, "/") || strings.HasPrefix(path, p.prefix) {
				return true
			}
		} else if path == p.prefix {
			return true
		}
	}
	return false
}

// requireAPISession rejects unauthenticated /api/* requests except public allowlist paths.
func (api *API) requireAPISession() gin.HandlerFunc {
	return func(c *gin.Context) {
		if isAPIPublicPath(c.Request.Method, c.Request.URL.Path) {
			c.Next()
			return
		}
		user, ok := api.resolveAuthUser(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			c.Abort()
			return
		}
		c.Set(ctxKeyAuthUser, user)
		c.Next()
	}
}

func (api *API) resolveAuthUser(c *gin.Context) (AuthUser, bool) {
	sub := sessionSubFromContext(c)
	if sub == "" {
		return AuthUser{}, false
	}

	sessionUserID, _ := api.getUserID(c)

	var canonicalUserID uuid.UUID
	if api.identity != nil {
		prov, subject := parseProviderSubject(sub)
		ctx := c.Request.Context()
		uid, err := api.identity.LookupUserID(ctx, prov, subject)
		if err != nil {
			api.logger.Warn().Err(err).Str("sub", sub).Msg("resolveAuthUser: identity lookup failed")
		} else if uid != uuid.Nil {
			canonicalUserID = uid
		} else {
			uid, err = api.identity.EnsureUser(ctx, prov, subject, identity.Profile{})
			if err != nil {
				api.logger.Warn().Err(err).Str("sub", sub).Msg("resolveAuthUser: ensureUserWithIdentity failed")
				if retry, rerr := api.identity.LookupUserID(ctx, prov, subject); rerr == nil && retry != uuid.Nil {
					canonicalUserID = retry
				}
			} else {
				canonicalUserID = uid
			}
		}
	}

	userID := canonicalUserID
	if userID == uuid.Nil {
		userID = sessionUserID
	}

	if api.pool != nil && canonicalUserID != uuid.Nil {
		staleCandidates := api.collectStaleOwnerCandidates(c, sessionUserID, canonicalUserID)
		totalMigrated := map[string]int64{}
		perStaleMigrated := map[uuid.UUID]map[string]int64{}
		for _, staleID := range staleCandidates {
			migrated, err := api.reconcileStaleSessionUserID(c.Request.Context(), staleID, canonicalUserID, sub)
			if err != nil {
				api.logger.Warn().Err(err).
					Str("staleUserID", staleID.String()).
					Str("canonicalUserID", canonicalUserID.String()).
					Msg("resolveAuthUser: stale session user_id reconciliation failed")
				continue
			}
			perStaleMigrated[staleID] = migrated
			for k, v := range migrated {
				totalMigrated[k] += v
			}
		}
		subMigrated, err := api.reclaimCollectionsByOwnerSub(c.Request.Context(), canonicalUserID, sub)
		if err != nil {
			api.logger.Warn().Err(err).Str("sub", sub).Msg("resolveAuthUser: owner_sub reclaim failed")
		} else {
			for k, v := range subMigrated {
				totalMigrated[k] += v
			}
		}
		if len(staleCandidates) > 0 || len(subMigrated) > 0 {
			api.logger.Debug().
				Str("sessionUserID", sessionUserID.String()).
				Str("canonicalUserID", canonicalUserID.String()).
				Interface("staleCandidates", staleOwnerIDsToStrings(staleCandidates)).
				Interface("migratedRows", totalMigrated).
				Msg("reconciled stale session ownership")
		}
		api.updateStaleOwnerIDSession(c, canonicalUserID, staleCandidates, perStaleMigrated)
		if sessionUserID != canonicalUserID {
			api.persistSessionUserID(c, canonicalUserID)
		}
	}

	return AuthUser{UserID: userID, Sub: sub}, true
}

func (api *API) persistSessionUserID(c *gin.Context, userID uuid.UUID) {
	sess := sessions.Default(c)
	sess.Set(sessKeyUserID, userID.String())
	if sp, ok := c.Get("session_profile"); ok {
		if m, ok := sp.(map[string]any); ok {
			m["user_id"] = userID.String()
			c.Set("session_profile", m)
		}
	}
	if err := sess.Save(); err != nil {
		api.logger.Warn().Err(err).Msg("resolveAuthUser: session save failed after user_id resolution")
	}
}

// reconcileStaleSessionUserID moves rows owned by a stale session user_id to the canonical
// identity user when the stale UUID is not linked to a different Auth0 identity.
func (api *API) reconcileStaleSessionUserID(ctx context.Context, staleUserID, canonicalUserID uuid.UUID, sub string) (map[string]int64, error) {
	if api.pool == nil || staleUserID == uuid.Nil || canonicalUserID == uuid.Nil || staleUserID == canonicalUserID {
		return nil, nil
	}

	var staleIdentitySub string
	err := api.pool.QueryRow(ctx, `
		SELECT provider || '|' || subject
		  FROM user_identities
		 WHERE user_id=$1
		 LIMIT 1`, staleUserID).Scan(&staleIdentitySub)
	if err == nil && staleIdentitySub != sub {
		return nil, nil
	}

	tx, err := api.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	migrated := map[string]int64{}
	runWithSub := func(label, sql string) error {
		tag, e := tx.Exec(ctx, sql, staleUserID, canonicalUserID, sub)
		if e != nil {
			return e
		}
		migrated[label] = tag.RowsAffected()
		return nil
	}
	runOwnerOnly := func(label, sql string) error {
		tag, e := tx.Exec(ctx, sql, staleUserID, canonicalUserID)
		if e != nil {
			return e
		}
		migrated[label] = tag.RowsAffected()
		return nil
	}

	ownerSubSet := `CASE WHEN owner_sub = '' OR owner_sub IS NULL THEN $3 ELSE owner_sub END`
	if err := runWithSub("collections", `UPDATE collections SET owner_id=$2, owner_sub=`+ownerSubSet+` WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runWithSub("environments", `UPDATE environments SET owner_id=$2, owner_sub=`+ownerSubSet+` WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runOwnerOnly("protobufs", `UPDATE protobufs SET owner_id=$2 WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runOwnerOnly("preferences", `UPDATE preferences SET owner_id=$2 WHERE owner_id=$1`); err != nil {
		return nil, err
	}
	if err := runOwnerOnly("requests", `UPDATE requests SET owner_id=$2 WHERE owner_id=$1`); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return migrated, nil
}

func (api *API) reclaimCollectionsByOwnerSub(ctx context.Context, canonicalUserID uuid.UUID, sub string) (map[string]int64, error) {
	if api.pool == nil || canonicalUserID == uuid.Nil || strings.TrimSpace(sub) == "" {
		return nil, nil
	}
	tag, err := api.pool.Exec(ctx, `
		UPDATE collections
		   SET owner_id = $1
		 WHERE owner_sub = $2
		   AND owner_sub <> ''
		   AND owner_id IS DISTINCT FROM $1`, canonicalUserID, sub)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, nil
	}
	return map[string]int64{"collections_by_sub": tag.RowsAffected()}, nil
}

func (api *API) collectStaleOwnerCandidates(c *gin.Context, sessionUserID, canonicalUserID uuid.UUID) []uuid.UUID {
	seen := map[uuid.UUID]struct{}{}
	out := make([]uuid.UUID, 0, 4)
	add := func(id uuid.UUID) {
		if id == uuid.Nil || id == canonicalUserID {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	add(sessionUserID)
	for _, id := range readStaleOwnerIDsFromSession(c) {
		add(id)
	}
	return out
}

func readStaleOwnerIDsFromSession(c *gin.Context) []uuid.UUID {
	sess := sessions.Default(c)
	raw := sess.Get(sessKeyStaleOwnerIDs)
	if raw == nil {
		return nil
	}
	var ids []string
	switch t := raw.(type) {
	case string:
		if err := json.Unmarshal([]byte(t), &ids); err != nil {
			return nil
		}
	case []byte:
		if err := json.Unmarshal(t, &ids); err != nil {
			return nil
		}
	default:
		return nil
	}
	out := make([]uuid.UUID, 0, len(ids))
	for _, s := range ids {
		if id, err := uuid.Parse(strings.TrimSpace(s)); err == nil {
			out = append(out, id)
		}
	}
	return out
}

func (api *API) updateStaleOwnerIDSession(c *gin.Context, canonicalUserID uuid.UUID, candidates []uuid.UUID, perStaleMigrated map[uuid.UUID]map[string]int64) {
	seen := map[uuid.UUID]struct{}{}
	remaining := make([]string, 0, len(candidates))
	addRemaining := func(id uuid.UUID) {
		if id == uuid.Nil || id == canonicalUserID {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		migrated := perStaleMigrated[id]
		if migrated != nil && migrated["collections"] > 0 {
			return
		}
		remaining = append(remaining, id.String())
	}
	for _, id := range readStaleOwnerIDsFromSession(c) {
		addRemaining(id)
	}
	for _, id := range candidates {
		addRemaining(id)
	}
	sess := sessions.Default(c)
	if len(remaining) == 0 {
		sess.Delete(sessKeyStaleOwnerIDs)
	} else {
		b, err := json.Marshal(remaining)
		if err != nil {
			return
		}
		sess.Set(sessKeyStaleOwnerIDs, string(b))
	}
	_ = sess.Save()
}

func staleOwnerIDsToStrings(ids []uuid.UUID) []string {
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		out = append(out, id.String())
	}
	return out
}

func sessionSubFromContext(c *gin.Context) string {
	if sp, ok := c.Get("session_profile"); ok {
		if m, ok := sp.(map[string]any); ok {
			if s, ok := m["sub"].(string); ok {
				return strings.TrimSpace(s)
			}
		}
	}
	sess := sessions.Default(c)
	if v := sess.Get(sessKeyUserJSON); v != nil {
		var raw []byte
		switch t := v.(type) {
		case string:
			raw = []byte(t)
		case []byte:
			raw = t
		}
		if len(raw) > 0 {
			var u map[string]any
			if err := json.Unmarshal(raw, &u); err == nil {
				if s, ok := u["sub"].(string); ok {
					return strings.TrimSpace(s)
				}
			}
		}
	}
	return ""
}

func (api *API) authUserFromContext(c *gin.Context) (AuthUser, bool) {
	if v, ok := c.Get(ctxKeyAuthUser); ok {
		if u, ok := v.(AuthUser); ok && strings.TrimSpace(u.Sub) != "" {
			return u, true
		}
	}
	return api.resolveAuthUser(c)
}

func (api *API) requireAuthUser(c *gin.Context) (AuthUser, bool) {
	user, ok := api.authUserFromContext(c)
	if !ok || strings.TrimSpace(user.Sub) == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
		return AuthUser{}, false
	}
	return user, true
}

func (api *API) abortCollectionNotFound(c *gin.Context) {
	c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
}

func (api *API) collectionOwned(ctx context.Context, collectionID uuid.UUID, user AuthUser) (bool, error) {
	if api.pool == nil {
		return false, nil
	}
	var ok bool
	err := api.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM collections
			WHERE id = $1
			  AND (owner_id = $2 OR (owner_sub = $3 AND owner_sub <> ''))
		)`, collectionID, user.UserID, user.Sub).Scan(&ok)
	return ok, err
}

func (api *API) requireCollectionOwned(c *gin.Context, collectionID string) (uuid.UUID, bool) {
	user, ok := api.authUserFromContext(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
		return uuid.Nil, false
	}
	collectionUUID, err := uuid.Parse(strings.TrimSpace(collectionID))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
		return uuid.Nil, false
	}
	owned, err := api.collectionOwned(c.Request.Context(), collectionUUID, user)
	if err != nil {
		api.logger.Error().Err(err).Msg("collection ownership check failed")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to verify collection access"})
		return uuid.Nil, false
	}
	if !owned {
		api.abortCollectionNotFound(c)
		return uuid.Nil, false
	}
	return collectionUUID, true
}

func (api *API) requestInOwnedCollection(ctx context.Context, collectionID, requestID string, user AuthUser) (bool, error) {
	if api.pool == nil {
		return false, nil
	}
	var ok bool
	err := api.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM requests r
			JOIN collections c ON r.collection_id = c.id
			WHERE r.id = $1 AND r.collection_id = $2
			  AND (c.owner_id = $3 OR (c.owner_sub = $4 AND c.owner_sub <> ''))
		)`, requestID, collectionID, user.UserID, user.Sub).Scan(&ok)
	return ok, err
}

// collectionOwnerWhereSQL returns a WHERE fragment for collections table alias (e.g. "c").
func collectionOwnerWhereSQL(alias string, uidParam, subParam int) string {
	if alias == "" {
		alias = "collections"
	}
	return fmt.Sprintf("(%s.owner_id = $%d OR (%s.owner_sub = $%d AND %s.owner_sub <> ''))",
		alias, uidParam, alias, subParam, alias)
}

// environmentOwnerWhereSQL returns a WHERE fragment for environments table.
func environmentOwnerWhereSQL() string {
	return "(owner_id = $1 OR (owner_sub = $2 AND owner_sub <> ''))"
}
