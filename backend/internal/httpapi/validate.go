package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/bufbuild/protocompile"
	"github.com/bufbuild/protocompile/reporter"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// ValidationIssue represents a single validation issue
type ValidationIssue struct {
	Type     string `json:"type"` // "error", "warning", "info"
	Message  string `json:"message"`
	Location string `json:"location,omitempty"`
	Line     int    `json:"line,omitempty"`
	Column   int    `json:"column,omitempty"`
	Action   string `json:"action,omitempty"`
}

// FileValidationResult represents validation results for a single file
type FileValidationResult struct {
	FileName     string            `json:"fileName"`
	FileSize     int64             `json:"fileSize"`
	Status       string            `json:"status"` // "success", "warning", "error"
	Issues       []ValidationIssue `json:"issues"`
	Dependencies []string          `json:"dependencies,omitempty"`
	Symbols      []string          `json:"symbols,omitempty"`
}

// ValidationResponse represents the complete validation response
type ValidationResponse struct {
	IsValid         bool                   `json:"isValid"`
	FileValidations []FileValidationResult `json:"fileValidations"`
	GlobalIssues    []ValidationIssue      `json:"globalIssues,omitempty"`
}

// validateProtos handles protobuf file validation
func (api *API) validateProtos(c *gin.Context) {
	form, err := c.MultipartForm()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Failed to get multipart form: " + err.Error()})
		return
	}

	files := form.File["files"]
	if len(files) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No files provided"})
		return
	}

	response := ValidationResponse{
		IsValid:         true,
		FileValidations: make([]FileValidationResult, 0, len(files)),
	}

	tempDir, err := os.MkdirTemp("", "proto_validation_*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create temp directory"})
		return
	}
	defer os.RemoveAll(tempDir)

	fileContents := make(map[string][]byte)
	for idx, fileHeader := range files {
		file, err := fileHeader.Open()
		if err != nil {
			continue
		}
		defer file.Close()

		content, err := io.ReadAll(file)
		if err != nil {
			continue
		}

		name := fileHeader.Filename
		if vals, ok := form.Value["relativePaths"]; ok && len(vals) > 0 {
			var rels []string
			_ = json.Unmarshal([]byte(vals[0]), &rels)
			if idx < len(rels) && strings.TrimSpace(rels[idx]) != "" {
				name = rels[idx]
			}
		}

		fileContents[name] = content
	}

	user, ok := api.requireAuthUser(c)
	if !ok {
		return
	}

	// Seed validation workspace with owner-scoped globals and optional collection protos from DB
	if api.pool != nil {
		if user.UserID != uuid.Nil {
			rows, err := api.pool.Query(c, `SELECT name, content FROM protobufs WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1 ORDER BY name`, user.UserID)
			if err == nil {
				for rows.Next() {
					var name string
					var content []byte
					if err := rows.Scan(&name, &content); err == nil {
						if _, exists := fileContents[name]; !exists {
							fileContents[name] = content
						}
					}
				}
				rows.Close()
			}
		}
		if vals, ok := form.Value["collectionId"]; ok && len(vals) > 0 && strings.TrimSpace(vals[0]) != "" {
			collectionID := strings.TrimSpace(vals[0])
			if _, ok := api.requireCollectionOwned(c, collectionID); !ok {
				return
			}
			crows, err := api.pool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID)
			if err == nil {
				for crows.Next() {
					var name string
					var content []byte
					if err := crows.Scan(&name, &content); err == nil {
						if _, exists := fileContents[name]; !exists {
							fileContents[name] = content
						}
					}
				}
				crows.Close()
			}
		}
	}

	validationResults, err := api.validateProtoContents(fileContents, tempDir)
	if err != nil {
		api.logger.Error().Err(err).Msg("Validation failed")
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	response.FileValidations = validationResults
	response.IsValid = true
	for _, result := range validationResults {
		if result.Status == "error" {
			response.IsValid = false
			break
		}
	}

	c.JSON(http.StatusOK, response)
}

// validateProtoContents validates protobuf file contents
func (api *API) validateProtoContents(fileContents map[string][]byte, tempDir string) ([]FileValidationResult, error) {
	var results []FileValidationResult

	// Write files to temp directory
	var protoFiles []string
	requiredImports := make(map[string]struct{})
	for n, b := range fileContents {
		if !strings.HasSuffix(n, ".proto") {
			continue
		}
		for _, d := range api.extractDependencies(string(b)) {
			if strings.TrimSpace(d) != "" {
				requiredImports[d] = struct{}{}
			}
		}
	}

	baseToName := make(map[string]string)
	for filename, content := range fileContents {
		if !strings.HasSuffix(filename, ".proto") {
			continue
		}

		tempFilePath := filepath.Join(tempDir, filename)
		if err := os.MkdirAll(filepath.Dir(tempFilePath), 0755); err != nil {
			return nil, fmt.Errorf("failed to create temp dir for %s: %w", filename, err)
		}
		if err := os.WriteFile(tempFilePath, content, 0644); err != nil {
			return nil, fmt.Errorf("failed to write temp file %s: %w", filename, err)
		}
		protoFiles = append(protoFiles, filename)
		baseToName[filepath.Base(filename)] = filename
	}

	// Create alias copies for missing import paths when only flat files were uploaded
	for imp := range requiredImports {
		if _, present := fileContents[imp]; present {
			continue
		}
		alias := filepath.Join(tempDir, imp)
		if _, err := os.Stat(alias); err == nil {
			continue
		}
		base := filepath.Base(imp)
		if orig, ok := baseToName[base]; ok {
			data := fileContents[orig]
			if err := os.MkdirAll(filepath.Dir(alias), 0755); err != nil {
				return nil, fmt.Errorf("failed to create alias dir for %s: %w", imp, err)
			}
			if err := os.WriteFile(alias, data, 0644); err != nil {
				return nil, fmt.Errorf("failed to write alias file %s: %w", imp, err)
			}
		}
	}

	for _, filename := range protoFiles {
		result := api.validateSingleProtoFile(filename, tempDir)
		results = append(results, result)
	}

	return results, nil
}

// validateSingleProtoFile validates a single protobuf file using protocompile.
// It uses a collecting reporter so that compilation continues past the first
// error, surfacing every issue in the file rather than just the first one.
func (api *API) validateSingleProtoFile(filename, tempDir string) FileValidationResult {
	result := FileValidationResult{
		FileName: filename,
		FileSize: 0,
		Status:   "success",
		Issues:   make([]ValidationIssue, 0),
	}

	if info, err := os.Stat(filepath.Join(tempDir, filename)); err == nil {
		result.FileSize = info.Size()
	}

	var collected []reporter.ErrorWithPos
	compiler := protocompile.Compiler{
		Resolver: protocompile.WithStandardImports(
			&protocompile.SourceResolver{
				ImportPaths: []string{tempDir},
			},
		),
		Reporter: reporter.NewReporter(
			func(ewp reporter.ErrorWithPos) error {
				collected = append(collected, ewp)
				return nil
			},
			nil,
		),
	}

	_, err := compiler.Compile(context.Background(), filename)
	if err != nil {
		for _, ewp := range collected {
			pos := ewp.GetPosition()
			message := ewp.Error()
			if underlying := ewp.Unwrap(); underlying != nil {
				message = underlying.Error()
			}
			action := api.generateActionSuggestion(message)
			result.Issues = append(result.Issues, ValidationIssue{
				Type:     "error",
				Message:  message,
				Location: fmt.Sprintf("line %d:%d", pos.Line, pos.Col),
				Line:     pos.Line,
				Column:   pos.Col,
				Action:   action,
			})
		}

		if len(result.Issues) == 0 {
			result.Issues = append(result.Issues, api.extractProtocompileErrors(err)...)
		}

		hasErrors := false
		for _, issue := range result.Issues {
			if issue.Type == "error" {
				hasErrors = true
				break
			}
		}

		if hasErrors {
			result.Status = "error"
		} else if len(result.Issues) > 0 {
			result.Status = "warning"
		}
	}

	if result.Status == "success" {
		content, err := os.ReadFile(filepath.Join(tempDir, filename))
		if err == nil {
			result.Symbols = api.extractSymbols(string(content))
			result.Dependencies = api.extractDependencies(string(content))
		}
	}

	return result
}

// extractProtocompileErrors extracts structured validation issues from
// protocompile errors. It flattens joined/multi-errors so that every
// ErrorWithPos in the tree is surfaced with position info.
func (api *API) extractProtocompileErrors(err error) []ValidationIssue {
	var issues []ValidationIssue

	for _, e := range flattenErrors(err) {
		var ewp reporter.ErrorWithPos
		if errors.As(e, &ewp) {
			pos := ewp.GetPosition()
			message := ewp.Error()
			if underlying := ewp.Unwrap(); underlying != nil {
				message = underlying.Error()
			}
			action := api.generateActionSuggestion(message)
			issues = append(issues, ValidationIssue{
				Type:     "error",
				Message:  message,
				Location: fmt.Sprintf("line %d:%d", pos.Line, pos.Col),
				Line:     pos.Line,
				Column:   pos.Col,
				Action:   action,
			})
		} else {
			for _, line := range strings.Split(e.Error(), "\n") {
				line = strings.TrimSpace(line)
				if line == "" {
					continue
				}
				action := api.generateActionSuggestion(line)
				issues = append(issues, ValidationIssue{
					Type:    "error",
					Message: line,
					Action:  action,
				})
			}
		}
	}

	if len(issues) == 0 {
		issues = append(issues, ValidationIssue{
			Type:    "error",
			Message: err.Error(),
			Action:  "Fix validation issue",
		})
	}

	return issues
}

// flattenErrors recursively unwraps joined/multi-errors (errors.Join, etc.)
// into individual leaf errors.
func flattenErrors(err error) []error {
	if err == nil {
		return nil
	}
	if multi, ok := err.(interface{ Unwrap() []error }); ok {
		var result []error
		for _, e := range multi.Unwrap() {
			result = append(result, flattenErrors(e)...)
		}
		return result
	}
	return []error{err}
}

// generateActionSuggestion generates action suggestions based on error messages
func (api *API) generateActionSuggestion(message string) string {
	message = strings.ToLower(message)

	if strings.Contains(message, "not found") || strings.Contains(message, "no such file") {
		return "Add missing import file"
	}
	if strings.Contains(message, "syntax error") {
		return "Fix syntax error"
	}
	if strings.Contains(message, "duplicate") {
		return "Remove duplicate definition"
	}
	if strings.Contains(message, "undefined") {
		return "Define missing type"
	}
	if strings.Contains(message, "reserved") {
		return "Use different field name"
	}

	return "Fix validation issue"
}

// extractSymbols extracts message and service symbols from proto content
func (api *API) extractSymbols(content string) []string {
	var symbols []string

	messageRegex := regexp.MustCompile(`message\s+(\w+)`)
	matches := messageRegex.FindAllStringSubmatch(content, -1)
	for _, match := range matches {
		if len(match) > 1 {
			symbols = append(symbols, "message:"+match[1])
		}
	}

	serviceRegex := regexp.MustCompile(`service\s+(\w+)`)
	matches = serviceRegex.FindAllStringSubmatch(content, -1)
	for _, match := range matches {
		if len(match) > 1 {
			symbols = append(symbols, "service:"+match[1])
		}
	}

	enumRegex := regexp.MustCompile(`enum\s+(\w+)`)
	matches = enumRegex.FindAllStringSubmatch(content, -1)
	for _, match := range matches {
		if len(match) > 1 {
			symbols = append(symbols, "enum:"+match[1])
		}
	}

	return symbols
}

// extractDependencies extracts import dependencies from proto content
func (api *API) extractDependencies(content string) []string {
	var dependencies []string

	importRegex := regexp.MustCompile(`import\s+"([^"]+)"`)
	matches := importRegex.FindAllStringSubmatch(content, -1)
	for _, match := range matches {
		if len(match) > 1 {
			dependencies = append(dependencies, match[1])
		}
	}

	return dependencies
}
