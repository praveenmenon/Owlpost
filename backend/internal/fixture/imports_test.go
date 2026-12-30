package fixture

import (
	"go/parser"
	"go/token"
	"strconv"
	"strings"
	"testing"
)

func TestPackageHasNoNetworkImports(t *testing.T) {
	fset := token.NewFileSet()
	pkgs, err := parser.ParseDir(fset, ".", nil, parser.ImportsOnly)
	if err != nil {
		t.Fatal(err)
	}
	pkg := pkgs["fixture"]
	if pkg == nil {
		t.Fatal("package fixture not found")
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
			if forbiddenImport(path) {
				t.Errorf("%s imports %s", name, path)
			}
		}
	}
}

func forbiddenImport(p string) bool {
	switch p {
	case "net", "net/http", "net/rpc", "google.golang.org/grpc":
		return true
	}
	for _, needle := range []string{
		"/runner",
		"/sidecarhttp",
		"/mcp",
		"/httpapi",
		"/localworkspace",
	} {
		if strings.Contains(p, needle) {
			return true
		}
	}
	return false
}
