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
// All .proto files in fileContents are compiled so that dependencies are fully
// resolved; callers use compileTargets in storeCompiledDescriptors to control
// which files are surfaced via ListMessageTypes etc.
//
// prefer, when non-nil, names paths that should win content-based
// canonicalization (collection-owned files, directory compile targets).
// Without it, the sorted-first path wins among byte-identical duplicates.
// Safe to call without holding s.mu.
func (s *Service) compileVirtualFS(fileContents map[string][]byte, prefer map[string]bool) ([]protoreflect.FileDescriptor, error) {
	if len(fileContents) == 0 {
		return nil, fmt.Errorf("no .proto files found")
	}

	for filename := range fileContents {
		if strings.HasPrefix(filepath.ToSlash(filename), "google/protobuf/") {
			return nil, fmt.Errorf("overrides of built-in WKTs are not allowed: %s", filename)
		}
	}

	// Sort filenames so basenameToPath first-wins resolution is deterministic
	// when multiple files share the same basename.
	sortedNames := make([]string, 0, len(fileContents))
	for filename := range fileContents {
		sortedNames = append(sortedNames, filename)
	}
	sort.Strings(sortedNames)

	// Group byte-identical .proto files, then pick a canonical path.
	// Prefer a path in `prefer` (collection ownership / compile target) so
	// ownership filters and storeCompiledDescriptors still see the owned
	// name; otherwise keep sorted-first. Dropped paths become aliases so
	// imports naming either file still resolve.
	type contentGroup struct {
		names []string
	}
	groups := make(map[[sha256.Size]byte]*contentGroup)
	groupOrder := make([][sha256.Size]byte, 0)
	for _, filename := range sortedNames {
		if !strings.HasSuffix(filename, ".proto") {
			continue
		}
		sum := sha256.Sum256(fileContents[filename])
		g, ok := groups[sum]
		if !ok {
			g = &contentGroup{}
			groups[sum] = g
			groupOrder = append(groupOrder, sum)
		}
		g.names = append(g.names, filename)
	}

	sourceMap := make(map[string]string, len(fileContents))
	var protoFiles []string
	basenameToPath := make(map[string]string)
	aliasToPath := make(map[string]string)
	aliasByBasename := make(map[string]string)
	for _, sum := range groupOrder {
		g := groups[sum]
		canonical := g.names[0]
		for _, n := range g.names {
			if prefer != nil && prefer[n] {
				canonical = n
				break
			}
		}
		sourceMap[canonical] = string(fileContents[canonical])
		protoFiles = append(protoFiles, canonical)
		bn := filepath.Base(canonical)
		if _, exists := basenameToPath[bn]; !exists {
			basenameToPath[bn] = canonical
		}
		for _, n := range g.names {
			if n == canonical {
				continue
			}
			s.logger.Info().Str("file", n).Str("canonical", canonical).Msg("Skipping byte-identical duplicate proto file")
			aliasToPath[n] = canonical
			abn := filepath.Base(n)
			if _, exists := aliasByBasename[abn]; !exists {
				aliasByBasename[abn] = canonical
			}
		}
	}

	if len(protoFiles) == 0 {
		return nil, fmt.Errorf("no .proto files found")
	}

	s.logger.Info().Int("fileCount", len(protoFiles)).Strs("files", protoFiles).Msg("Compiling proto files with protocompile")

	for filename, src := range sourceMap {
		sourceMap[filename] = rewriteImportPaths(src, sourceMap, basenameToPath, aliasToPath, aliasByBasename)
	}

	baseResolver := &protocompile.SourceResolver{
		Accessor: basenameAwareAccessor(sourceMap, basenameToPath, aliasToPath, aliasByBasename),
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
// If compileTargets is non-nil, only those files are compiled as top-level
// targets; the rest are available for import resolution only and included in
// the FileDescriptorSet but not surfaced via ListMessageTypes etc.
// Caller must hold s.mu.Lock().
func (s *Service) registerFromVirtualFSLockedWithTargets(fileContents map[string][]byte, compileTargets map[string]bool) error {
	// Prefer compile targets among byte-identical duplicates so a directory
	// whose only file is identical to an include-path copy still surfaces
	// (otherwise the sorted-first include path wins and targetFDs is empty).
	allFDs, err := s.compileVirtualFS(fileContents, compileTargets)
	if err != nil {
		return err
	}
	return s.storeCompiledDescriptors(allFDs, compileTargets)
}

// rewriteImportPaths rewrites import statements to use canonical paths that match
// the keys in our source map, preventing duplicate-symbol errors when flat files
// are imported via nested paths (e.g. "pkg/foo.proto" -> "foo.proto").
//
// An import whose exact path exists in the source map is never rewritten:
// it already names a real file, and rewriting it to a same-basename file
// elsewhere would silently bind the import to the wrong definitions.
// Imports of byte-identical dropped duplicates resolve to the canonical
// file via aliasToPath / aliasByBasename; any remaining import falls back
// to deterministic (sorted-first) basename resolution.
func rewriteImportPaths(content string, sourceMap, basenameToPath, aliasToPath, aliasByBasename map[string]string) string {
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
		if _, exact := sourceMap[importPath]; exact {
			return match
		}
		if canonical, ok := aliasToPath[importPath]; ok {
			return strings.Replace(match, importPath, canonical, 1)
		}
		bn := filepath.Base(importPath)
		if actual, ok := basenameToPath[bn]; ok && actual != importPath {
			return strings.Replace(match, importPath, actual, 1)
		}
		if canonical, ok := aliasByBasename[bn]; ok {
			return strings.Replace(match, importPath, canonical, 1)
		}
		return match
	})
}

// basenameAwareAccessor returns a file accessor that first tries exact path match,
// then dropped-duplicate aliases, then falls back to basename resolution for
// flat file uploads.
func basenameAwareAccessor(sourceMap, basenameToPath, aliasToPath, aliasByBasename map[string]string) func(string) (io.ReadCloser, error) {
	return func(path string) (io.ReadCloser, error) {
		if src, ok := sourceMap[path]; ok {
			return io.NopCloser(strings.NewReader(src)), nil
		}
		if canonical, ok := aliasToPath[path]; ok {
			if src, ok := sourceMap[canonical]; ok {
				return io.NopCloser(strings.NewReader(src)), nil
			}
		}
		bn := filepath.Base(path)
		if fullPath, ok := basenameToPath[bn]; ok {
			if src, ok := sourceMap[fullPath]; ok {
				return io.NopCloser(strings.NewReader(src)), nil
			}
		}
		if canonical, ok := aliasByBasename[bn]; ok {
			if src, ok := sourceMap[canonical]; ok {
				return io.NopCloser(strings.NewReader(src)), nil
			}
		}
		return nil, fmt.Errorf("file not found: %s", path)
	}
}

// storeCompiledDescriptors stores protocompile results ([]protoreflect.FileDescriptor).
// If compileTargets is non-nil, only those files are surfaced via s.descFiles
// for ListMessageTypes etc.; all user files are still included in the
// FileDescriptorSet so protodesc.NewFiles can resolve cross-references.
func (s *Service) storeCompiledDescriptors(allFDs []protoreflect.FileDescriptor, compileTargets map[string]bool) error {
	var userFDs []protoreflect.FileDescriptor
	var targetFDs []protoreflect.FileDescriptor
	for _, fd := range allFDs {
		path := fd.Path()
		// Well-known types are supplied from GlobalFiles. Other google/ paths
		// (google/api, google/rpc, …) are user-provided import dependencies
		// and must stay in the descriptor set so method lookup can see them.
		if isGoogleProtobufPath(path) {
			continue
		}
		userFDs = append(userFDs, fd)
		s.logger.Debug().Str("filename", path).Msg("Stored user proto file descriptor")
		if (compileTargets == nil || compileTargets[path]) && listableFile(path) {
			targetFDs = append(targetFDs, fd)
		}
	}

	if len(targetFDs) == 0 {
		return fmt.Errorf("no user proto files found (only Google well-known types)")
	}

	// Only surface compile targets for lookups (ListMessageTypes, GetMessageDescriptor, etc.)
	s.descFiles = targetFDs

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

	// Build the transitive closure of user-file dependencies starting from
	// target files. This ensures include-path-only files that are not imported
	// by any target are excluded from the FileDescriptorSet / protoregistry.
	userFDsByPath := make(map[string]protoreflect.FileDescriptor, len(userFDs))
	for _, fd := range userFDs {
		userFDsByPath[fd.Path()] = fd
	}

	includedUserPaths := make(map[string]bool)
	var addUserDepRecursive func(path string)
	addUserDepRecursive = func(path string) {
		if includedUserPaths[path] || isGoogleProtobufPath(path) {
			return
		}
		if _, ok := userFDsByPath[path]; !ok {
			return
		}
		includedUserPaths[path] = true
		fd := userFDsByPath[path]
		imports := fd.Imports()
		for i := 0; i < imports.Len(); i++ {
			addUserDepRecursive(imports.Get(i).Path())
		}
	}
	for _, fd := range targetFDs {
		addUserDepRecursive(fd.Path())
	}

	var includedUserFDs []protoreflect.FileDescriptor
	for _, fd := range userFDs {
		if includedUserPaths[fd.Path()] {
			includedUserFDs = append(includedUserFDs, fd)
		}
	}

	// Scan included user files for google/protobuf/* imports
	for _, fd := range includedUserFDs {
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

	set := &descriptorpb.FileDescriptorSet{File: make([]*descriptorpb.FileDescriptorProto, 0, len(wktFiles)+len(includedUserFDs))}
	set.File = append(set.File, wktFiles...)
	for _, fd := range includedUserFDs {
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
