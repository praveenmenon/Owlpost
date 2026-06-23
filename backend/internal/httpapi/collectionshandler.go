package httpapi

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
)

// Collections
func (api *API) listCollections(c *gin.Context) {
	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}

		var colExists bool
		_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='collections' AND column_name='is_sample')`).Scan(&colExists)

		collections, err := api.scanCollectionsForUser(ctx, user, colExists)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to query collections")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to list collections"})
			return
		}

		uid := user.UserID
		ownerSub := user.Sub
		if err := api.ensureSampleSeeded(ctx, uid, ownerSub); err != nil {
			api.logger.Warn().Err(err).Msg("Failed to seed sample collection")
		} else {
			hasSampleInList := false
			for _, col := range collections {
				if col.IsSample || col.Name == sampleCollectionName {
					hasSampleInList = true
					break
				}
			}
			if !hasSampleInList {
				api.logger.Info().Msg("Re-querying collections after seeding sample")
				collections, err = api.scanCollectionsForUser(ctx, user, colExists)
				if err != nil {
					api.logger.Error().Err(err).Msg("Failed to re-query collections after sample seed")
					c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to list collections"})
					return
				}
			}
		}

		c.JSON(http.StatusOK, collections)
		return
	}

	collections, err := api.workspace.ListCollections()
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to list collections")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, collections)
}

func (api *API) scanCollectionsForUser(ctx context.Context, user AuthUser, colExists bool) ([]*types.Collection, error) {
	ownerWhere := collectionOwnerWhereSQL("", 1, 2)
	hasRPCStats := api.collectionsTableHasRPCStatsColumns(ctx)
	var rows pgx.Rows
	var err error
	if colExists {
		if hasRPCStats {
			rows, err = api.pool.Query(ctx,
				`SELECT id, name, description, is_sample, created_at, rpc_method_count, protos_ready FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
				user.UserID, user.Sub)
		} else {
			rows, err = api.pool.Query(ctx,
				`SELECT id, name, description, is_sample, created_at FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
				user.UserID, user.Sub)
		}
	} else {
		api.logger.Warn().Msg("Migration not applied - using old query without is_sample")
		rows, err = api.pool.Query(ctx,
			`SELECT id, name, description, created_at FROM collections WHERE `+ownerWhere+` ORDER BY created_at ASC`,
			user.UserID, user.Sub)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	hasJSONCols := api.requestsTableHasJSONBodyColumns(ctx)
	collections := make([]*types.Collection, 0)
	for rows.Next() {
		var id uuid.UUID
		var name string
		var desc sql.NullString
		var isSample bool
		var createdAt time.Time
		var rpcMethodCount int
		var protosReady bool = true
		var scanErr error
		if colExists {
			if hasRPCStats {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt, &rpcMethodCount, &protosReady)
			} else {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt)
			}
		} else {
			scanErr = rows.Scan(&id, &name, &desc, &createdAt)
			isSample = false
		}
		if scanErr != nil {
			continue
		}
		requests := api.loadCollectionRequestsCompat(ctx, id, name, hasJSONCols)
		col := &types.Collection{
			ID:          id.String(),
			Name:        name,
			Description: desc.String,
			IsSample:    isSample,
			ProtoRoots:  []string{},
			Variables:   map[string]string{},
			Requests:    requests,
			CreatedAt:   createdAt,
			UpdatedAt:   createdAt,
		}
		if hasRPCStats {
			col.Stats = buildCollectionStats(requests, rpcMethodCount, protosReady)
		}
		collections = append(collections, col)
	}
	return collections, nil
}

func (api *API) createCollection(c *gin.Context) {
	var req types.CreateCollectionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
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
		id := uuid.New()
		var desc sql.NullString
		if strings.TrimSpace(req.Description) != "" {
			desc = sql.NullString{String: req.Description, Valid: true}
		}
		_, err := api.pool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5)`,
			id, req.Name, desc, user.UserID, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to insert collection")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create collection"})
			return
		}
		c.JSON(http.StatusCreated, &types.Collection{
			ID:          id.String(),
			Name:        req.Name,
			Description: req.Description,
			ProtoRoots:  req.ProtoRoots,
			Variables:   req.Variables,
			Requests:    []*types.Request{},
			CreatedAt:   time.Now(),
			UpdatedAt:   time.Now(),
		})
		return
	}

	collection, err := api.workspace.CreateCollection(&req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to create collection")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, collection)
}

func (api *API) getCollection(c *gin.Context) {
	id := c.Param("id")
	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		var uuidID uuid.UUID
		var name string
		var desc sql.NullString
		var isSample bool
		var createdAt time.Time
		ownerWhere := collectionOwnerWhereSQL("", 2, 3)
		row := api.pool.QueryRow(ctx,
			`SELECT id, name, description, is_sample, created_at FROM collections WHERE id=$1 AND `+ownerWhere,
			id, user.UserID, user.Sub)
		if err := row.Scan(&uuidID, &name, &desc, &isSample, &createdAt); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		hasJSONCols := api.requestsTableHasJSONBodyColumns(ctx)
		requests := api.loadCollectionRequestsCompat(ctx, uuidID, name, hasJSONCols)
		c.JSON(http.StatusOK, &types.Collection{
			ID:          uuidID.String(),
			Name:        name,
			Description: desc.String,
			IsSample:    isSample,
			ProtoRoots:  []string{},
			Variables:   map[string]string{},
			Requests:    requests,
			CreatedAt:   createdAt,
			UpdatedAt:   createdAt,
		})
		return
	}

	collection, err := api.workspace.GetCollection(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
		return
	}
	c.JSON(http.StatusOK, collection)
}

func (api *API) updateCollection(c *gin.Context) {
	id := c.Param("id")
	var collection types.Collection
	if err := c.ShouldBindJSON(&collection); err != nil {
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
		var desc sql.NullString
		if strings.TrimSpace(collection.Description) != "" {
			desc = sql.NullString{String: collection.Description, Valid: true}
		}
		ownerWhere := collectionOwnerWhereSQL("", 4, 5)
		ct, err := api.pool.Exec(ctx,
			`UPDATE collections SET name=$2, description=$3 WHERE id=$1 AND `+ownerWhere,
			id, collection.Name, desc, user.UserID, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to update collection")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update collection"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		collection.ID = id
		c.JSON(http.StatusOK, &collection)
		return
	}

	collection.ID = id
	if err := api.workspace.UpdateCollection(&collection); err != nil {
		api.logger.Error().Err(err).Msg("Failed to update collection")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, &collection)
}

func (api *API) deleteCollection(c *gin.Context) {
	id := c.Param("id")
	if api.pool != nil {
		ctx := c.Request.Context()
		user, ok := api.authUserFromContext(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
			return
		}
		ownerWhere := collectionOwnerWhereSQL("", 2, 3)
		ct, err := api.pool.Exec(ctx,
			`DELETE FROM collections WHERE id=$1 AND `+ownerWhere,
			id, user.UserID, user.Sub)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to delete collection")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete collection"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"message": "Collection deleted successfully"})
		return
	}

	if err := api.workspace.DeleteCollection(id); err != nil {
		api.logger.Error().Err(err).Msg("Failed to delete collection")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Collection deleted successfully"})
}

// listCollectionMessages returns message FQNs with collection precedence for a given collection
func (api *API) listCollectionMessages(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "collection id is required"})
		return
	}
	if _, ok := api.requireCollectionOwned(c, id); !ok {
		return
	}

	user, ok := api.authUserFromContext(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "not_authenticated"})
		return
	}

	// Ask registry for merged messageTypesWithPrecedence with collection precedence
	messageTypesWithPrecedence, err := api.registry.GetMessageTypesWithPrecedence(id, user.UserID)
	if err != nil {
		// For new collections with no protobufs, return empty array instead of error
		api.logger.Info().Err(err).Str("collectionId", id).Msg("No protobufs found for collection, returning empty array")
		c.JSON(http.StatusOK, []string{})
		return
	}
	// Respond as an array of strings for simplicity (frontend maps to objects)
	c.JSON(http.StatusOK, messageTypesWithPrecedence)
}

// deleteCollectionProtobuf removes a collection-specific protobuf descriptor
func (api *API) deleteCollectionProtobuf(c *gin.Context) {
	collectionID := c.Param("id")
	protoID := c.Param("protoId")

	if _, ok := api.requireCollectionOwned(c, collectionID); !ok {
		return
	}

	// Block deletion of demo.proto from sample collections
	var isSample bool
	_ = api.pool.QueryRow(c, `SELECT COALESCE(is_sample, false) FROM collections WHERE id=$1`, collectionID).Scan(&isSample)
	if isSample {
		var protoName string
		_ = api.pool.QueryRow(c, `SELECT name FROM collection_protobufs WHERE id=$1 AND collection_id=$2`, protoID, collectionID).Scan(&protoName)
		if protoName == demoProtoFilename {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot delete demo.proto from the Sample Collection — it is required for the sample requests."})
			return
		}
	}

	result, err := api.pool.Exec(c,
		"DELETE FROM collection_protobufs WHERE id = $1 AND collection_id = $2",
		protoID, collectionID)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to delete collection protobuf")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete protobuf"})
		return
	}

	if result.RowsAffected() == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "Protobuf not found"})
		return
	}

	// After deletion, attempt dependency check by compiling remaining collection protos
	// together with active globals. We do not roll back delete; we only report issues.
	depOK := true
	var depErr string
	var missing []string

	fileContents := map[string][]byte{}
	// Remaining collection files
	if rows, qerr := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); qerr == nil {
		defer rows.Close()
		for rows.Next() {
			var name, content string
			if scanErr := rows.Scan(&name, &content); scanErr == nil {
				fileContents[name] = []byte(content)
			}
		}
	}
	// Global files (prefer import_path as key) — scoped to authenticated user
	user, _ := api.authUserFromContext(c)
	if grows, gerr := api.pool.Query(c, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1`, user.UserID); gerr == nil {
		defer grows.Close()
		for grows.Next() {
			var name, content string
			var importPath *string
			if scanErr := grows.Scan(&name, &content, &importPath); scanErr == nil {
				key := name
				if importPath != nil && strings.TrimSpace(*importPath) != "" {
					key = filepath.ToSlash(strings.TrimSpace(*importPath))
				}
				if _, exists := fileContents[key]; !exists {
					fileContents[key] = []byte(content)
				}
			}
		}
	}

	if err := registry.TryCompileFileContents(fileContents, api.logger); err != nil {
		depOK = false
		depErr = err.Error()
		// Parse missing imports from compiler output
		lines := strings.Split(depErr, "\n")
		reA := regexp.MustCompile(`^([^:\\s]+\\.proto):(\\d+):(\\d+): .*?\\\"([^\\\"]+\\.proto)\\\" .* not found`)
		reB := regexp.MustCompile(`^([^:\\s]+\\.proto):(\\d+):(\\d+): .*open .*?([\\w./-]+\\.proto): no such file or directory`)
		reC := regexp.MustCompile(`^Import \\\"([^\\\"]+\\.proto)\\\" was not found`)
		// Basename from 'file not found: <temp>/<name>.proto'
		reE := regexp.MustCompile(`file not found:\s+.*?[\\/]?([^\\/]+\\.proto)$`)
		seen := map[string]bool{}
		for _, ln := range lines {
			if m := reA.FindStringSubmatch(ln); len(m) > 0 {
				if !seen[m[4]] {
					seen[m[4]] = true
					missing = append(missing, m[4])
				}
				continue
			}
			if m := reB.FindStringSubmatch(ln); len(m) > 0 {
				if !seen[m[4]] {
					seen[m[4]] = true
					missing = append(missing, m[4])
				}
				continue
			}
			if m := reC.FindStringSubmatch(ln); len(m) > 0 {
				if !seen[m[1]] {
					seen[m[1]] = true
					missing = append(missing, m[1])
				}
			}
			if m := reE.FindStringSubmatch(ln); len(m) > 0 {
				base := m[1]
				missing = append(missing, base)
				seen[base] = true
			}
		}
	}

	resp := gin.H{"message": "Protobuf deleted successfully", "dependencyCheck": gin.H{"ok": depOK}}
	if !depOK {
		resp["dependencyCheck"].(gin.H)["error"] = depErr
		if len(missing) > 0 {
			resp["dependencyCheck"].(gin.H)["missing"] = missing
		}
	}
	api.recomputeCollectionRPCStatsByIDBestEffort(c.Request.Context(), collectionID)
	c.JSON(http.StatusOK, resp)
}

// checkCollectionProtobufs validates that the selected collection's protos resolve with globals
// and returns missing imports (non-blocking health check)
func (api *API) checkCollectionProtobufs(c *gin.Context) {
	collectionID := c.Param("id")

	if _, ok := api.requireCollectionOwned(c, collectionID); !ok {
		return
	}

	result, err := api.compileCollectionProtos(c, collectionID)
	if err != nil {
		if errors.Is(err, ErrInvalidCollectionID) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
			return
		}
		if errors.Is(err, ErrCollectionNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
			return
		}
		api.logger.Error().Err(err).Str("collectionId", collectionID).Msg("Failed to compile collection protos for check")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to check protos"})
		return
	}

	c.JSON(http.StatusOK, protoCompileResultToDependencyCheck(result))
}


// listCollectionProtobufs returns all protobuf descriptors available for a collection
func (api *API) listCollectionProtobufs(c *gin.Context) {
	collectionID := c.Param("id")

	if _, ok := api.requireCollectionOwned(c, collectionID); !ok {
		return
	}

	// Pagination params for collection items
	limit := 50
	if v := strings.TrimSpace(c.Query("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 500 {
			limit = n
		}
	}
	var lastName string
	var lastUpdated time.Time
	if cur := strings.TrimSpace(c.Query("cursor")); cur != "" {
		if b, err := base64.StdEncoding.DecodeString(cur); err == nil {
			parts := strings.SplitN(string(b), "|", 2)
			if len(parts) == 2 {
				lastName = parts[0]
				if ts, err := time.Parse(time.RFC3339Nano, parts[1]); err == nil {
					lastUpdated = ts
				}
			}
		}
	}

	// Get collection-specific protobufs (paginated)
	var colRows pgx.Rows
	var err error
	if !lastUpdated.IsZero() || lastName != "" {
		colRows, err = api.pool.Query(c,
			`SELECT id, name, content, import_path, created_at, updated_at
			 FROM collection_protobufs
			 WHERE collection_id = $1 AND (updated_at, name) < ($2, $3)
			 ORDER BY updated_at DESC, name ASC
			 LIMIT $4`, collectionID, lastUpdated, lastName, limit+1)
	} else {
		colRows, err = api.pool.Query(c,
			`SELECT id, name, content, import_path, created_at, updated_at
			 FROM collection_protobufs
			 WHERE collection_id = $1
			 ORDER BY updated_at DESC, name ASC
			 LIMIT $2`, collectionID, limit+1)
	}
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to query collection protobufs")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch protobufs"})
		return
	}
	defer colRows.Close()

	var collectionProtos []types.CollectionProtobuf
	count := 0
	var nextCursor *string
	for colRows.Next() {
		var proto types.CollectionProtobuf
		err := colRows.Scan(&proto.ID, &proto.Name, &proto.Content, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to scan collection protobuf")
			continue
		}
		proto.CollectionID = collectionID
		count++
		if count <= limit {
			collectionProtos = append(collectionProtos, proto)
		} else {
			cur := base64.StdEncoding.EncodeToString([]byte(proto.Name + "|" + proto.UpdatedAt.Format(time.RFC3339Nano)))
			nextCursor = &cur
			break
		}
	}

	// Get global protobufs for the authenticated user
	user, _ := api.authUserFromContext(c)
	globalRows, err := api.pool.Query(c,
		"SELECT id, name, content, version, import_path, created_at, updated_at FROM protobufs WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1 ORDER BY updated_at DESC, name ASC",
		user.UserID)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to query global protobufs")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch global protobufs"})
		return
	}
	defer globalRows.Close()

	var globalProtos []types.ProtobufDescriptor
	for globalRows.Next() {
		var proto types.ProtobufDescriptor
		err := globalRows.Scan(&proto.ID, &proto.Name, &proto.Content, &proto.Version, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to scan global protobuf")
			continue
		}
		proto.Scope = "global"
		globalProtos = append(globalProtos, proto)
	}

	resp := gin.H{
		"collection": collectionProtos,
		"global":     globalProtos,
	}
	if nextCursor != nil {
		resp["nextCursor"] = *nextCursor
	}
	c.JSON(http.StatusOK, resp)
}

func parseBodyJSON(b []byte) []types.BodyField {
	if len(b) == 0 || string(b) == "null" {
		return []types.BodyField{}
	}
	var raw map[string]any
	if err := json.Unmarshal(b, &raw); err != nil {
		return []types.BodyField{}
	}
	fields := make([]types.BodyField, 0, len(raw))
	for k, v := range raw {
		fields = append(fields, types.BodyField{Path: k, Value: v})
	}
	return fields
}
