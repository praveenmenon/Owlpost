package httpapi

import (
	"fmt"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/datahopper/backend/internal/types"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// listMessages returns available message types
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

// getMessageFields returns the fields of a message type.
// Optional query param collectionId: when set, loads that collection's protos (and user's global protos) into the registry first so collection-scoped message types resolve.
func (api *API) getMessageFields(c *gin.Context) {
	fqn := c.Param("fqn")
	if fqn == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Message FQN is required"})
		return
	}

	collectionID := strings.TrimSpace(c.Query("collectionId"))
	if collectionID != "" && api.pool != nil {
		fileContents := make(map[string][]byte)
		if rows, err := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					fileContents[filepath.ToSlash(name)] = []byte(content)
				}
			}
		}
		uid, hasUID := api.getUserID(c)
		if hasUID {
			if rows, err := api.pool.Query(c, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); err == nil {
				defer rows.Close()
				for rows.Next() {
					var name, content string
					var importPath *string
					if scanErr := rows.Scan(&name, &content, &importPath); scanErr == nil {
						key := filepath.ToSlash(name)
						if importPath != nil && strings.TrimSpace(*importPath) != "" {
							key = filepath.ToSlash(strings.TrimSpace(*importPath))
						}
						if _, exists := fileContents[key]; !exists {
							fileContents[key] = []byte(content)
						}
					}
				}
			}
		}
		if len(fileContents) > 0 {
			if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
				api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to load protos for getMessageFields")
			}
		}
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

// getMessageSchema returns comprehensive schema metadata for a message.
// Optional query param collectionId: when set, loads that collection's protos (and user's global protos) into the registry first so collection-scoped message types resolve.
func (api *API) getMessageSchema(c *gin.Context) {
	fqn := c.Param("fqn")
	if fqn == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "message FQN is required"})
		return
	}

	collectionID := strings.TrimSpace(c.Query("collectionId"))
	if collectionID != "" && api.pool != nil {
		fileContents := make(map[string][]byte)
		if rows, err := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					fileContents[filepath.ToSlash(name)] = []byte(content)
				}
			}
		}
		uid, hasUID := api.getUserID(c)
		if hasUID {
			if rows, err := api.pool.Query(c, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); err == nil {
				defer rows.Close()
				for rows.Next() {
					var name, content string
					var importPath *string
					if scanErr := rows.Scan(&name, &content, &importPath); scanErr == nil {
						key := filepath.ToSlash(name)
						if importPath != nil && strings.TrimSpace(*importPath) != "" {
							key = filepath.ToSlash(strings.TrimSpace(*importPath))
						}
						if _, exists := fileContents[key]; !exists {
							fileContents[key] = []byte(content)
						}
					}
				}
			}
		}
		if len(fileContents) > 0 {
			if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
				api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to load protos for getMessageSchema")
			}
		}
	}

	schema, err := api.registry.GetSchemaService().GetMessageSchema(fqn)
	if err != nil {
		api.logger.Error().Err(err).Str("fqn", fqn).Msg("Failed to get message schema")
		c.JSON(http.StatusNotFound, gin.H{"error": fmt.Sprintf("message schema not found: %s", fqn)})
		return
	}

	c.JSON(http.StatusOK, schema)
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
			// Preserve protobuf field number so clients can sort in proto order
			"number": func() any {
				switch n := raw["number"].(type) {
				case int:
					return n
				case int32:
					return int(n)
				case int64:
					return int(n)
				case float64:
					return int(n)
				case float32:
					return int(n)
				default:
					return nil
				}
			}(),
			"type":     typ,
			"repeated": repeated,
			"optional": optional,
			"message":  isMsg,
		}
		if msgType != "" {
			entry["messageType"] = msgType
		} else if isMsg {
			// Log when message field doesn't have messageType set (potential bug)
			api.logger.Warn().
				Str("path", path).
				Str("name", name).
				Str("type", typ).
				Interface("rawMessageType", raw["messageType"]).
				Msg("Message field missing messageType")
		}
		if enumFlag, ok := raw["enum"].(bool); ok && enumFlag {
			entry["enum"] = true
			if enumName, ok := raw["enumName"].(string); ok && enumName != "" {
				entry["enumName"] = enumName
			}
			// Check for enumValues in raw map
			if enumValuesRaw, exists := raw["enumValues"]; exists {
				// Handle []map[string]interface{} (new format from backend)
				if enumValuesMap, ok := enumValuesRaw.([]map[string]interface{}); ok && len(enumValuesMap) > 0 {
					// Convert to []interface{} for JSON serialization
					enumValues := make([]interface{}, len(enumValuesMap))
					enumNames := make([]string, 0, len(enumValuesMap))
					for i, v := range enumValuesMap {
						enumValues[i] = v
						if name, ok := v["name"].(string); ok {
							enumNames = append(enumNames, name)
						}
					}
					entry["enumValues"] = enumValues
					entry["enumValuesNames"] = enumNames
				} else if enumValues, ok := enumValuesRaw.([]interface{}); ok && len(enumValues) > 0 {
					// Try to handle as []interface{} (from JSON unmarshaling or conversion)
					if _, ok := enumValues[0].(map[string]interface{}); ok {
						// New format: array of objects
						entry["enumValues"] = enumValues
						// Also include enumValuesNames for backward compatibility
						enumNames := make([]string, 0, len(enumValues))
						for _, v := range enumValues {
							if valMap, ok := v.(map[string]interface{}); ok {
								if name, ok := valMap["name"].(string); ok {
									enumNames = append(enumNames, name)
								}
							}
						}
						entry["enumValuesNames"] = enumNames
					} else {
						// Old format: array of strings (for backward compatibility)
						vals := make([]string, 0, len(enumValues))
						for _, v := range enumValues {
							if s, ok := v.(string); ok {
								vals = append(vals, s)
							}
						}
						entry["enumValues"] = vals
					}
				} else if ev, ok := enumValuesRaw.([]string); ok {
					// Direct []string (old format)
					entry["enumValues"] = ev
				} else {
					// Pass through as-is if we can't identify the type
					entry["enumValues"] = enumValuesRaw
				}
			}
		}
		// Add oneof information
		if oneofFlag, ok := raw["oneof"].(bool); ok && oneofFlag {
			entry["oneof"] = true
			if oneofName, ok := raw["oneofName"].(string); ok {
				entry["oneofName"] = oneofName
			}
		}

		// Add deprecated information
		if deprecated, ok := raw["deprecated"].(bool); ok {
			entry["deprecated"] = deprecated
		}

		out = append(out, entry)

		// Do not recurse here: GetComprehensiveMessageFields already returned nested entries with full paths
	}

	return out, nil
}

// listCollectionRPCMethods returns RPC methods discovered from proto files in a collection
func (api *API) listCollectionRPCMethods(c *gin.Context) {
	collectionID := strings.TrimSpace(c.Param("id"))
	if collectionID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "collection id is required"})
		return
	}

	collectionUUID, err := uuid.Parse(collectionID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid collection id"})
		return
	}

	if api.pool == nil {
		c.JSON(http.StatusOK, []*types.RPCMethod{})
		return
	}

	// Enforce collection ownership before returning RPC surface (cross-tenant disclosure)
	ctx := c.Request.Context()
	uid, hasUID := api.getUserID(c)
	var okOwner bool
	if hasUID {
		_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_id=$2)`, collectionUUID, uid).Scan(&okOwner)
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
			_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE id=$1 AND owner_sub=$2)`, collectionUUID, ownerSub).Scan(&okOwner)
		}
	}
	if !okOwner {
		c.JSON(http.StatusNotFound, gin.H{"error": "collection not found"})
		return
	}

	// Load collection protos
	fileContents := make(map[string][]byte)
	if rows, err := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); err == nil {
		defer rows.Close()
		for rows.Next() {
			var name, content string
			if scanErr := rows.Scan(&name, &content); scanErr == nil {
				fileContents[filepath.ToSlash(name)] = []byte(content)
			}
		}
	}

	// Load global protos for import resolution
	uid, hasUID = api.getUserID(c)
	if hasUID {
		if rows, err := api.pool.Query(c, `SELECT name, content, import_path FROM protobufs WHERE deleted_at IS NULL AND owner_id=$1`, uid); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				var importPath *string
				if scanErr := rows.Scan(&name, &content, &importPath); scanErr == nil {
					key := filepath.ToSlash(name)
					if importPath != nil && strings.TrimSpace(*importPath) != "" {
						key = filepath.ToSlash(strings.TrimSpace(*importPath))
					}
					if _, exists := fileContents[key]; !exists {
						fileContents[key] = []byte(content)
					}
				}
			}
		}
	}

	if len(fileContents) == 0 {
		c.JSON(http.StatusOK, []*types.RPCMethod{})
		return
	}

	// Register files into the registry so descriptors are available
	if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
		api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to load protos for RPC method discovery")
		// Return empty list rather than error -- partial protos may not compile
		c.JSON(http.StatusOK, []*types.RPCMethod{})
		return
	}

	// Extract RPC methods from loaded descriptors
	methods, err := api.registry.ListRPCMethods()
	if err != nil {
		api.logger.Error().Err(err).Msg("Failed to list RPC methods")
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to discover RPC methods"})
		return
	}

	if methods == nil {
		methods = []*types.RPCMethod{}
	}

	c.JSON(http.StatusOK, methods)
}
