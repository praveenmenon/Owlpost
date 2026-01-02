package httpapi

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/datahopper/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

// generateVersionString returns a timestamp-based version like v20250902T120304
func generateVersionString() string {
	return "v" + time.Now().UTC().Format("20060102150405")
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
		api.logger.Info().Bool("hasUID", hasUID).Str("uid", uid.String()).Msg("registerProtosFromUpload: user authentication status")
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
					if _, err := apiRunnerPool.Exec(c, `UPDATE protobufs SET active=FALSE WHERE name=$1 AND ((owner_id=$2) OR (owner_id IS NULL AND $2 IS NULL))`, name, func() any {
						if hasUID {
							return uid
						}
						return nil
					}()); err != nil {
						api.logger.Error().Err(err).Str("name", name).Msg("Failed to deactivate existing protobufs")
					}
					if _, err := apiRunnerPool.Exec(c, `UPDATE protobufs SET active=TRUE, updated_at=NOW() WHERE id=$1`, existing.ID); err != nil {
						api.logger.Error().Err(err).Int("id", existing.ID).Msg("Failed to activate protobuf")
					}
				} else {
					if _, err := apiRunnerPool.Exec(c, `UPDATE protobufs SET updated_at=NOW() WHERE id=$1`, existing.ID); err != nil {
						api.logger.Error().Err(err).Int("id", existing.ID).Msg("Failed to update protobuf timestamp")
					}
				}
				continue
			}
			version := generateVersionString()
			if hasUID {
				if _, err := apiRunnerPool.Exec(c, `
					INSERT INTO protobufs (name, content, version, active, content_sha256, import_path, owner_id)
					VALUES ($1, $2, $3, TRUE, $4, $5, $6)
					ON CONFLICT (name, content_sha256) DO UPDATE
					SET content=EXCLUDED.content,
						content_sha256=EXCLUDED.content_sha256,
						version=EXCLUDED.version,
						import_path=EXCLUDED.import_path,
						owner_id=EXCLUDED.owner_id,
						active=TRUE,
						deleted_at=NULL,
						updated_at=NOW()`, name, string(canon), version, hash, importPath, uid); err != nil {
					api.logger.Error().Err(err).Str("name", name).Msg("Failed to insert/update protobuf with UID")
					continue
				}
			} else {
				if _, err := apiRunnerPool.Exec(c, `
					INSERT INTO protobufs (name, content, version, active, content_sha256, import_path)
					VALUES ($1, $2, $3, TRUE, $4, $5)
					ON CONFLICT (name, content_sha256) DO UPDATE
					SET content=EXCLUDED.content,
						content_sha256=EXCLUDED.content_sha256,
						version=EXCLUDED.version,
						import_path=EXCLUDED.import_path,
						active=TRUE,
						deleted_at=NULL,
						updated_at=NOW()`, name, string(canon), version, hash, importPath); err != nil {
					api.logger.Error().Err(err).Str("name", name).Msg("Failed to insert/update protobuf without UID")
					continue
				}
			}
			if _, err := apiRunnerPool.Exec(c, `UPDATE protobufs SET active=FALSE WHERE name=$1 AND content_sha256<>$2 AND ((owner_id=$3) OR (owner_id IS NULL AND $3 IS NULL))`, name, hash, func() any {
				if hasUID {
					return uid
				}
				return nil
			}()); err != nil {
				api.logger.Error().Err(err).Str("name", name).Msg("Failed to deactivate other versions")
			}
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
	api.logger.Info().Bool("hasUID", hasUID).Str("uid", uid.String()).Msg("listGlobalProtobufs: user authentication status")
	var rows pgx.Rows
	var err error
	if hasUID {
		if !lastUpdated.IsZero() || lastName != "" {
			api.logger.Info().Str("uid", uid.String()).Time("lastUpdated", lastUpdated).Str("lastName", lastName).Int("limit", limit+1).Msg("listGlobalProtobufs: executing paginated query with UID")
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1 AND (updated_at, name) < ($2, $3)
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $4`, uid, lastUpdated, lastName, limit+1)
		} else {
			api.logger.Info().Str("uid", uid.String()).Int("limit", limit+1).Msg("listGlobalProtobufs: executing simple query with UID")
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $2`, uid, limit+1)
		}
	} else {
		// No user_id; return only legacy global rows with NULL owner_id
		if !lastUpdated.IsZero() || lastName != "" {
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND active=TRUE AND owner_id IS NULL AND (updated_at, name) < ($1, $2)
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $3`, lastUpdated, lastName, limit+1)
		} else {
			rows, err = apiRunnerPool.Query(c,
				`SELECT id, name, content, version, import_path, created_at, updated_at
				 FROM protobufs
				 WHERE deleted_at IS NULL AND active=TRUE AND owner_id IS NULL
				 ORDER BY updated_at DESC, name ASC
				 LIMIT $1`, limit+1)
		}
	}
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to query global protobufs")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch global protobufs"})
		return
	}
	api.logger.Info().Msg("listGlobalProtobufs: database query executed successfully")

	// Debug: Check if there are any protobufs in the database at all
	var totalCount int
	err2 := apiRunnerPool.QueryRow(c, `SELECT COUNT(*) FROM protobufs WHERE deleted_at IS NULL`).Scan(&totalCount)
	if err2 != nil {
		api.logger.Error().Err(err2).Msg("Failed to count total protobufs")
	} else {
		api.logger.Info().Int("totalProtobufs", totalCount).Msg("listGlobalProtobufs: total protobufs in database")
	}

	defer rows.Close()

	// Initialize as empty slice to avoid JSON null (nil slice serializes as null)
	globalProtos := []types.ProtobufDescriptor{}
	count := 0
	var nextCursor *string
	api.logger.Info().Msg("listGlobalProtobufs: starting to process database rows")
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
	api.logger.Info().Int("count", len(globalProtos)).Msg("listGlobalProtobufs: returning protos")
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
