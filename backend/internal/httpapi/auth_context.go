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
		if api.ownership != nil {
			// Best-effort: sync failures are logged and swallowed so the request
			// continues to serve the caller. Leave stale-owner session state
			// untouched on error so the next request retries reconciliation.
			perStaleMigrated, err := api.ownership.SyncWorkspaceOwnership(c.Request.Context(), canonicalUserID, sub, staleCandidates)
			if err != nil {
				api.logger.Warn().Err(err).
					Str("sessionUserID", sessionUserID.String()).
					Str("canonicalUserID", canonicalUserID.String()).
					Msg("resolveAuthUser: sync workspace ownership failed")
			}
			// Apply session cleanup whenever we have per-stale results, even if
			// Sync returned an error (e.g. transient reclaim failure). Only drop
			// IDs that perStaleMigrated confirms actually moved collections.
			if err == nil || perStaleMigrated != nil {
				api.updateStaleOwnerIDSession(c, canonicalUserID, staleCandidates, perStaleMigrated)
			}
		}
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
	return readStaleOwnerIDsFromSess(sessions.Default(c))
}

func readStaleOwnerIDsFromSess(sess sessions.Session) []uuid.UUID {
	if sess == nil {
		return nil
	}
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

// updateStaleOwnerIDSession recomputes the pending stale-owner-id session
// list after a sync attempt. A candidate is dropped when it appears in
// perStaleMigrated (reconcile attempted successfully, even if 0 rows moved).
// IDs omitted from that map (per-stale reconcile failure) stay pending for retry.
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
		if _, ok := perStaleMigrated[id]; ok {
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

// mergeStaleOwnerIDIntoSession appends id to the pending stale-owner list
// without dropping any already-queued UUIDs.
func mergeStaleOwnerIDIntoSession(sess sessions.Session, id uuid.UUID) {
	if sess == nil || id == uuid.Nil {
		return
	}
	existing := readStaleOwnerIDsFromSess(sess)
	seen := map[uuid.UUID]struct{}{}
	out := make([]string, 0, len(existing)+1)
	for _, existingID := range existing {
		if existingID == uuid.Nil {
			continue
		}
		if _, ok := seen[existingID]; ok {
			continue
		}
		seen[existingID] = struct{}{}
		out = append(out, existingID.String())
	}
	if _, ok := seen[id]; !ok {
		out = append(out, id.String())
	}
	b, err := json.Marshal(out)
	if err != nil {
		return
	}
	sess.Set(sessKeyStaleOwnerIDs, string(b))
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
