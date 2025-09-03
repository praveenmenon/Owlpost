package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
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
	// Get multipart form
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

	// Create temporary directory for validation
	tempDir, err := os.MkdirTemp("", "proto_validation_*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create temp directory"})
		return
	}
	defer os.RemoveAll(tempDir)

	// Extract files to temp directory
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

		// Use explicit relative path if provided via 'relativePaths' form value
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


	// If DB available, seed validation workspace with globals and optional collection protos
	if apiRunnerPool != nil {
		// Merge global protos (only active, non-deleted)
		rows, err := apiRunnerPool.Query(c, `SELECT name, content FROM protobufs WHERE deleted_at IS NULL AND active=TRUE ORDER BY name`)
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
		// Merge collection-scoped protos if collectionId provided
		if vals, ok := form.Value["collectionId"]; ok && len(vals) > 0 && strings.TrimSpace(vals[0]) != "" {
			collectionID := strings.TrimSpace(vals[0])
			crows, err := apiRunnerPool.Query(c, `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID)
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

	// Use existing virtual filesystem validation from registry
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
	// Collect required imports across all files to support aliasing when users upload flat files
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
		// Ensure directory exists for nested relative paths
		if err := os.MkdirAll(filepath.Dir(tempFilePath), 0755); err != nil {
			return nil, fmt.Errorf("failed to create temp dir for %s: %w", filename, err)
		}
		if err := os.WriteFile(tempFilePath, content, 0644); err != nil {
			return nil, fmt.Errorf("failed to write temp file %s: %w", filename, err)
		}
		protoFiles = append(protoFiles, filename)
		baseToName[filepath.Base(filename)] = filename
	}

	// Create alias copies for missing import paths when only flat files were uploaded.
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

	// Validate each file
	for _, filename := range protoFiles {
		result := api.validateSingleProtoFile(filename, tempDir)
		results = append(results, result)
	}

	return results, nil
}

// validateSingleProtoFile validates a single protobuf file using protoc
func (api *API) validateSingleProtoFile(filename, tempDir string) FileValidationResult {
	result := FileValidationResult{
		FileName: filename,
		FileSize: 0,
		Status:   "success",
		Issues:   make([]ValidationIssue, 0),
	}

	// Get file size
	if info, err := os.Stat(filepath.Join(tempDir, filename)); err == nil {
		result.FileSize = info.Size()
	}

	// Check if protoc is available
	if _, err := exec.LookPath("protoc"); err != nil {
		result.Status = "error"
		result.Issues = append(result.Issues, ValidationIssue{
			Type:    "error",
			Message: "protoc not found in PATH",
			Action:  "Install Protocol Buffer Compiler",
		})
		return result
	}

	// Run protoc validation
	cmd := exec.Command("protoc",
		"--proto_path="+tempDir,
		"--descriptor_set_out=/dev/null",
		filename)

	output, err := cmd.CombinedOutput()

	if err != nil {
		// Parse protoc error output
		issues := api.parseProtocErrors(string(output))
		result.Issues = append(result.Issues, issues...)

		hasErrors := false
		for _, issue := range issues {
			if issue.Type == "error" {
				hasErrors = true
				break
			}
		}

		if hasErrors {
			result.Status = "error"
		} else if len(issues) > 0 {
			result.Status = "warning"
		}
	}

	// If successful, try to extract symbols and dependencies
	if result.Status == "success" {
		content, err := os.ReadFile(filepath.Join(tempDir, filename))
		if err == nil {
			result.Symbols = api.extractSymbols(string(content))
			result.Dependencies = api.extractDependencies(string(content))
		}
	}

	return result
}

// parseProtocErrors parses protoc error output into structured issues
func (api *API) parseProtocErrors(output string) []ValidationIssue {
	var issues []ValidationIssue
	lines := strings.Split(output, "\n")

	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		// Parse protoc error format: filename:line:column: message
		parts := strings.SplitN(line, ":", 4)
		if len(parts) >= 4 {
			lineNum, _ := strconv.Atoi(parts[1])
			colNum, _ := strconv.Atoi(parts[2])
			message := strings.TrimSpace(parts[3])

			issueType := "error"
			if strings.Contains(strings.ToLower(message), "warning") {
				issueType = "warning"
			}

			// Generate helpful actions based on common error patterns
			action := api.generateActionSuggestion(message)

			issues = append(issues, ValidationIssue{
				Type:     issueType,
				Message:  message,
				Location: fmt.Sprintf("line %d:%d", lineNum, colNum),
				Line:     lineNum,
				Column:   colNum,
				Action:   action,
			})
		} else {
			// Handle other error formats
			issues = append(issues, ValidationIssue{
				Type:    "error",
				Message: line,
			})
		}
	}

	return issues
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

	// Extract messages
	messageRegex := regexp.MustCompile(`message\s+(\w+)`)
	matches := messageRegex.FindAllStringSubmatch(content, -1)
	for _, match := range matches {
		if len(match) > 1 {
			symbols = append(symbols, "message:"+match[1])
		}
	}

	// Extract services
	serviceRegex := regexp.MustCompile(`service\s+(\w+)`)
	matches = serviceRegex.FindAllStringSubmatch(content, -1)
	for _, match := range matches {
		if len(match) > 1 {
			symbols = append(symbols, "service:"+match[1])
		}
	}

	// Extract enums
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
