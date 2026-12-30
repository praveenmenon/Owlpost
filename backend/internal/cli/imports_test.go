package cli

import (
	"go/parser"
	"go/token"
	"strconv"
	"strings"
	"testing"
)

func TestPackageDoesNotImportSidecarOrMCP(t *testing.T) {
	fset := token.NewFileSet()
	pkgs, err := parser.ParseDir(fset, ".", nil, parser.ImportsOnly)
	if err != nil {
		t.Fatal(err)
	}
	pkg := pkgs["cli"]
	if pkg == nil {
		t.Fatal("package cli not found")
	}
	for name, f := range pkg.Files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		for _, imp := range f.Imports {
			path, err := strconv.Unquote(imp.Path.Value)
			if err != nil {
				t.Fatal(err)
			}
			if forbiddenCLIImport(path) {
				t.Errorf("%s imports %s", name, path)
			}
		}
	}
}

func forbiddenCLIImport(p string) bool {
	if strings.HasSuffix(p, "/internal/mcp") || strings.Contains(p, "/internal/mcp/") {
		return true
	}
	for _, needle := range []string{"/sidecarhttp", "/httpapi", "/localworkspace"} {
		if strings.Contains(p, needle) {
			return true
		}
	}
	return p == "github.com/modelcontextprotocol/go-sdk"
}
