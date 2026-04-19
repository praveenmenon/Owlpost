package httpapi

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Collections
func (api *API) listCollections(c *gin.Context) {
	if api.pool != nil {
		ctx := c.Request.Context()
		// Check if migration was applied (is_sample column exists)
		var colExists bool
		_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='collections' AND column_name='is_sample')`).Scan(&colExists)
		// Filter by owner_id if present; fall back to owner_sub for legacy
		uid, ok := api.getUserID(c)
		var ownerSub string
		if sp, ok2 := c.Get("session_profile"); ok2 {
			if m, ok3 := sp.(map[string]any); ok3 {
				if s, ok4 := m["sub"].(string); ok4 {
					ownerSub = strings.TrimSpace(s)
				}
			}
		}
		var rows pgx.Rows
		var err error
		// Use conditional SELECT based on migration status
		if colExists {
			if ok {
				rows, err = api.pool.Query(ctx, `SELECT id, name, description, is_sample, created_at FROM collections WHERE owner_id=$1 ORDER BY created_at ASC`, uid)
			} else {
				if ownerSub != "" {
					rows, err = api.pool.Query(ctx, `SELECT id, name, description, is_sample, created_at FROM collections WHERE owner_sub=$1 ORDER BY created_at ASC`, ownerSub)
				} else {
					rows, err = api.pool.Query(ctx, `SELECT id, name, description, is_sample, created_at FROM collections ORDER BY created_at ASC`)
				}
			}
		} else {
			// Migration not applied - use old query without is_sample
			api.logger.Warn().Msg("Migration not applied - using old query")
			if ok {
				rows, err = api.pool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_id=$1 ORDER BY created_at ASC`, uid)
			} else {
				if ownerSub != "" {
					rows, err = api.pool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_sub=$1 ORDER BY created_at ASC`, ownerSub)
				} else {
					rows, err = api.pool.Query(ctx, `SELECT id, name, description, created_at FROM collections ORDER BY created_at ASC`)
				}
			}
		}
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to query collections")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to list collections"})
			return
		}
		defer rows.Close()
		collections := make([]*types.Collection, 0)
		for rows.Next() {
			var id uuid.UUID
			var name string
			var desc sql.NullString
			var isSample bool
			var createdAt time.Time
			var scanErr error
			if colExists {
				scanErr = rows.Scan(&id, &name, &desc, &isSample, &createdAt)
			} else {
				scanErr = rows.Scan(&id, &name, &desc, &createdAt)
				isSample = false // Default when migration not applied
			}
			if scanErr != nil {
				continue
			}
			// Load requests
			reqRows, _ := api.pool.Query(ctx, `
				SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at, grpc_full_method
				FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, id)
			requests := make([]*types.Request, 0)
			for reqRows.Next() {
				var rid uuid.UUID
				var rname, verb, url string
				var hdrsJSON, bodyJSON []byte
				var protoFQ, respFQ, errRespFQ sql.NullString
				var lastRespJSON []byte
				var lastRespAt sql.NullTime
				var grpcFullMethod sql.NullString
				if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt, &grpcFullMethod); err == nil {
					headers := parseHeadersJSON(hdrsJSON)
					body := parseBodyJSON(bodyJSON)
					var last map[string]any
					if len(lastRespJSON) > 0 {
						_ = json.Unmarshal(lastRespJSON, &last)
					}
					var lastAtPtr *time.Time
					if lastRespAt.Valid {
						la := lastRespAt.Time
						lastAtPtr = &la
					}
					req := &types.Request{
						ID:                rid.String(),
						Name:              rname,
						Method:            verb,
						URL:               url,
						Headers:           headers,
						Body:              body,
						ProtoMessage:      protoFQ.String,
						ResponseType:      respFQ.String,
						ErrorResponseType: errRespFQ.String,
						LastResponse:      last,
						LastResponseAt:    lastAtPtr,
					}
					if grpcFullMethod.Valid {
						req.GrpcFullMethod = grpcFullMethod.String
					}
					requests = append(requests, req)
				}
			}
			reqRows.Close()
			collections = append(collections, &types.Collection{
				ID:          id.String(),
				Name:        name,
				Description: desc.String,
				IsSample:    isSample,
				ProtoRoots:  []string{},
				Variables:   map[string]string{},
				Requests:    requests,
				CreatedAt:   createdAt,
				UpdatedAt:   createdAt,
			})
		}

		// Ensure sample collection exists (seeds once per user if missing).
		// This runs regardless of collection count - it checks if sample exists, not total count.
		if err := api.ensureSampleSeeded(ctx, uid, ownerSub); err != nil {
			api.logger.Warn().Err(err).Msg("Failed to seed sample collection")
		} else {
			// Re-query to include the seeded sample (if it was just created).
			// Check if sample is already in current list to avoid unnecessary re-query.
			hasSampleInList := false
			for _, c := range collections {
				if c.IsSample || c.Name == "Sample Collection" {
					hasSampleInList = true
					break
				}
			}
			// Only re-query if sample wasn't in the list (it was just created).
			if !hasSampleInList {
				// Re-query to include the seeded sample.
				api.logger.Info().Msg("Re-querying collections after seeding sample")
				var rows2 pgx.Rows
				if colExists {
					if ok {
						rows2, err = api.pool.Query(ctx, `SELECT id, name, description, is_sample, created_at FROM collections WHERE owner_id=$1 ORDER BY created_at ASC`, uid)
					} else if ownerSub != "" {
						rows2, err = api.pool.Query(ctx, `SELECT id, name, description, is_sample, created_at FROM collections WHERE owner_sub=$1 ORDER BY created_at ASC`, ownerSub)
					} else {
						rows2, err = api.pool.Query(ctx, `SELECT id, name, description, is_sample, created_at FROM collections ORDER BY created_at ASC`)
					}
				} else {
					if ok {
						rows2, err = api.pool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_id=$1 ORDER BY created_at ASC`, uid)
					} else if ownerSub != "" {
						rows2, err = api.pool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_sub=$1 ORDER BY created_at ASC`, ownerSub)
					} else {
						rows2, err = api.pool.Query(ctx, `SELECT id, name, description, created_at FROM collections ORDER BY created_at ASC`)
					}
				}
				if err == nil {
					defer rows2.Close()
					collections = collections[:0]
					for rows2.Next() {
						var id uuid.UUID
						var name string
						var desc sql.NullString
						var isSample bool
						var createdAt time.Time
						var scanErr error
						if colExists {
							scanErr = rows2.Scan(&id, &name, &desc, &isSample, &createdAt)
						} else {
							scanErr = rows2.Scan(&id, &name, &desc, &createdAt)
							isSample = false
						}
						if scanErr != nil {
							continue
						}
						reqRows, _ := api.pool.Query(ctx, `
							SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at, grpc_full_method
							FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, id)
						requests := make([]*types.Request, 0)
						for reqRows.Next() {
							var rid uuid.UUID
							var rname, verb, url string
							var hdrsJSON, bodyJSON []byte
							var protoFQ, respFQ, errRespFQ sql.NullString
							var lastRespJSON []byte
							var lastRespAt sql.NullTime
							var grpcFullMethod sql.NullString
							if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt, &grpcFullMethod); err == nil {
								headers := parseHeadersJSON(hdrsJSON)
								body := parseBodyJSON(bodyJSON)
								var last map[string]any
								if len(lastRespJSON) > 0 {
									_ = json.Unmarshal(lastRespJSON, &last)
								}
								var lastAtPtr *time.Time
								if lastRespAt.Valid {
									la := lastRespAt.Time
									lastAtPtr = &la
								}
								req := &types.Request{
									ID:                rid.String(),
									Name:              rname,
									Method:            verb,
									URL:               url,
									Headers:           headers,
									Body:              body,
									ProtoMessage:      protoFQ.String,
									ResponseType:      respFQ.String,
									ErrorResponseType: errRespFQ.String,
									LastResponse:      last,
									LastResponseAt:    lastAtPtr,
								}
								if grpcFullMethod.Valid {
									req.GrpcFullMethod = grpcFullMethod.String
								}
								requests = append(requests, req)
							}
						}
						reqRows.Close()
						collections = append(collections, &types.Collection{
							ID:          id.String(),
							Name:        name,
							Description: desc.String,
							IsSample:    isSample,
							ProtoRoots:  []string{},
							Variables:   map[string]string{},
							Requests:    requests,
							CreatedAt:   createdAt,
							UpdatedAt:   createdAt,
						})
					}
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

func (api *API) createCollection(c *gin.Context) {
	var req types.CreateCollectionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if api.pool != nil {
		ctx := c.Request.Context()
		id := uuid.New()
		var desc sql.NullString
		if strings.TrimSpace(req.Description) != "" {
			desc = sql.NullString{String: req.Description, Valid: true}
		}
		uid, has := api.getUserID(c)
		var err error
		if has {
			_, err = api.pool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id) VALUES ($1,$2,$3,$4)`, id, req.Name, desc, uid)
		} else {
			// legacy fallback to owner_sub
			var ownerSub string
			if sp, ok := c.Get("session_profile"); ok {
				if m, ok := sp.(map[string]any); ok {
					if s, ok := m["sub"].(string); ok {
						ownerSub = strings.TrimSpace(s)
					}
				}
			}
			if ownerSub != "" {
				_, err = api.pool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_sub) VALUES ($1,$2,$3,$4)`, id, req.Name, desc, ownerSub)
			} else {
				_, err = api.pool.Exec(ctx, `INSERT INTO collections (id, name, description) VALUES ($1,$2,$3)`, id, req.Name, desc)
			}
		}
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
		var uuidID uuid.UUID
		var name string
		var desc sql.NullString
		var isSample bool
		var createdAt time.Time
		row := api.pool.QueryRow(ctx, `SELECT id, name, description, is_sample, created_at FROM collections WHERE id=$1`, id)
		if err := row.Scan(&uuidID, &name, &desc, &isSample, &createdAt); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		// Load requests
		reqRows, _ := api.pool.Query(ctx, `
			SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at, grpc_full_method
			FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, uuidID)
		requests := make([]*types.Request, 0)
		for reqRows.Next() {
			var rid uuid.UUID
			var rname, verb, url string
			var hdrsJSON, bodyJSON []byte
			var protoFQ, respFQ, errRespFQ sql.NullString
			var lastRespJSON []byte
			var lastRespAt sql.NullTime
			var grpcFullMethod sql.NullString
			if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt, &grpcFullMethod); err == nil {
				headers := parseHeadersJSON(hdrsJSON)
				body := parseBodyJSON(bodyJSON)
				var last map[string]any
				if len(lastRespJSON) > 0 {
					_ = json.Unmarshal(lastRespJSON, &last)
				}
				var lastAtPtr *time.Time
				if lastRespAt.Valid {
					lastAt := lastRespAt.Time
					lastAtPtr = &lastAt
				}
				req := &types.Request{
					ID:                rid.String(),
					Name:              rname,
					Method:            verb,
					URL:               url,
					Headers:           headers,
					Body:              body,
					ProtoMessage:      protoFQ.String,
					ResponseType:      respFQ.String,
					ErrorResponseType: errRespFQ.String,
					LastResponse:      last,
					LastResponseAt:    lastAtPtr,
				}
				if grpcFullMethod.Valid {
					req.GrpcFullMethod = grpcFullMethod.String
				}
				requests = append(requests, req)
			}
		}
		reqRows.Close()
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
		var desc sql.NullString
		if strings.TrimSpace(collection.Description) != "" {
			desc = sql.NullString{String: collection.Description, Valid: true}
		}
		ct, err := api.pool.Exec(ctx, `UPDATE collections SET name=$2, description=$3 WHERE id=$1`, id, collection.Name, desc)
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
		ct, err := api.pool.Exec(ctx, `DELETE FROM collections WHERE id=$1`, id)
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

	// Ask registry for merged messageTypesWithPrecedence with collection precedence
	messageTypesWithPrecedence, err := api.registry.GetMessageTypesWithPrecedence(id)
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
	// Global files (prefer import_path as key)
	if grows, gerr := api.pool.Query(c, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL`); gerr == nil {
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

	if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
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

	// Reload protobuf descriptors in the registry
	if err := api.registry.ReloadDescriptors(); err != nil {
		api.logger.Warn().Err(err).Msg("Failed to reload protobuf descriptors")
	}

	resp := gin.H{"message": "Protobuf deleted successfully", "dependencyCheck": gin.H{"ok": depOK}}
	if !depOK {
		resp["dependencyCheck"].(gin.H)["error"] = depErr
		if len(missing) > 0 {
			resp["dependencyCheck"].(gin.H)["missing"] = missing
		}
	}
	c.JSON(http.StatusOK, resp)
}

// checkCollectionProtobufs validates that the selected collection's protos resolve with globals
// and returns missing imports (non-blocking health check)
func (api *API) checkCollectionProtobufs(c *gin.Context) {
	collectionID := c.Param("id")

	fileContents := map[string][]byte{}
	// Keep a separate snapshot of collection files to drive reference detection
	collectionContents := map[string][]byte{}
	collectionPaths := map[string]bool{}
	collectionBases := map[string]bool{}
	// Collection files
	if rows, qerr := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); qerr == nil {
		defer rows.Close()
		for rows.Next() {
			var name, content string
			if scanErr := rows.Scan(&name, &content); scanErr == nil {
				fileContents[name] = []byte(content)
				collectionContents[name] = []byte(content)
				collectionPaths[filepath.ToSlash(name)] = true
				collectionBases[filepath.Base(name)] = true
			}
		}
	}
	// Global files
	type globalMeta struct {
		Name, Content string
		ImportPath    *string
		Version       *string
	}
	globals := make([]globalMeta, 0)
	// Get current user ID to filter global protobufs
	uid, hasUID := api.getUserID(c)
	if !hasUID {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not authenticated"})
		return
	}
	if grows, gerr := api.pool.Query(c, `SELECT name, content, import_path, version FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); gerr == nil {
		defer grows.Close()
		for grows.Next() {
			var name, content string
			var importPath *string
			var version *string
			if scanErr := grows.Scan(&name, &content, &importPath, &version); scanErr == nil {
				globals = append(globals, globalMeta{Name: name, Content: content, ImportPath: importPath, Version: version})
				key := name
				if importPath != nil && strings.TrimSpace(*importPath) != "" {
					key = filepath.ToSlash(strings.TrimSpace(*importPath))
				}
				// Prefer collection files over globals: only add global if collection doesn't provide it
				if _, exists := fileContents[key]; !exists {
					fileContents[key] = []byte(content)
				}
			}
		}
	}

	// Compute referenced globals from collection imports (only from collection contents)
	reImport := regexp.MustCompile(`import\s+"([^"]+\.proto)";`)
	globalByPath := make(map[string]globalMeta)
	globalByBase := make(map[string]globalMeta)
	for _, g := range globals {
		key := g.Name
		if g.ImportPath != nil && strings.TrimSpace(*g.ImportPath) != "" {
			key = filepath.ToSlash(strings.TrimSpace(*g.ImportPath))
		}
		globalByPath[key] = g
		base := filepath.Base(key)
		if _, ok := globalByBase[base]; !ok {
			globalByBase[base] = g
		}
	}
	referencedSet := make(map[string]globalMeta)
	for name, b := range collectionContents { // Only collection files
		_ = name
		content := string(b)
		imports := reImport.FindAllStringSubmatch(content, -1)
		for _, m := range imports {
			if len(m) < 2 {
				continue
			}
			imp := filepath.ToSlash(strings.TrimSpace(m[1]))
			base := filepath.Base(imp)
			// If this import is satisfied by collection (by path or basename), skip
			if collectionPaths[imp] || collectionBases[base] {
				continue
			}
			if g, ok := globalByPath[imp]; ok {
				referencedSet[g.Name] = g
				continue
			}
			// fallback to basename match
			if g, ok := globalByBase[base]; ok {
				referencedSet[g.Name] = g
			}
		}
	}

	if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
		depErr := err.Error()
		// Try to produce per-file issues
		type Issue struct{ File, Type, Message, Missing, Location, ConflictWith string }
		issues := []Issue{}
		missingSet := map[string]bool{}

		lines := strings.Split(depErr, "\n")
		// Patterns capturing: source file, location, and missing import (robust)
		reA := regexp.MustCompile(`.*?([^:\s]+\.proto):(\d+):(\d+): .*?\"([^\"]+\.proto)\" .* not found`)
		reB := regexp.MustCompile(`.*?([^:\s]+\.proto):(\d+):(\d+): .*open .*?([^"'\s:]+\.proto): no such file or directory`)
		reC := regexp.MustCompile(`.*?Import \"([^\"]+\.proto)\" was not found`) // no source prefix
		// Generic resolver failures (e.g., well-known types not bundled)
		reD := regexp.MustCompile(`could not resolve import \"([^\"]+\.proto)\"`)
		// Basename from 'file not found: <temp>/<name>.proto'
		reE := regexp.MustCompile(`file not found:\s+.*?[\\/]?([^\\/]+\.proto)$`)
		// Duplicate/Conflict patterns (best-effort)
		reDup1 := regexp.MustCompile(`^([^:\s]+\.proto):(\d+):(\d+): .*duplicate symbol .*?['\"]([A-Za-z0-9_\.]+)['\"].* in (.+\.proto)`)
		reDup2 := regexp.MustCompile(`^([^:\s]+\.proto):(\d+):(\d+): .*already defined in ['\"]?([^'\"]+\.proto)['\"]?`)
		for _, ln := range lines {
			if m := reA.FindStringSubmatch(ln); len(m) > 0 {
				src, line, col, miss := m[1], m[2], m[3], m[4]
				missingSet[miss] = true
				issues = append(issues, Issue{File: src, Type: "error", Missing: miss, Location: line + ":" + col, Message: "Missing import: " + miss})
				continue
			}
			if m := reD.FindStringSubmatch(ln); len(m) > 0 {
				miss := strings.TrimSpace(m[1])
				missingSet[miss] = true
				issues = append(issues, Issue{File: "", Type: "error", Missing: miss, Message: "Missing import: " + miss})
				continue
			}
			if m := reB.FindStringSubmatch(ln); len(m) > 0 {
				src, line, col, miss := m[1], m[2], m[3], m[4]
				missingSet[miss] = true
				issues = append(issues, Issue{File: src, Type: "error", Missing: miss, Location: line + ":" + col, Message: "Missing import: " + miss})
				continue
			}
			if m := reC.FindStringSubmatch(ln); len(m) > 0 {
				miss := m[1]
				missingSet[miss] = true
				issues = append(issues, Issue{File: "", Type: "error", Missing: miss, Message: "Missing import: " + miss})
				continue
			}
			if m := reE.FindStringSubmatch(ln); len(m) > 0 {
				base := m[1]
				missingSet[base] = true
				issues = append(issues, Issue{File: "", Type: "error", Missing: base, Message: "Missing file: " + base})
				continue
			}
			if m := reDup1.FindStringSubmatch(ln); len(m) > 0 {
				src, line, col, symbol, other := m[1], m[2], m[3], m[4], strings.TrimSpace(m[5])
				issues = append(issues, Issue{File: src, Type: "error", Location: line + ":" + col, ConflictWith: other, Message: "Duplicate symbol: " + symbol + " (conflicts with " + other + ")"})
				continue
			}
			if m := reDup2.FindStringSubmatch(ln); len(m) > 0 {
				src, line, col, other := m[1], m[2], m[3], strings.TrimSpace(m[4])
				issues = append(issues, Issue{File: src, Type: "error", Location: line + ":" + col, ConflictWith: other, Message: "Already defined in: " + other})
				continue
			}
		}
		// Flatten missing
		missing := make([]string, 0, len(missingSet))
		for k := range missingSet {
			missing = append(missing, k)
		}
		// referenced globals payload
		referenced := make([]gin.H, 0, len(referencedSet))
		for _, g := range referencedSet {
			referenced = append(referenced, gin.H{
				"name": g.Name,
				"importPath": func() *string {
					if g.ImportPath != nil {
						s := filepath.ToSlash(strings.TrimSpace(*g.ImportPath))
						return &s
					}
					return nil
				}(),
				"version": g.Version,
			})
		}
		c.JSON(http.StatusOK, gin.H{"ok": false, "error": depErr, "missing": missing, "issues": issues, "referencedGlobals": referenced})
		return
	}
	// Success
	// referenced globals payload
	referenced := make([]gin.H, 0, len(referencedSet))
	for _, g := range referencedSet {
		referenced = append(referenced, gin.H{
			"name": g.Name,
			"importPath": func() *string {
				if g.ImportPath != nil {
					s := filepath.ToSlash(strings.TrimSpace(*g.ImportPath))
					return &s
				}
				return nil
			}(),
			"version": g.Version,
		})
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "referencedGlobals": referenced})
}

// listCollectionProtobufs returns all protobuf descriptors available for a collection
func (api *API) listCollectionProtobufs(c *gin.Context) {
	collectionID := c.Param("id")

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

	// Get global protobufs (unchanged, not paginated here)
	globalRows, err := api.pool.Query(c,
		"SELECT id, name, content, version, import_path, created_at, updated_at FROM protobufs WHERE deleted_at IS NULL ORDER BY updated_at DESC, name ASC")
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
