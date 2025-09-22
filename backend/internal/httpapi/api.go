package httpapi

import (
	"context"
	"encoding/json"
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
