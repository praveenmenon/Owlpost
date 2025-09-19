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

	"database/sql"

	"encoding/base64"
	"os"
	"strconv"

	"github.com/datahopper/backend/internal/registry"
	"github.com/datahopper/backend/internal/runner"
	"github.com/datahopper/backend/internal/types"
	"github.com/datahopper/backend/internal/workspace"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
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
	api.logger.Info().Msg("Setting up API routes")

	// Sessions MUST be installed first so /login and /callback share the same store/cookie
	InstallSessions(router)

	// Make compact session profile available everywhere (so /me and others can read it)
	router.Use(api.sessionProfileMiddleware())

	router.Use(api.corsMiddleware())
	router.Use(api.loggingMiddleware())
	router.Use(api.errorHandler())

	// Sessions + Auth routes (Auth0 Universal Login)
	api.setupAuth(router)

	// Test endpoint for multipart debugging
	router.POST("/api/test/multipart", api.testMultipart)

	// Expose save-request at root per spec
	router.POST("/v1/save-request", api.saveRequest)

	// API routes
	apiGroup := router.Group("/api")
	{
		// Protobuf registration
		apiGroup.POST("/protos/register", api.registerProtos)
		apiGroup.POST("/protos/register/upload", api.registerProtosFromUpload)
		apiGroup.POST("/protos/validate", api.validateProtos)
		apiGroup.GET("/registry/messages", api.listMessages)
		apiGroup.GET("/registry/messages/:fqn/schema", api.getMessageSchema)
		apiGroup.GET("/registry/messages/:fqn/fields", api.getMessageFields)
		api.logger.Info().Msg("Registered schema endpoint")

		// Collection-specific protobuf management
		apiGroup.POST("/protos/register/collection", api.registerCollectionProtobuf)
		apiGroup.GET("/collections/:id/protobufs", api.listCollectionProtobufs)
		apiGroup.GET("/collections/:id/protobufs/check", api.checkCollectionProtobufs)
		// Collection-scoped message types (with precedence over globals)
		apiGroup.GET("/collections/:id/messages", api.listCollectionMessages)
		apiGroup.DELETE("/collections/:id/protobufs/:protoId", api.deleteCollectionProtobuf)

		// Global protobufs listing
		apiGroup.GET("/protobufs", api.listGlobalProtobufs)
		// Global protobuf delete (soft-delete). Optional query ?version=v...
		apiGroup.DELETE("/protobufs/:name", api.deleteGlobalProtobuf)

		// Collections
		apiGroup.GET("/collections", api.listCollections)
		apiGroup.POST("/collections", api.createCollection)
		apiGroup.GET("/collections/:id", api.getCollection)
		apiGroup.PUT("/collections/:id", api.updateCollection)
		apiGroup.DELETE("/collections/:id", api.deleteCollection)

		// Requests
		apiGroup.POST("/collections/:id/requests", api.createRequest)
		apiGroup.GET("/collections/:id/requests/:requestId", api.getRequest)
		apiGroup.PUT("/collections/:id/requests/:requestId", api.updateRequest)
		apiGroup.DELETE("/collections/:id/requests/:requestId", api.deleteRequest)

		// Environments
		apiGroup.GET("/environments", api.listEnvironments)
		apiGroup.POST("/environments", api.createEnvironment)
		apiGroup.PUT("/environments/:name", api.updateEnvironment)
		apiGroup.DELETE("/environments/:name", api.deleteEnvironment)

		// Request execution
		apiGroup.POST("/run", api.runRequest)

		// Transactional save-request endpoint under /api as well (compat)
		apiGroup.POST("/v1/save-request", api.saveRequest)

		// Preferences
		apiGroup.GET("/preferences", api.getPreferences)
		apiGroup.PUT("/preferences", api.updatePreferences)
	}
}

// Preferences payload
type Preferences struct {
	ConfirmDeleteRequest *bool   `json:"confirmDeleteRequest"`
	ActiveEnvironment    *string `json:"activeEnvironment,omitempty"`
	ProtoUseBuiltinWKTs  *bool   `json:"protoUseBuiltinWKTs,omitempty"`
	ProtoWKTStrict       *bool   `json:"protoWKTStrict,omitempty"`
	ProtoWKTVersion      *string `json:"protoWKTVersion,omitempty"`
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
	c.JSON(http.StatusOK, Preferences{
		ConfirmDeleteRequest: ptrBool(v.Bool),
		ActiveEnvironment:    ae,
		ProtoUseBuiltinWKTs:  ptrBool(useWKTs.Bool),
		ProtoWKTStrict:       ptrBool(strict.Bool),
		ProtoWKTVersion:      &ver.String,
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
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'confirm_delete_request',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.ConfirmDeleteRequest)
		} else {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('confirm_delete_request',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.ConfirmDeleteRequest)
		}
	}
	if p.ActiveEnvironment != nil {
		if hasUID {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,'active_environment',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, uid, *p.ActiveEnvironment)
		} else {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,text_value) VALUES('active_environment',$1)
				ON CONFLICT (key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, *p.ActiveEnvironment)
		}
	}
	if p.ProtoUseBuiltinWKTs != nil {
		if hasUID {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'proto_use_builtin_wkts',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.ProtoUseBuiltinWKTs)
		} else {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('proto_use_builtin_wkts',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.ProtoUseBuiltinWKTs)
		}
	}
	if p.ProtoWKTStrict != nil {
		if hasUID {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,'proto_wkt_strict',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, *p.ProtoWKTStrict)
		} else {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,bool_value) VALUES('proto_wkt_strict',$1)
				ON CONFLICT (key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, *p.ProtoWKTStrict)
		}
	}
	if p.ProtoWKTVersion != nil {
		if hasUID {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,'proto_wkt_version',$2)
				ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, uid, *p.ProtoWKTVersion)
		} else {
			_, _ = apiRunnerPool.Exec(ctx, `INSERT INTO preferences(key,text_value) VALUES('proto_wkt_version',$1)
				ON CONFLICT (key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`, *p.ProtoWKTVersion)
		}
	}
	c.JSON(http.StatusOK, p)
}

func ptrBool(b bool) *bool { return &b }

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

// CORS middleware (env-driven allowlist)
func (api *API) corsMiddleware() gin.HandlerFunc {
	// Build an allowlist from env + common localhost ports
	allowed := map[string]struct{}{}

	// From secret-backed env var: "https://dh-web-dev.web.app,https://dh-web-dev.firebaseapp.com,http://localhost:5173"
	for _, raw := range strings.Split(os.Getenv("CORS_ALLOWED_ORIGINS"), ",") {
		o := strings.TrimSpace(raw)
		if o != "" {
			allowed[o] = struct{}{}
		}
	}

	// Always allow local dev
	for _, o := range []string{
		"http://localhost:5173",
		"http://localhost:3000",
		"http://localhost:8080",
		"http://127.0.0.1:5173",
		"http://127.0.0.1:3000",
		"http://127.0.0.1:8080",
	} {
		allowed[o] = struct{}{}
	}

	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			if _, ok := allowed[origin]; ok {
				h := c.Writer.Header()
				h.Set("Access-Control-Allow-Origin", origin) // reflect exact origin (not "*")
				h.Add("Vary", "Origin")
				h.Set("Access-Control-Allow-Credentials", "true")
				h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
				h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")

				if c.Request.Method == http.MethodOptions {
					c.AbortWithStatus(http.StatusNoContent)
					return
				}
			}
		}
		c.Next()
	}
}

// Logging middleware
func (api *API) loggingMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		path := c.Request.URL.Path
		method := c.Request.Method

		// Process request
		c.Next()

		// Log request details
		duration := time.Since(start)
		status := c.Writer.Status()

		api.logger.Info().
			Str("method", method).
			Str("path", path).
			Int("status", status).
			Dur("duration", duration).
			Msg("HTTP request")
	}
}

// Error handler middleware
func (api *API) errorHandler() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()

		// Handle errors
		if len(c.Errors) > 0 {
			err := c.Errors.Last()
			api.logger.Error().Err(err.Err).Msg("Request error")

			c.JSON(http.StatusInternalServerError, gin.H{
				"error": "Internal server error",
			})
		}
	}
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

// Collections
func (api *API) listCollections(c *gin.Context) {
	if apiRunnerPool != nil {
		ctx := context.Background()
		// Filter by owner_id if present; fall back to owner_sub for legacy
		uid, ok := api.getUserID(c)
		var rows pgx.Rows
		var err error
		if ok {
			rows, err = apiRunnerPool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_id=$1 ORDER BY created_at ASC`, uid)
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
				rows, err = apiRunnerPool.Query(ctx, `SELECT id, name, description, created_at FROM collections WHERE owner_sub=$1 ORDER BY created_at ASC`, ownerSub)
			} else {
				rows, err = apiRunnerPool.Query(ctx, `SELECT id, name, description, created_at FROM collections ORDER BY created_at ASC`)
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
			var createdAt time.Time
			if err := rows.Scan(&id, &name, &desc, &createdAt); err != nil {
				continue
			}
			// Load requests
			reqRows, _ := apiRunnerPool.Query(ctx, `
				SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at
				FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, id)
			requests := make([]*types.Request, 0)
			for reqRows.Next() {
				var rid uuid.UUID
				var rname, verb, url string
				var hdrsJSON, bodyJSON []byte
				var protoFQ, respFQ, errRespFQ sql.NullString
				var lastRespJSON []byte
				var lastRespAt sql.NullTime
				if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt); err == nil {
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
					requests = append(requests, &types.Request{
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
					})
				}
			}
			reqRows.Close()
			collections = append(collections, &types.Collection{
				ID:          id.String(),
				Name:        name,
				Description: desc.String,
				ProtoRoots:  []string{},
				Variables:   map[string]string{},
				Requests:    requests,
				CreatedAt:   createdAt,
				UpdatedAt:   createdAt,
			})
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

	if apiRunnerPool != nil {
		ctx := context.Background()
		id := uuid.New()
		var desc sql.NullString
		if strings.TrimSpace(req.Description) != "" {
			desc = sql.NullString{String: req.Description, Valid: true}
		}
		uid, has := api.getUserID(c)
		var err error
		if has {
			_, err = apiRunnerPool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id) VALUES ($1,$2,$3,$4)`, id, req.Name, desc, uid)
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
				_, err = apiRunnerPool.Exec(ctx, `INSERT INTO collections (id, name, description, owner_sub) VALUES ($1,$2,$3,$4)`, id, req.Name, desc, ownerSub)
			} else {
				_, err = apiRunnerPool.Exec(ctx, `INSERT INTO collections (id, name, description) VALUES ($1,$2,$3)`, id, req.Name, desc)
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
	if apiRunnerPool != nil {
		ctx := context.Background()
		var uuidID uuid.UUID
		var name string
		var desc sql.NullString
		var createdAt time.Time
		row := apiRunnerPool.QueryRow(ctx, `SELECT id, name, description, created_at FROM collections WHERE id=$1`, id)
		if err := row.Scan(&uuidID, &name, &desc, &createdAt); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}
		// Load requests
		reqRows, _ := apiRunnerPool.Query(ctx, `
			SELECT id, name, verb, url, headers, body_model, proto_message_fqmn, response_message_fqmn, error_response_message_fqmn, last_response, last_response_at
			FROM requests WHERE collection_id=$1 ORDER BY created_at ASC`, uuidID)
		requests := make([]*types.Request, 0)
		for reqRows.Next() {
			var rid uuid.UUID
			var rname, verb, url string
			var hdrsJSON, bodyJSON []byte
			var protoFQ, respFQ, errRespFQ sql.NullString
			var lastRespJSON []byte
			var lastRespAt sql.NullTime
			if err := reqRows.Scan(&rid, &rname, &verb, &url, &hdrsJSON, &bodyJSON, &protoFQ, &respFQ, &errRespFQ, &lastRespJSON, &lastRespAt); err == nil {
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
				requests = append(requests, &types.Request{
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
				})
			}
		}
		reqRows.Close()
		c.JSON(http.StatusOK, &types.Collection{
			ID:          uuidID.String(),
			Name:        name,
			Description: desc.String,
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

	if apiRunnerPool != nil {
		ctx := context.Background()
		var desc sql.NullString
		if strings.TrimSpace(collection.Description) != "" {
			desc = sql.NullString{String: collection.Description, Valid: true}
		}
		ct, err := apiRunnerPool.Exec(ctx, `UPDATE collections SET name=$2, description=$3 WHERE id=$1`, id, collection.Name, desc)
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
	if apiRunnerPool != nil {
		ctx := context.Background()
		ct, err := apiRunnerPool.Exec(ctx, `DELETE FROM collections WHERE id=$1`, id)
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

// Requests
func (api *API) createRequest(c *gin.Context) {
	collectionID := c.Param("id")
	var req types.CreateRequestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if apiRunnerPool != nil {
		ctx := context.Background()
		collectionUUID, err := uuid.Parse(collectionID)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid collection ID"})
			return
		}
		// Ownership check
		uid, hasUID := api.getUserID(c)
		var okOwner bool
		if hasUID {
			_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_id=$2)`, collectionUUID, uid).Scan(&okOwner)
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
				_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_sub=$2)`, collectionUUID, ownerSub).Scan(&okOwner)
			}
		}
		if !okOwner {
			c.JSON(http.StatusNotFound, gin.H{"error": "Collection not found"})
			return
		}

		id := uuid.New()
		var url sql.NullString
		if strings.TrimSpace(req.URL) != "" {
			url = sql.NullString{String: req.URL, Valid: true}
		}
		_, err = apiRunnerPool.Exec(ctx, `INSERT INTO requests (id, collection_id, name, verb, url) VALUES ($1,$2,$3,$4,$5)`, id, collectionUUID, req.Name, req.Method, url)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to insert request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to create request"})
			return
		}
		c.JSON(http.StatusCreated, &types.Request{
			ID:     id.String(),
			Name:   req.Name,
			Method: req.Method,
			URL:    req.URL,
		})
		return
	}

	request, err := api.workspace.CreateRequest(collectionID, &req)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to create request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusCreated, request)
}

// Request CRUD
func (api *API) getRequest(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")
	if apiRunnerPool != nil {
		ctx := context.Background()
		var uuidID uuid.UUID
		var rname, verb, url string
		uid, hasUID := api.getUserID(c)
		var row pgx.Row
		if hasUID {
			row = apiRunnerPool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3`, requestID, collectionID, uid)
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
				row = apiRunnerPool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3`, requestID, collectionID, ownerSub)
			} else {
				row = apiRunnerPool.QueryRow(ctx, `SELECT r.id, r.name, r.verb, r.url FROM requests r WHERE r.id=$1 AND r.collection_id=$2`, requestID, collectionID)
			}
		}
		if err := row.Scan(&uuidID, &rname, &verb, &url); err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}
		c.JSON(http.StatusOK, &types.Request{ID: uuidID.String(), Name: rname, Method: verb, URL: url})
		return
	}

	request, err := api.workspace.GetRequest(collectionID, requestID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
		return
	}
	c.JSON(http.StatusOK, request)
}

func (api *API) updateRequest(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")
	var req types.UpdateRequestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if apiRunnerPool != nil {
		ctx := context.Background()
		// Ownership pre-check
		uid, hasUID := api.getUserID(c)
		var allowed bool
		if hasUID {
			_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3)`, requestID, collectionID, uid).Scan(&allowed)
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
				_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3)`, requestID, collectionID, ownerSub).Scan(&allowed)
			}
		}
		if !allowed {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}

		var url sql.NullString
		if strings.TrimSpace(req.URL) != "" {
			url = sql.NullString{String: req.URL, Valid: true}
		}
		ct, err := apiRunnerPool.Exec(ctx, `UPDATE requests SET name=$2, verb=$3, url=$4 WHERE id=$1 AND collection_id=$5`, requestID, req.Name, req.Method, url, collectionID)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to update request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to update request"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}
		c.JSON(http.StatusOK, &types.Request{ID: requestID, Name: req.Name, Method: req.Method, URL: req.URL})
		return
	}

	request, err := api.workspace.UpdateRequest(collectionID, &req, requestID)
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to update request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, request)
}

func (api *API) deleteRequest(c *gin.Context) {
	collectionID := c.Param("id")
	requestID := c.Param("requestId")
	if apiRunnerPool != nil {
		ctx := context.Background()
		// Ownership pre-check
		uid, hasUID := api.getUserID(c)
		var allowed bool
		if hasUID {
			_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_id=$3)`, requestID, collectionID, uid).Scan(&allowed)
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
				_ = apiRunnerPool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM requests r JOIN collections c ON r.collection_id=c.id WHERE r.id=$1 AND r.collection_id=$2 AND c.owner_sub=$3)`, requestID, collectionID, ownerSub).Scan(&allowed)
			}
		}
		if !allowed {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}

		ct, err := apiRunnerPool.Exec(ctx, `DELETE FROM requests WHERE id=$1 AND collection_id=$2`, requestID, collectionID)
		if err != nil {
			api.logger.Error().Err(err).Msg("Failed to delete request")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete request"})
			return
		}
		if ct.RowsAffected() == 0 {
			c.JSON(http.StatusNotFound, gin.H{"error": "Request not found"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"message": "Request deleted successfully"})
		return
	}

	if err := api.workspace.DeleteRequest(collectionID, requestID); err != nil {
		api.logger.Error().Err(err).Msg("Failed to delete request")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Request deleted successfully"})
}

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
