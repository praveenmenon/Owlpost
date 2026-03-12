package registry

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/bufbuild/protocompile"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"
)

// RegisterFromVirtualFS registers proto files using protocompile (pure Go, no protoc needed).
func (s *Service) RegisterFromVirtualFS(fileContents map[string][]byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.registerFromVirtualFSLocked(fileContents)
}

// compileVirtualFS compiles proto files from in-memory contents without mutating
// any service state. Returns all compiled file descriptors (including WKTs).
// If compileTargets is non-nil, only those files are compiled as top-level
// targets; the remaining files in fileContents are available for import
// resolution only. When compileTargets is nil, all .proto files are compiled.
// Safe to call without holding s.mu.
func (s *Service) compileVirtualFS(fileContents map[string][]byte, compileTargets map[string]bool) ([]protoreflect.FileDescriptor, error) {
	if len(fileContents) == 0 {
		return nil, fmt.Errorf("no .proto files found")
	}

	for filename := range fileContents {
		if strings.HasPrefix(filepath.ToSlash(filename), "google/protobuf/") {
			return nil, fmt.Errorf("overrides of built-in WKTs are not allowed: %s", filename)
		}
	}

	sourceMap := make(map[string]string, len(fileContents))
	var protoFiles []string
	basenameToPath := make(map[string]string)
	for filename, content := range fileContents {
		if !strings.HasSuffix(filename, ".proto") {
			continue
		}
		sourceMap[filename] = string(content)
		if compileTargets == nil || compileTargets[filename] {
			protoFiles = append(protoFiles, filename)
		}
		bn := filepath.Base(filename)
		if _, exists := basenameToPath[bn]; !exists {
			basenameToPath[bn] = filename
		}
	}

	if len(protoFiles) == 0 {
		return nil, fmt.Errorf("no .proto files found")
	}

	s.logger.Info().Int("fileCount", len(protoFiles)).Strs("files", protoFiles).Msg("Compiling proto files with protocompile")

	for filename, src := range sourceMap {
		sourceMap[filename] = rewriteImportPaths(src, basenameToPath)
	}

	baseResolver := &protocompile.SourceResolver{
		Accessor: basenameAwareAccessor(sourceMap, basenameToPath),
	}

	compiler := protocompile.Compiler{
		Resolver:       protocompile.WithStandardImports(baseResolver),
		SourceInfoMode: protocompile.SourceInfoStandard,
	}

	sort.Strings(protoFiles)
	compiled, err := compiler.Compile(context.Background(), protoFiles...)
	if err != nil {
		s.logger.Error().Err(err).Strs("files", protoFiles).Msg("Failed to compile proto files with protocompile")
		return nil, fmt.Errorf("failed to parse proto files: %w", err)
	}

	s.logger.Info().Int("compiledCount", len(compiled)).Msg("Successfully compiled proto files")

	var allFDs []protoreflect.FileDescriptor
	for _, f := range compiled {
		allFDs = append(allFDs, f)
	}

	return allFDs, nil
}

// registerFromVirtualFSLocked compiles and stores proto file descriptors.
// Caller must hold s.mu.Lock().
func (s *Service) registerFromVirtualFSLocked(fileContents map[string][]byte) error {
	return s.registerFromVirtualFSLockedWithTargets(fileContents, nil)
}

// registerFromVirtualFSLockedWithTargets compiles and stores proto file descriptors.
// If compileTargets is non-nil, only those files are compiled; the rest are
// available for import resolution only. Caller must hold s.mu.Lock().
func (s *Service) registerFromVirtualFSLockedWithTargets(fileContents map[string][]byte, compileTargets map[string]bool) error {
	allFDs, err := s.compileVirtualFS(fileContents, compileTargets)
	if err != nil {
		return err
	}
	return s.storeCompiledDescriptors(allFDs)
}

// rewriteImportPaths rewrites import statements to use canonical paths that match
// the keys in our source map, preventing duplicate-symbol errors when flat files
// are imported via nested paths (e.g. "pkg/foo.proto" -> "foo.proto").
func rewriteImportPaths(content string, basenameToPath map[string]string) string {
	re := regexp.MustCompile(`import\s+(?:public\s+|weak\s+)?"([^"]+\.proto)";`)
	return re.ReplaceAllStringFunc(content, func(match string) string {
		sub := re.FindStringSubmatch(match)
		if len(sub) < 2 {
			return match
		}
		importPath := sub[1]
		if strings.HasPrefix(importPath, "google/") {
			return match
		}
		bn := filepath.Base(importPath)
		if actual, ok := basenameToPath[bn]; ok && actual != importPath {
			return strings.Replace(match, importPath, actual, 1)
		}
		return match
	})
}

// basenameAwareAccessor returns a file accessor that first tries exact path match,
// then falls back to basename resolution for flat file uploads.
func basenameAwareAccessor(sourceMap map[string]string, basenameToPath map[string]string) func(string) (io.ReadCloser, error) {
	return func(path string) (io.ReadCloser, error) {
		if src, ok := sourceMap[path]; ok {
			return io.NopCloser(strings.NewReader(src)), nil
		}
		bn := filepath.Base(path)
		if fullPath, ok := basenameToPath[bn]; ok {
			if src, ok := sourceMap[fullPath]; ok {
				return io.NopCloser(strings.NewReader(src)), nil
			}
		}
		return nil, fmt.Errorf("file not found: %s", path)
	}
}

// storeCompiledDescriptors stores protocompile results ([]protoreflect.FileDescriptor).
func (s *Service) storeCompiledDescriptors(allFDs []protoreflect.FileDescriptor) error {
	// Filter to user files (exclude google/* WKTs)
	var userFDs []protoreflect.FileDescriptor
	for _, fd := range allFDs {
		path := fd.Path()
		if !strings.HasPrefix(path, "google/") {
			userFDs = append(userFDs, fd)
			s.logger.Debug().Str("filename", path).Msg("Stored user proto file descriptor")
		}
	}

	if len(userFDs) == 0 {
		return fmt.Errorf("no user proto files found (only Google well-known types)")
	}

	// Store descriptors for direct lookups
	s.descFiles = userFDs

	for _, fd := range userFDs {
		pkg := string(fd.Package())
		msgs := fd.Messages()
		s.logger.Info().
			Str("filename", fd.Path()).
			Str("package", pkg).
			Int("messageCount", msgs.Len()).
			Msg("Stored file descriptor")

		for i := 0; i < msgs.Len(); i++ {
			m := msgs.Get(i)
			fqn := fmt.Sprintf("%s.%s", pkg, m.Name())
			s.logger.Info().
				Str("filename", fd.Path()).
				Str("package", pkg).
				Str("messageName", string(m.Name())).
				Str("messageFqn", fqn).
				Msg("Stored message descriptor")
		}
	}

	// Build FileDescriptorSet for protoregistry and DB persistence.
	// Include WKT dependencies so protoregistry can resolve cross-references.
	addedDeps := make(map[string]bool)
	wktFiles := make([]*descriptorpb.FileDescriptorProto, 0)

	var addDepRecursive func(path string)
	addDepRecursive = func(path string) {
		if addedDeps[path] {
			return
		}
		addedDeps[path] = true

		gfd, err := protoregistry.GlobalFiles.FindFileByPath(path)
		if err != nil {
			s.logger.Warn().Str("path", path).Err(err).Msg("WKT dependency not found in GlobalFiles")
			return
		}

		imports := gfd.Imports()
		for i := 0; i < imports.Len(); i++ {
			depPath := imports.Get(i).Path()
			if strings.HasPrefix(depPath, "google/protobuf/") {
				addDepRecursive(depPath)
			}
		}

		wktFiles = append(wktFiles, protodesc.ToFileDescriptorProto(gfd))
	}

	// Scan user files for google/protobuf/* imports
	for _, fd := range userFDs {
		imports := fd.Imports()
		for i := 0; i < imports.Len(); i++ {
			depPath := imports.Get(i).Path()
			if strings.HasPrefix(depPath, "google/protobuf/") {
				addDepRecursive(depPath)
			}
		}
	}
	addDepRecursive("google/protobuf/descriptor.proto")

	if len(addedDeps) > 0 {
		deps := make([]string, 0, len(addedDeps))
		for dep := range addedDeps {
			deps = append(deps, dep)
		}
		sort.Strings(deps)
		s.logger.Info().Int("count", len(deps)).Strs("dependencies", deps).Msg("Added WKT dependencies to FileDescriptorSet")
	}

	set := &descriptorpb.FileDescriptorSet{File: make([]*descriptorpb.FileDescriptorProto, 0, len(wktFiles)+len(userFDs))}
	set.File = append(set.File, wktFiles...)
	for _, fd := range userFDs {
		set.File = append(set.File, protodesc.ToFileDescriptorProto(fd))
	}
	if err := s.registerDescriptorSet(set); err != nil {
		return fmt.Errorf("failed to register compiled descriptors into registry: %w", err)
	}

	// Persist to DB if configured
	if s.repo != nil {
		bytes, err := proto.Marshal(set)
		if err == nil {
			sum := sha256.Sum256(bytes)
			sha := fmt.Sprintf("%x", sum[:])
			ctx := context.Background()
			registryName := "collection:global"
			if err := s.repo.UpsertRegistry(ctx, registryName, bytes, sha); err != nil {
				s.logger.Error().Err(err).Msg("failed to upsert registry descriptor (virtual fs)")
			}
			if s.lastSHA != "" && s.lastSHA != sha {
				delete(s.parsedCache, s.lastSHA)
			}
			s.parsedCache[sha] = s.files
			s.lastSHA = sha
		}
	}

	s.logger.Info().Int("storedCount", len(userFDs)).Msg("Successfully stored proto file descriptors")
	return nil
}
