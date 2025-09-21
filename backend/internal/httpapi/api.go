package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"encoding/base64"
	"strconv"

	"github.com/datahopper/backend/internal/registry"
	"github.com/datahopper/backend/internal/runner"
	"github.com/datahopper/backend/internal/types"
	"github.com/datahopper/backend/internal/workspace"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/rs/zerolog"
)

// generateVersionString returns a timestamp-based version like v20250902T120304
func generateVersionString() string {
	return "v" + time.Now().UTC().Format("20060102150405")
}

// API provides HTTP API endpoints for DataHopper
type API struct {
	registry  *registry.Service
	workspace *workspace.Service
	runner    *runner.Service
	logger    zerolog.Logger
}

// NewAPI creates a new API instance
func NewAPI(registry *registry.Service, workspace *workspace.Service, runner *runner.Service, logger zerolog.Logger) *API {
	api := &API{
		registry:  registry,
		workspace: workspace,
		runner:    runner,
		logger:    logger,
	}

	// Set loggers for services
	registry.SetLogger(logger)
	runner.SetLogger(logger)

	return api
}

// SetupRoutes sets up all the API routes
func (api *API) SetupRoutes(router *gin.Engine) {
	RegisterRoutes(router, api)
}

// getUserID extracts UUID from session_profile.user_id if available
func (api *API) getUserID(c *gin.Context) (uuid.UUID, bool) {
	if sp, ok := c.Get("session_profile"); ok {
		if m, ok := sp.(map[string]any); ok {
			if s, ok := m["user_id"].(string); ok {
				if id, err := uuid.Parse(strings.TrimSpace(s)); err == nil {
					return id, true
				}
			}
		}
	}
	return uuid.Nil, false
}

// testMultipart is a simple test endpoint for debugging multipart form handling
func (api *API) testMultipart(c *gin.Context) {
	// Try to get multipart form
	form, err := c.MultipartForm()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Multipart form error: " + err.Error()})
		return
	}

	// Log what we received
	api.logger.Info().Interface("form", form).Msg("Received multipart form")

	c.JSON(http.StatusOK, gin.H{
		"message": "Multipart form received successfully",
		"files":   len(form.File),
		"values":  len(form.Value),
	})
}

// registerProtos handles both JSON (path-based) and multipart form data (file upload) requests
func (api *API) registerProtos(c *gin.Context) {
	// Check if this is a multipart form (file upload) or JSON (path-based)
	contentType := c.GetHeader("Content-Type")

	if strings.Contains(contentType, "multipart/form-data") {
		// Handle file upload
		api.registerProtosFromUpload(c)
	} else {
		// Handle path-based registration
		api.registerProtosFromPath(c)
	}
}

// registerProtosFromPath handles registration from file paths
func (api *API) registerProtosFromPath(c *gin.Context) {
	var req struct {
		Path         string   `json:"path" binding:"required"`
		IncludePaths []string `json:"includePaths"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if err := api.registry.RegisterRoot(req.Path, req.IncludePaths); err != nil {
		api.logger.Error().Err(err).Str("path", req.Path).Msg("Failed to register protos")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Protobuf files registered successfully"})
}

func canonicalize(b []byte) []byte {
	// strip UTF-8 BOM
	if len(b) >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF {
		b = b[3:]
	}
	// normalize CRLF to LF
	return []byte(strings.ReplaceAll(string(b), "\r\n", "\n"))
}

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return fmt.Sprintf("%x", sum[:])
}

// registerProtosFromUpload handles registration from uploaded files using virtual filesystem
func (api *API) registerProtosFromUpload(c *gin.Context) {
	// Get multipart form directly
	form, err := c.MultipartForm()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Failed to get multipart form: " + err.Error()})
		return
	}

	files := form.File["files"]
	if len(files) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No files uploaded"})
		return
	}

	// Optional logical relative paths array (same order as files)
	var relPaths []string
	if vals, ok := form.Value["relativePaths"]; ok && len(vals) > 0 {
		_ = json.Unmarshal([]byte(vals[0]), &relPaths)
	}

	// Read all uploaded files into memory for virtual filesystem
	fileContents := make(map[string][]byte)
	var filenames []string
	logicalPathByName := make(map[string]string)

	for idx, fileHeader := range files {
		filename := fileHeader.Filename
		api.logger.Info().Str("originalFilename", fileHeader.Filename).Msg("Processing uploaded file")
		filename = filepath.Base(filename)
		if !strings.HasSuffix(filename, ".proto") {
			continue
		}
		f, err := fileHeader.Open()
		if err != nil {
			api.logger.Error().Err(err).Str("filename", fileHeader.Filename).Msg("Failed to open uploaded file")
			continue
		}
		content, err := io.ReadAll(f)
		_ = f.Close()
		if err != nil {
			api.logger.Error().Err(err).Str("filename", filename).Msg("Failed to read file")
			continue
		}
		fileContents[filename] = content
		filenames = append(filenames, filename)
		// record logical path if provided
		if idx < len(relPaths) && strings.TrimSpace(relPaths[idx]) != "" {
			logicalPathByName[filename] = relPaths[idx]
		}
	}

	if len(fileContents) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No valid .proto files found in upload"})
		return
	}

	api.logger.Info().Int("fileCount", len(fileContents)).Strs("filenames", filenames).Msg("About to register proto files using virtual filesystem")

	// Register using virtual filesystem approach
	if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
		api.logger.Error().Err(err).Strs("filenames", filenames).Msg("Failed to register uploaded protos with virtual filesystem")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// Persist uploaded protos as GLOBAL versioned records with content hash dedupe
	if apiRunnerPool != nil {
		uid, hasUID := api.getUserID(c)
		persisted := 0
		for name, raw := range fileContents {
			if !strings.HasSuffix(strings.ToLower(name), ".proto") {
				continue
			}
			canon := canonicalize(raw)
			hash := sha256Hex(canon)
			var importPath *string
			if lp, ok := logicalPathByName[name]; ok {
				lp = filepath.ToSlash(lp)
				importPath = &lp
			}
			// Does an identical version already exist (scoped by owner)?
			var existing struct {
				ID      int
				Version string
				Active  bool
			}
			var row pgx.Row
			if hasUID {
				row = apiRunnerPool.QueryRow(c, `
					SELECT id, version, active FROM protobufs
					WHERE name=$1 AND content_sha256=$2 AND (owner_id=$3) AND deleted_at IS NULL
					LIMIT 1`, name, hash, uid)
			} else {
				row = apiRunnerPool.QueryRow(c, `
					SELECT id, version, active FROM protobufs
					WHERE name=$1 AND content_sha256=$2 AND owner_id IS NULL AND deleted_at IS NULL
					LIMIT 1`, name, hash)
			}
			err := row.Scan(&existing.ID, &existing.Version, &existing.Active)
			if err == nil {
				if !existing.Active {
					_, _ = apiRunnerPool.Exec(c, `UPDATE protobufs SET active=FALSE WHERE name=$1 AND ((owner_id=$2) OR (owner_id IS NULL AND $2 IS NULL))`, name, func() any {
						if hasUID {
							return uid
						}
						return nil
					}())
					_, _ = apiRunnerPool.Exec(c, `UPDATE protobufs SET active=TRUE, updated_at=NOW() WHERE id=$1`, existing.ID)
				} else {
					_, _ = apiRunnerPool.Exec(c, `UPDATE protobufs SET updated_at=NOW() WHERE id=$1`, existing.ID)
				}
				continue
			}
			version := generateVersionString()
			if hasUID {
				_, _ = apiRunnerPool.Exec(c, `
					INSERT INTO protobufs (name, content, version, active, content_sha256, import_path, owner_id)
					VALUES ($1, $2, $3, TRUE, $4, $5, $6)
					ON CONFLICT (name) DO UPDATE
					SET content=EXCLUDED.content,
						content_sha256=EXCLUDED.content_sha256,
						version=EXCLUDED.version,
						import_path=EXCLUDED.import_path,
						active=TRUE,
						deleted_at=NULL,
						updated_at=NOW()`, name, string(canon), version, hash, importPath, uid)
			} else {
				_, _ = apiRunnerPool.Exec(c, `
					INSERT INTO protobufs (name, content, version, active, content_sha256, import_path)
					VALUES ($1, $2, $3, TRUE, $4, $5)
					ON CONFLICT (name) DO UPDATE
					SET content=EXCLUDED.content,
						content_sha256=EXCLUDED.content_sha256,
						version=EXCLUDED.version,
						import_path=EXCLUDED.import_path,
						active=TRUE,
						deleted_at=NULL,
						updated_at=NOW()`, name, string(canon), version, hash, importPath)
			}
			_, _ = apiRunnerPool.Exec(c, `UPDATE protobufs SET active=FALSE WHERE name=$1 AND content_sha256<>$2 AND ((owner_id=$3) OR (owner_id IS NULL AND $3 IS NULL))`, name, hash, func() any {
				if hasUID {
					return uid
				}
				return nil
			}())
			persisted++
		}

		api.logger.Info().Int("persistedCount", persisted).Msg("Persisted uploaded global protobufs to database (versioned, hash-deduped, paths, owner scoped)")

		if err := api.registry.ReloadDescriptors(); err != nil {
			api.logger.Warn().Err(err).Msg("ReloadDescriptors after upload failed")
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "Protobuf files uploaded and registered successfully using virtual filesystem",
		"fileCount": len(fileContents),
		"files":     filenames,
	})
}

// List available message types
func (api *API) listMessages(c *gin.Context) {
	// Return whatever is currently loaded in-memory. If empty, the UI can retry
	// after registry loads from DB through other flows.
	messageTypes, err := api.registry.ListMessageTypes()
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to list message types")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// Convert to response format
	messages := make([]gin.H, len(messageTypes))
	for i, msgType := range messageTypes {
		messages[i] = gin.H{"fqName": msgType}
	}

	c.JSON(http.StatusOK, messages)
}

// listCollectionMessages returns message FQNs with collection precedence for a given collection
func (api *API) listCollectionMessages(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	if id == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "collection id is required"})
		return
	}

	// Ensure registry is loaded
	if err := api.ensureRegistryLoaded(); err != nil {
		api.logger.Error().Err(err).Msg("Failed to ensure registry is loaded")
	}

	// Ask registry for merged types with collection precedence
	types, err := api.registry.GetMessageTypesWithPrecedence(id)
	if err != nil {
		// For new collections with no protobufs, return empty array instead of error
		api.logger.Info().Err(err).Str("collectionId", id).Msg("No protobufs found for collection, returning empty array")
		c.JSON(http.StatusOK, []string{})
		return
	}
	// Respond as an array of strings for simplicity (frontend maps to objects)
	c.JSON(http.StatusOK, types)
}

// Get message field details
func (api *API) getMessageFields(c *gin.Context) {
	fqn := c.Param("fqn")
	if fqn == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Message FQN is required"})
		return
	}

	if err := api.ensureRegistryLoaded(); err != nil {
		api.logger.Error().Err(err).Msg("Failed to ensure registry is loaded")
	}

	// Build flattened list of fields including nested paths
	visited := make(map[string]bool)
	collected := make(map[string]bool)
	fields, err := api.flattenMessageFields(fqn, "", visited, 0, collected)
	if err != nil {
		api.logger.Error().Err(err).Str("fqn", fqn).Msg("Failed to flatten message fields")
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"fqn":    fqn,
		"fields": fields,
	})
}

// getMessageSchema returns comprehensive schema metadata for a message
func (api *API) getMessageSchema(c *gin.Context) {
	fqn := c.Param("fqn")
	if fqn == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "message FQN is required"})
		return
	}

	if err := api.ensureRegistryLoaded(); err != nil {
		api.logger.Error().Err(err).Msg("Failed to ensure registry is loaded")
	}

	schema, err := api.registry.GetSchemaService().GetMessageSchema(fqn)
	if err != nil {
		api.logger.Error().Err(err).Str("fqn", fqn).Msg("Failed to get message schema")
		c.JSON(http.StatusNotFound, gin.H{"error": fmt.Sprintf("message schema not found: %s", fqn)})
		return
	}

	c.JSON(http.StatusOK, schema)
}

// ensureRegistryLoaded attempts to load registry from DB if the in-memory registry is empty
func (api *API) ensureRegistryLoaded() error {
	// Simple heuristic: if ListMessageTypes returns 0, try to LoadAnyAvailableRegistry
	types, err := api.registry.ListMessageTypes()
	if err == nil && len(types) > 0 {
		return nil
	}
	ctx := context.Background()
	err = api.registry.LoadAnyAvailableRegistry(ctx)
	if err != nil {
		// If no registry exists at all, that's okay - just log and continue
		api.logger.Debug().Err(err).Msg("No registry found, continuing without registry")
		return nil
	}
	return nil
}

// flattenMessageFields recursively flattens fields of a message into dot-paths using registry immediate fields
func (api *API) flattenMessageFields(fqn string, prefix string, visited map[string]bool, depth int, collected map[string]bool) ([]gin.H, error) {
	// Guard against deep or cyclic graphs
	if depth > 20 {
		return nil, fmt.Errorf("max nesting depth exceeded for %s", fqn)
	}
	key := prefix + "|" + fqn
	if visited[key] {
		return []gin.H{}, nil
	}
	visited[key] = true

	api.logger.Debug().
		Str("method", "flattenMessageFields").
		Str("fqn", fqn).
		Int("depth", depth).
		Msg("Calling GetComprehensiveMessageFields")

	// Use GetComprehensiveMessageFields to get all nested fields with oneof information
	comprehensive, err := api.registry.GetComprehensiveMessageFields(fqn)
	if err != nil {
		api.logger.Debug().
			Str("method", "flattenMessageFields").
			Str("fqn", fqn).
			Str("error", err.Error()).
			Msg("GetComprehensiveMessageFields failed")

		// Only bubble up for the root; for nested, treat as leaf
		if depth == 0 {
			return nil, fmt.Errorf("message not found: %s", fqn)
		}
		return []gin.H{}, nil
	}

	api.logger.Debug().
		Str("method", "flattenMessageFields").
		Str("fqn", fqn).
		Int("fieldCount", len(comprehensive)).
		Msg("GetComprehensiveMessageFields succeeded")

	var out []gin.H
	for _, raw := range comprehensive {
		name, _ := raw["name"].(string)
		// Prefer fully-computed path from registry if present to avoid duplication
		path := name
		if rp, ok := raw["path"].(string); ok && rp != "" {
			path = rp
		} else if prefix != "" {
			path = prefix + "." + name
		}
		typ, _ := raw["type"].(string)
		repeated, _ := raw["repeated"].(bool)
		optional, _ := raw["optional"].(bool)
		isMsg, _ := raw["message"].(bool)
		msgType, _ := raw["messageType"].(string)

		// Deduplicate by full path for all entries to avoid repeats rendered in the UI
		if collected[path] {
			continue
		}
		collected[path] = true

		entry := gin.H{
			"path":     path,
			"name":     name,
			"type":     typ,
			"repeated": repeated,
			"optional": optional,
			"message":  isMsg,
		}
		if msgType != "" {
			entry["messageType"] = msgType
		}
		if enumFlag, ok := raw["enum"].(bool); ok && enumFlag {
			entry["enum"] = true
			if ev, ok := raw["enumValues"].([]string); ok {
				entry["enumValues"] = ev
			} else if ia, ok := raw["enumValues"].([]interface{}); ok {
				vals := make([]string, 0, len(ia))
				for _, v := range ia {
					if s, ok := v.(string); ok {
						vals = append(vals, s)
					}
				}
				entry["enumValues"] = vals
			}
		}
		// Add oneof information
		if oneofFlag, ok := raw["oneof"].(bool); ok && oneofFlag {
			entry["oneof"] = true
			if oneofName, ok := raw["oneofName"].(string); ok {
				entry["oneofName"] = oneofName
			}
		}
		out = append(out, entry)

		// Do not recurse here: GetComprehensiveMessageFields already returned nested entries with full paths
	}
	return out, nil
}

// helper to convert map headers to HeaderKV slice
func toHeaderKV(m map[string]string) []types.HeaderKV {
	if m == nil {
		return nil
	}
	out := make([]types.HeaderKV, 0, len(m))
	for k, v := range m {
		out = append(out, types.HeaderKV{Key: k, Value: v})
	}
	return out
}

// JSON helpers
func parseHeadersJSON(b []byte) []types.HeaderKV {
	if len(b) == 0 || string(b) == "null" {
		return []types.HeaderKV{}
	}
	m := map[string]string{}
	if err := json.Unmarshal(b, &m); err != nil {
		return []types.HeaderKV{}
	}
	return toHeaderKV(m)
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

// Collection-specific protobuf management functions

// registerCollectionProtobuf handles registration of protobuf descriptors for collections
func (api *API) registerCollectionProtobuf(c *gin.Context) {
	var req types.ProtobufRegistrationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Validate collection ID when scope is collection
	if req.Scope == "collection" && (req.CollectionID == nil || *req.CollectionID == "") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "collectionId is required when scope is collection"})
		return
	}

	// Validate collection exists when scope is collection
	if req.Scope == "collection" {
		var exists bool
		err := apiRunnerPool.QueryRow(c, "SELECT EXISTS(SELECT 1 FROM collections WHERE id = $1)", *req.CollectionID).Scan(&exists)
		if err != nil || !exists {
			c.JSON(http.StatusBadRequest, gin.H{"error": "collection not found"})
			return
		}
	}

	// Store the protobuf descriptor
	var id int
	var err error

	if req.Scope == "global" {
		err = apiRunnerPool.QueryRow(c,
			"INSERT INTO protobufs (name, content) VALUES ($1, $2) RETURNING id",
			req.Name, req.Content).Scan(&id)
	} else {
		err = apiRunnerPool.QueryRow(c,
			`INSERT INTO collection_protobufs (collection_id, name, content)
             VALUES ($1, $2, $3)
             ON CONFLICT (collection_id, name)
             DO UPDATE SET content=EXCLUDED.content, updated_at=NOW()
             RETURNING id`,
			*req.CollectionID, req.Name, req.Content).Scan(&id)
	}

	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to register protobuf")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to register protobuf"})
		return
	}

	// Reload protobuf descriptors in the registry
	if err := api.registry.ReloadDescriptors(); err != nil {
		api.logger.Warn().Err(err).Msg("Failed to reload protobuf descriptors")
	}

	c.JSON(http.StatusCreated, gin.H{"id": id, "message": "Protobuf registered successfully"})
}

// listGlobalProtobufs returns all global protobuf descriptors
func (api *API) listGlobalProtobufs(c *gin.Context) {
	// Parse pagination parameters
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

	// Scope by owner_id; legacy rows with NULL owner_id are considered global (visible to everyone or only to users without owner_id? We will show only user-owned rows for now.)
	uid, hasUID := api.getUserID(c)
	var rows pgx.Rows
	var err error
	if hasUID {
		if !lastUpdated.IsZero() || lastName != "" {
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND owner_id=$1 AND (updated_at, name) < ($2, $3)
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $4`, uid, lastUpdated, lastName, limit+1)
		} else {
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND owner_id=$1
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $2`, uid, limit+1)
		}
	} else {
		// No user_id; return only legacy global rows with NULL owner_id
		if !lastUpdated.IsZero() || lastName != "" {
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND owner_id IS NULL AND (updated_at, name) < ($1, $2)
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $3`, lastUpdated, lastName, limit+1)
		} else {
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND owner_id IS NULL
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $1`, limit+1)
		}
	}
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to query global protobufs")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch global protobufs"})
		return
	}
	defer rows.Close()

	var globalProtos []types.ProtobufDescriptor
	count := 0
	var nextCursor *string
	for rows.Next() {
		var proto types.ProtobufDescriptor
		if err := rows.Scan(&proto.ID, &proto.Name, &proto.Content, &proto.Version, &proto.ImportPath, &proto.CreatedAt, &proto.UpdatedAt); err != nil {
			api.logger.Error().Err(err).Msg("Failed to scan global protobuf")
			continue
		}
		proto.Scope = "global"
		count++
		if count <= limit {
			globalProtos = append(globalProtos, proto)
		} else {
			// extra row to compute nextCursor
			cur := base64.StdEncoding.EncodeToString([]byte(proto.Name + "|" + proto.UpdatedAt.Format(time.RFC3339Nano)))
			nextCursor = &cur
			break
		}
	}

	resp := gin.H{"global": globalProtos}
	if nextCursor != nil {
		resp["nextCursor"] = *nextCursor
	}
	c.JSON(http.StatusOK, resp)
}

// deleteGlobalProtobuf soft-deletes a global proto (all versions or a specific version)
func (api *API) deleteGlobalProtobuf(c *gin.Context) {
	name := c.Param("name")
	if strings.TrimSpace(name) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name is required"})
		return
	}
	var versionPtr *string
	if v := strings.TrimSpace(c.Query("version")); v != "" {
		versionPtr = &v
	}
	if apiRunnerPool != nil {
		if versionPtr == nil {
			if _, err := apiRunnerPool.Exec(c, `UPDATE protobufs SET deleted_at=NOW() WHERE name=$1 AND deleted_at IS NULL`, name); err != nil {
				api.logger.Error().Err(err).Str("name", name).Msg("Failed to soft-delete global protos")
				c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete protobufs"})
				return
			}
		} else {
			if _, err := apiRunnerPool.Exec(c, `UPDATE protobufs SET deleted_at=NOW() WHERE name=$1 AND version=$2 AND deleted_at IS NULL`, name, *versionPtr); err != nil {
				api.logger.Error().Err(err).Str("name", name).Str("version", *versionPtr).Msg("Failed to soft-delete global proto version")
				c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete protobuf"})
				return
			}
		}
	}
	// Reload registry to reflect deletion
	if err := api.registry.ReloadDescriptors(); err != nil {
		api.logger.Warn().Err(err).Msg("ReloadDescriptors after global delete failed")
	}
	c.JSON(http.StatusOK, gin.H{"message": "Global proto deleted"})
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
		colRows, err = apiRunnerPool.Query(c,
			`SELECT id, name, content, import_path, created_at, updated_at
			 FROM collection_protobufs
			 WHERE collection_id = $1 AND (updated_at, name) < ($2, $3)
			 ORDER BY updated_at DESC, name ASC
			 LIMIT $4`, collectionID, lastUpdated, lastName, limit+1)
	} else {
		colRows, err = apiRunnerPool.Query(c,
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
	globalRows, err := apiRunnerPool.Query(c,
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

// deleteCollectionProtobuf removes a collection-specific protobuf descriptor
func (api *API) deleteCollectionProtobuf(c *gin.Context) {
	collectionID := c.Param("id")
	protoID := c.Param("protoId")

	result, err := apiRunnerPool.Exec(c,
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
	// together with active globals. We do not rollback delete; we only report issues.
	depOK := true
	var depErr string
	var missing []string

	fileContents := map[string][]byte{}
	// Remaining collection files
	if rows, qerr := apiRunnerPool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); qerr == nil {
		defer rows.Close()
		for rows.Next() {
			var name, content string
			if scanErr := rows.Scan(&name, &content); scanErr == nil {
				fileContents[name] = []byte(content)
			}
		}
	}
	// Global files (prefer import_path as key)
	if grows, gerr := apiRunnerPool.Query(c, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL`); gerr == nil {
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
	if rows, qerr := apiRunnerPool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); qerr == nil {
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
	if grows, gerr := apiRunnerPool.Query(c, `SELECT name, content, import_path, version FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); gerr == nil {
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

// Request execution
func (api *API) runRequest(c *gin.Context) {
	var req runner.RunReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Ensure registry loaded before running
	if err := api.ensureRegistryLoaded(); err != nil {
		api.logger.Error().Err(err).Msg("Failed to ensure registry is loaded before run")
	}

	// Execute request
	result, err := api.runner.Run(&req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to execute request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	// Persist last response if requestId provided and DB configured
	if apiRunnerPool != nil {
		var ids struct {
			CollectionId *string `json:"collectionId"`
			RequestId    *string `json:"requestId"`
		}
		// Ignore bind error; we'll persist only if present
		_ = c.ShouldBindJSON(&ids)
		if ids.RequestId != nil {
			respObj := map[string]any{
				"status":      result.Status,
				"headers":     result.Headers,
				"decoded":     result.Decoded,
				"raw":         result.Raw,
				"decodeError": result.DecodeError,
			}
			if buf, err := json.Marshal(respObj); err == nil {
				ctx := context.Background()
				_, _ = apiRunnerPool.Exec(ctx, `UPDATE requests SET last_response=$2, last_response_at=NOW() WHERE id=$1`, *ids.RequestId, buf)
			}
		}
	}

	c.JSON(http.StatusOK, result)
}
