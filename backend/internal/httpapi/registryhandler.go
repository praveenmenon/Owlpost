package httpapi

import (
	"fmt"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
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

// getMessageFields returns the fields of a message type
func (api *API) getMessageFields(c *gin.Context) {
	fqn := c.Param("fqn")
	if fqn == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Message FQN is required"})
		return
	}

	// If collectionId is provided as query param, load collection protos first
	collectionID := c.Query("collectionId")
	if collectionID != "" && apiRunnerPool != nil {
		// Load collection protos into registry before looking up fields
		collectionProtos := []struct{ Name, Content string }{}
		if rows, err := apiRunnerPool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					collectionProtos = append(collectionProtos, struct{ Name, Content string }{name, content})
				}
			}
		}

		// Load global protos for completeness
		globalProtos := []struct{ Name, Content string }{}
		if rows, err := apiRunnerPool.Query(c, `SELECT name, content FROM protobufs WHERE deleted_at IS NULL`); err == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					globalProtos = append(globalProtos, struct{ Name, Content string }{name, content})
				}
			}
		}

		if len(collectionProtos) > 0 || len(globalProtos) > 0 {
			fileContents := make(map[string][]byte)
			// Add globals first
			for _, g := range globalProtos {
				fileContents[filepath.ToSlash(g.Name)] = []byte(g.Content)
			}
			// Add collection files (they take precedence)
			for _, p := range collectionProtos {
				fileContents[filepath.ToSlash(p.Name)] = []byte(p.Content)
			}
			// Register into registry
			if err := api.registry.RegisterFromVirtualFS(fileContents); err != nil {
				api.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to load collection protos for fields lookup")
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

// getMessageSchema returns comprehensive schema metadata for a message
func (api *API) getMessageSchema(c *gin.Context) {
	fqn := c.Param("fqn")
	if fqn == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "message FQN is required"})
		return
	}

	// Registry is intentionally not auto-loaded here.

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
			// #region agent log - Log Timestamp fields specifically
			if strings.Contains(path, "deletedAt") || strings.Contains(path, "createdAt") || strings.Contains(path, "updatedAt") {
				api.logger.Info().
					Str("path", path).
					Str("name", name).
					Str("type", typ).
					Str("messageType", msgType).
					Bool("isMsg", isMsg).
					Interface("rawMessageType", raw["messageType"]).
					Msg("Timestamp field messageType check")
			}
			// #endregion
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
