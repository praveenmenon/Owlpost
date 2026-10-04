package httpapi

import (
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/registry"
)

// ProtoIssue describes a single proto compile or dependency problem.
type ProtoIssue struct {
	File         string `json:"File,omitempty"`
	Type         string `json:"Type,omitempty"`
	Message      string `json:"Message,omitempty"`
	Missing      string `json:"Missing,omitempty"`
	Location     string `json:"Location,omitempty"`
	ConflictWith string `json:"ConflictWith,omitempty"`
}

// ReferencedGlobal is a global proto file referenced by collection imports.
type ReferencedGlobal struct {
	Name       string     `json:"name"`
	ImportPath *string    `json:"importPath,omitempty"`
	Version    *string    `json:"version,omitempty"`
	UpdatedAt  *time.Time `json:"updatedAt,omitempty"`
}

// ProtoCompileResult is the outcome of compiling a collection's protos with globals.
type ProtoCompileResult struct {
	OK                bool
	HasProtos         bool
	Error             string
	Missing           []string
	Issues            []ProtoIssue
	ReferencedGlobals []ReferencedGlobal
}

type globalProtoMeta struct {
	Name, Content string
	ImportPath    *string
	Version       *string
	UpdatedAt     *time.Time
}

var (
	reProtoImport       = regexp.MustCompile(`import\s+"([^"]+\.proto)";`)
	reCompileErrA       = regexp.MustCompile(`.*?([^:\s]+\.proto):(\d+):(\d+): .*?\"([^\"]+\.proto)\" .* not found`)
	reCompileErrB       = regexp.MustCompile(`.*?([^:\s]+\.proto):(\d+):(\d+): .*open .*?([^"'\s:]+\.proto): no such file or directory`)
	reCompileErrC       = regexp.MustCompile(`.*?Import \"([^\"]+\.proto)\" was not found`)
	reCompileErrD       = regexp.MustCompile(`could not resolve import \"([^\"]+\.proto)\"`)
	reCompileErrFileNotFound = regexp.MustCompile(`.*?([^:\s]+\.proto):(\d+):(\d+): file not found: (.+\.proto)`)
	reCompileErrE       = regexp.MustCompile(`file not found:\s+.*?[\\/]?([^\\/]+\.proto)$`)
	reCompileDup1       = regexp.MustCompile(`^([^:\s]+\.proto):(\d+):(\d+): .*duplicate symbol .*?['\"]([A-Za-z0-9_\.]+)['\"].* in (.+\.proto)`)
	reCompileDup2       = regexp.MustCompile(`^([^:\s]+\.proto):(\d+):(\d+): .*already defined in ['\"]?([^'\"]+\.proto)['\"]?`)
)

func parseProtoCompileErrors(depErr string) ([]string, []ProtoIssue) {
	issues := []ProtoIssue{}
	missingSet := map[string]bool{}

	lines := strings.Split(depErr, "\n")
	for _, ln := range lines {
		if m := reCompileErrA.FindStringSubmatch(ln); len(m) > 0 {
			src, line, col, miss := m[1], m[2], m[3], m[4]
			missingSet[miss] = true
			issues = append(issues, ProtoIssue{File: src, Type: "error", Missing: miss, Location: line + ":" + col, Message: "Missing import: " + miss})
			continue
		}
		if m := reCompileErrD.FindStringSubmatch(ln); len(m) > 0 {
			miss := strings.TrimSpace(m[1])
			missingSet[miss] = true
			issues = append(issues, ProtoIssue{File: "", Type: "error", Missing: miss, Message: "Missing import: " + miss})
			continue
		}
		if m := reCompileErrB.FindStringSubmatch(ln); len(m) > 0 {
			src, line, col, miss := m[1], m[2], m[3], m[4]
			missingSet[miss] = true
			issues = append(issues, ProtoIssue{File: src, Type: "error", Missing: miss, Location: line + ":" + col, Message: "Missing import: " + miss})
			continue
		}
		if m := reCompileErrC.FindStringSubmatch(ln); len(m) > 0 {
			miss := m[1]
			missingSet[miss] = true
			issues = append(issues, ProtoIssue{File: "", Type: "error", Missing: miss, Message: "Missing import: " + miss})
			continue
		}
		if m := reCompileErrFileNotFound.FindStringSubmatch(ln); len(m) > 0 {
			src, line, col, miss := m[1], m[2], m[3], strings.TrimSpace(m[4])
			missingSet[miss] = true
			issues = append(issues, ProtoIssue{File: src, Type: "error", Missing: miss, Location: line + ":" + col, Message: "Missing import: " + miss})
			continue
		}
		if m := reCompileErrE.FindStringSubmatch(ln); len(m) > 0 {
			base := m[1]
			missingSet[base] = true
			issues = append(issues, ProtoIssue{File: "", Type: "error", Missing: base, Message: "Missing file: " + base})
			continue
		}
		if m := reCompileDup1.FindStringSubmatch(ln); len(m) > 0 {
			src, line, col, symbol, other := m[1], m[2], m[3], m[4], strings.TrimSpace(m[5])
			issues = append(issues, ProtoIssue{File: src, Type: "error", Location: line + ":" + col, ConflictWith: other, Message: "Duplicate symbol: " + symbol + " (conflicts with " + other + ")"})
			continue
		}
		if m := reCompileDup2.FindStringSubmatch(ln); len(m) > 0 {
			src, line, col, other := m[1], m[2], m[3], strings.TrimSpace(m[4])
			issues = append(issues, ProtoIssue{File: src, Type: "error", Location: line + ":" + col, ConflictWith: other, Message: "Already defined in: " + other})
			continue
		}
	}

	missing := make([]string, 0, len(missingSet))
	for k := range missingSet {
		missing = append(missing, k)
	}
	return uniqueMissingImportsByBasename(missing), issues
}

// uniqueMissingImportsByBasename collapses paths that share the same basename
// (e.g. payment3_common.proto and payment3_commonpb/payment3_common.proto).
func uniqueMissingImportsByBasename(paths []string) []string {
	if len(paths) <= 1 {
		return paths
	}
	byBase := make(map[string]string, len(paths))
	for _, p := range paths {
		base := filepath.Base(filepath.ToSlash(strings.TrimSpace(p)))
		if base == "" {
			continue
		}
		if existing, ok := byBase[base]; !ok || len(p) < len(existing) {
			byBase[base] = p
		}
	}
	out := make([]string, 0, len(byBase))
	for _, p := range byBase {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

func computeReferencedGlobals(collectionContents map[string][]byte, globals []globalProtoMeta) []ReferencedGlobal {
	collectionPaths := make(map[string]bool, len(collectionContents))
	collectionBases := make(map[string]bool, len(collectionContents))
	for name := range collectionContents {
		collectionPaths[filepath.ToSlash(name)] = true
		collectionBases[filepath.Base(name)] = true
	}

	globalByPath := make(map[string]globalProtoMeta)
	globalByBase := make(map[string]globalProtoMeta)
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

	referencedSet := make(map[string]globalProtoMeta)
	for _, b := range collectionContents {
		content := string(b)
		imports := reProtoImport.FindAllStringSubmatch(content, -1)
		for _, m := range imports {
			if len(m) < 2 {
				continue
			}
			imp := filepath.ToSlash(strings.TrimSpace(m[1]))
			base := filepath.Base(imp)
			if collectionPaths[imp] || collectionBases[base] {
				continue
			}
			if g, ok := globalByPath[imp]; ok {
				referencedSet[g.Name] = g
				continue
			}
			if g, ok := globalByBase[base]; ok {
				referencedSet[g.Name] = g
			}
		}
	}

	referenced := make([]ReferencedGlobal, 0, len(referencedSet))
	for _, g := range referencedSet {
		ref := ReferencedGlobal{Name: g.Name, Version: g.Version, UpdatedAt: g.UpdatedAt}
		if g.ImportPath != nil {
			s := filepath.ToSlash(strings.TrimSpace(*g.ImportPath))
			ref.ImportPath = &s
		}
		referenced = append(referenced, ref)
	}
	sort.Slice(referenced, func(i, j int) bool {
		return referenced[i].Name < referenced[j].Name
	})
	return referenced
}

func (api *API) loadCollectionProtoBundle(c *gin.Context, collectionID string) (fileContents, collectionContents map[string][]byte, globals []globalProtoMeta, err error) {
	fileContents, err = api.loadCollectionAndGlobalProtos(c, collectionID)
	if err != nil {
		return nil, nil, nil, err
	}

	collectionContents = make(map[string][]byte)
	if api.pool != nil {
		if rows, qerr := api.pool.Query(c.Request.Context(), `SELECT name, content FROM collection_protobufs WHERE collection_id=$1`, collectionID); qerr == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				if scanErr := rows.Scan(&name, &content); scanErr == nil {
					collectionContents[name] = []byte(content)
				}
			}
		}
	}

	user, ok := api.authUserFromContext(c)
	if ok && user.UserID != uuid.Nil && api.pool != nil {
		if rows, gerr := api.pool.Query(c.Request.Context(), `SELECT name, content, import_path, version, updated_at FROM protobufs WHERE deleted_at IS NULL AND active=TRUE AND owner_id=$1`, user.UserID); gerr == nil {
			defer rows.Close()
			for rows.Next() {
				var name, content string
				var importPath, version *string
				var updatedAt time.Time
				if scanErr := rows.Scan(&name, &content, &importPath, &version, &updatedAt); scanErr == nil {
					ts := updatedAt
					globals = append(globals, globalProtoMeta{Name: name, Content: content, ImportPath: importPath, Version: version, UpdatedAt: &ts})
				}
			}
		}
	}

	return fileContents, collectionContents, globals, nil
}

func (api *API) compileProtoFileContents(fileContents map[string][]byte) ProtoCompileResult {
	if len(fileContents) == 0 {
		return ProtoCompileResult{OK: true}
	}
	if err := registry.TryCompileFileContents(fileContents, api.logger); err != nil {
		depErr := err.Error()
		missing, issues := parseProtoCompileErrors(depErr)
		return ProtoCompileResult{
			OK:      false,
			Error:   depErr,
			Missing: missing,
			Issues:  issues,
		}
	}
	return ProtoCompileResult{OK: true}
}

func (api *API) compileCollectionProtos(c *gin.Context, collectionID string) (ProtoCompileResult, error) {
	fileContents, collectionContents, globals, err := api.loadCollectionProtoBundle(c, collectionID)
	if err != nil {
		return ProtoCompileResult{}, err
	}

	referenced := computeReferencedGlobals(collectionContents, globals)
	hasProtos := len(fileContents) > 0
	if !hasProtos {
		return ProtoCompileResult{OK: true, HasProtos: false, ReferencedGlobals: referenced}, nil
	}

	result := api.compileProtoFileContents(fileContents)
	result.HasProtos = true
	result.ReferencedGlobals = referenced
	return result, nil
}

func protoCompileResultToDependencyCheck(result ProtoCompileResult) gin.H {
	out := gin.H{"ok": result.OK}
	if !result.OK {
		out["error"] = result.Error
		if len(result.Missing) > 0 {
			out["missing"] = result.Missing
		}
		if len(result.Issues) > 0 {
			out["issues"] = result.Issues
		}
	}
	if len(result.ReferencedGlobals) > 0 {
		refs := make([]gin.H, 0, len(result.ReferencedGlobals))
		for _, g := range result.ReferencedGlobals {
			ref := gin.H{"name": g.Name}
			if g.ImportPath != nil {
				ref["importPath"] = *g.ImportPath
			}
			if g.Version != nil {
				ref["version"] = *g.Version
			}
			if g.UpdatedAt != nil {
				ref["updatedAt"] = g.UpdatedAt.Format(time.RFC3339)
			}
			refs = append(refs, ref)
		}
		out["referencedGlobals"] = refs
	}
	return out
}
