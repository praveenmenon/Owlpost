package registry

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"
)

// Service manages Protobuf file registration and message type discovery
type Service struct {
	mu           sync.RWMutex
	files        *protoregistry.Files
	descFiles    []protoreflect.FileDescriptor
	logger       zerolog.Logger
	protoRoots   []string
	includePaths []string
	schema       *SchemaService
	repo         *Repository
	protoStore   ProtobufStore
	parsedCache  map[string]*protoregistry.Files
	lastSHA      string
}

// NewService creates a new Protobuf registry service
func NewService() *Service {
	service := &Service{
		files:        &protoregistry.Files{},
		protoRoots:   make([]string, 0),
		includePaths: make([]string, 0),
		parsedCache:  make(map[string]*protoregistry.Files),
	}
	service.schema = NewSchemaService(service)
	return service
}

// WithRepository attaches a persistence repository to the registry service
func (s *Service) WithRepository(repo *Repository) *Service {
	s.repo = repo
	s.protoStore = repo
	return s
}

// WithProtobufStore attaches a ProtobufStore (for tests or alternate adapters).
func (s *Service) WithProtobufStore(store ProtobufStore) *Service {
	s.protoStore = store
	return s
}

// RegisterRoot registers a root directory or single .proto file
func (s *Service) RegisterRoot(path string, include []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.logger.Info().Str("path", path).Msg("Registering Protobuf root")

	if include != nil {
		s.includePaths = append(s.includePaths, include...)
	}

	if strings.HasSuffix(path, ".proto") {
		return s.registerSingleFile(path)
	}

	return s.registerDirectory(path)
}

// RegisterSingleFile registers a single .proto file.
// Safe for external callers; acquires s.mu internally.
func (s *Service) RegisterSingleFile(filePath string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.registerSingleFile(filePath)
}

// registerSingleFile is the lock-free core. Caller must hold s.mu.
func (s *Service) registerSingleFile(filePath string) error {
	content, err := os.ReadFile(filePath)
	if err != nil {
		return fmt.Errorf("failed to read file %s: %w", filePath, err)
	}

	fileContents := map[string][]byte{
		filepath.Base(filePath): content,
	}

	return s.registerFromVirtualFSLocked(fileContents)
}

// registerDirectory registers all .proto files in a directory recursively.
// Files from s.includePaths are available for import resolution but are not
// compiled as top-level targets (mirroring protoc -I behaviour).
// Caller must hold s.mu.Lock().
func (s *Service) registerDirectory(dirPath string) error {
	fileContents := make(map[string][]byte)
	compileTargets := make(map[string]bool)

	walkProtos := func(root string, isTarget bool) error {
		return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if !d.IsDir() && strings.HasSuffix(path, ".proto") {
				rel, relErr := filepath.Rel(root, path)
				if relErr != nil {
					return relErr
				}
				key := filepath.ToSlash(rel)
				if _, exists := fileContents[key]; !exists {
					content, readErr := os.ReadFile(path)
					if readErr != nil {
						return readErr
					}
					fileContents[key] = content
					if isTarget {
						compileTargets[key] = true
					}
				}
			}
			return nil
		})
	}

	if err := walkProtos(dirPath, true); err != nil {
		return fmt.Errorf("failed to walk directory %s: %w", dirPath, err)
	}

	for _, incPath := range s.includePaths {
		if err := walkProtos(incPath, false); err != nil {
			s.logger.Warn().Err(err).Str("includePath", incPath).Msg("Failed to walk include path, skipping")
		}
	}

	if len(compileTargets) == 0 {
		return fmt.Errorf("no .proto files found in directory: %s", dirPath)
	}

	s.logger.Info().Str("dirPath", dirPath).Int("fileCount", len(compileTargets)).Msg("Found proto files in directory")

	return s.registerFromVirtualFSLockedWithTargets(fileContents, compileTargets)
}

// registerDescriptorSet registers a FileDescriptorSet
func (s *Service) registerDescriptorSet(descriptorSet *descriptorpb.FileDescriptorSet) error {
	newFiles, err := protodesc.NewFiles(descriptorSet)
	if err != nil {
		return fmt.Errorf("failed to create new files registry: %w", err)
	}

	s.files = newFiles

	s.logger.Info().Int("fileCount", len(descriptorSet.File)).Msg("Successfully registered Protobuf files")
	return nil
}

// ListMessageTypes returns all available message type FQNs
func (s *Service) ListMessageTypes() ([]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	seen := make(map[string]bool)
	var messageTypes []string

	// Include protocompile descriptors
	for _, fd := range s.descFiles {
		if !listableFile(fd.Path()) {
			continue
		}
		filePath := fd.Path()
		s.logger.Debug().Str("file", filePath).Msg("Scanning desc file for message types")

		packageName := string(fd.Package())
		if packageName == "" {
			packageName = "default"
		}
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			m := msgs.Get(i)
			fqn := fmt.Sprintf("%s.%s", packageName, m.Name())
			if !seen[fqn] {
				seen[fqn] = true
				messageTypes = append(messageTypes, fqn)
			}
		}
	}

	// Include from protoregistry (protoc-loaded / DB-loaded path)
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if !listableFile(fd.Path()) {
			return true
		}
		packageName := string(fd.Package())
		if packageName == "" {
			packageName = "default"
		}
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			m := msgs.Get(i)
			fqn := fmt.Sprintf("%s.%s", packageName, m.Name())
			if !seen[fqn] {
				seen[fqn] = true
				messageTypes = append(messageTypes, fqn)
			}
		}
		return true
	})

	return messageTypes, nil
}

// messageFQN returns a consistent fully-qualified name for a message descriptor,
// using "default" as the package name when the proto file has no package declaration.
func messageFQN(fd protoreflect.FileDescriptor, msg protoreflect.MessageDescriptor) string {
	pkg := string(fd.Package())
	if pkg == "" {
		pkg = "default"
	}
	return pkg + "." + string(msg.Name())
}

// classifyMethodType returns the RPC method type string based on streaming flags
func classifyMethodType(clientStream, serverStream bool) string {
	switch {
	case !clientStream && !serverStream:
		return "UNARY"
	case !clientStream && serverStream:
		return "SERVER_STREAMING"
	case clientStream && !serverStream:
		return "CLIENT_STREAMING"
	default:
		return "BIDI_STREAMING"
	}
}

// ListRPCMethods returns all RPC methods discovered from loaded proto descriptors
func (s *Service) ListRPCMethods() ([]*types.RPCMethod, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	seen := make(map[string]bool)
	var methods []*types.RPCMethod

	// protocompile descriptors
	for _, fd := range s.descFiles {
		if !listableFile(fd.Path()) {
			continue
		}
		filePath := fd.Path()
		packageName := string(fd.Package())
		if packageName == "" {
			packageName = "default"
		}

		svcs := fd.Services()
		for i := 0; i < svcs.Len(); i++ {
			svc := svcs.Get(i)
			svcName := string(svc.Name())
			mtds := svc.Methods()
			for j := 0; j < mtds.Len(); j++ {
				mtd := mtds.Get(j)
				methodName := string(mtd.Name())
				fullMethod := fmt.Sprintf("%s.%s/%s", packageName, svcName, methodName)
				if seen[fullMethod] {
					continue
				}
				seen[fullMethod] = true

				clientStream := mtd.IsStreamingClient()
				serverStream := mtd.IsStreamingServer()

				rpcMethod := &types.RPCMethod{
					ServiceName:    svcName,
					MethodName:     methodName,
					FullMethod:     fullMethod,
					InputType:      string(mtd.Input().FullName()),
					OutputType:     string(mtd.Output().FullName()),
					IsClientStream: clientStream,
					IsServerStream: serverStream,
					MethodType:     classifyMethodType(clientStream, serverStream),
					SourceProto:    filePath,
				}

				if opts, ok := mtd.Options().(*descriptorpb.MethodOptions); ok && opts != nil {
					s.extractCustomOptions(rpcMethod, opts)
				}

				methods = append(methods, rpcMethod)
			}
		}
	}

	// protoregistry descriptors
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if !listableFile(fd.Path()) {
			return true
		}
		packageName := string(fd.Package())
		if packageName == "" {
			packageName = "default"
		}

		svcs := fd.Services()
		for i := 0; i < svcs.Len(); i++ {
			svc := svcs.Get(i)
			svcName := string(svc.Name())
			mtds := svc.Methods()
			for j := 0; j < mtds.Len(); j++ {
				mtd := mtds.Get(j)
				methodName := string(mtd.Name())
				fullMethod := fmt.Sprintf("%s.%s/%s", packageName, svcName, methodName)
				if seen[fullMethod] {
					continue
				}
				seen[fullMethod] = true

				clientStream := mtd.IsStreamingClient()
				serverStream := mtd.IsStreamingServer()

				rpcMethod := &types.RPCMethod{
					ServiceName:    svcName,
					MethodName:     methodName,
					FullMethod:     fullMethod,
					InputType:      string(mtd.Input().FullName()),
					OutputType:     string(mtd.Output().FullName()),
					IsClientStream: clientStream,
					IsServerStream: serverStream,
					MethodType:     classifyMethodType(clientStream, serverStream),
					SourceProto:    string(fd.Path()),
				}

				if opts, ok := mtd.Options().(*descriptorpb.MethodOptions); ok && opts != nil {
					s.extractCustomOptions(rpcMethod, opts)
				}

				methods = append(methods, rpcMethod)
			}
		}
		return true
	})

	return methods, nil
}

// extractCustomOptions attempts to read custom proto options (httpMethod, URI) from method options.
func (s *Service) extractCustomOptions(rpcMethod *types.RPCMethod, opts *descriptorpb.MethodOptions) {
	if opts == nil {
		return
	}
	opts.ProtoReflect().Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		if !fd.IsExtension() {
			return true
		}
		name := string(fd.Name())
		switch {
		case strings.Contains(strings.ToLower(name), "httpmethod") || strings.Contains(strings.ToLower(name), "http_method"):
			if sv := v.String(); sv != "" {
				rpcMethod.HttpMethod = sv
			}
		case strings.Contains(strings.ToLower(name), "uri") || strings.Contains(strings.ToLower(name), "http_uri"):
			if sv := v.String(); sv != "" {
				rpcMethod.HttpUri = sv
			}
		}
		return true
	})
}

// GetMessageDescriptor returns a message descriptor by FQN
func (s *Service) GetMessageDescriptor(fqn string) (protoreflect.MessageDescriptor, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	// Search protoregistry first
	var foundMsg protoreflect.MessageDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		messages := fd.Messages()
		for i := 0; i < messages.Len(); i++ {
			msg := messages.Get(i)
			if messageFQN(fd, msg) == fqn {
				foundMsg = msg
				return false
			}
		}
		return true
	})
	if foundMsg != nil {
		return foundMsg, nil
	}

	// Search protocompile descFiles directly (they are already protoreflect.FileDescriptor)
	for _, fd := range s.descFiles {
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			msg := msgs.Get(i)
			if messageFQN(fd, msg) == fqn {
				return msg, nil
			}
		}
	}

	return nil, fmt.Errorf("message not found: %s", fqn)
}

// GetMessageFields returns field information for a message by FQN
func (s *Service) GetMessageFields(fqn string) ([]map[string]interface{}, error) {
	s.logger.Info().Str("method", "GetMessageFields").Str("fqn", fqn).Msg("GetMessageFields called")

	s.mu.RLock()
	defer s.mu.RUnlock()

	// Search through descFiles (protocompile descriptors)
	for _, fd := range s.descFiles {
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			msg := msgs.Get(i)
			if messageFQN(fd, msg) == fqn {
				return s.buildMessageFields(msg), nil
			}
		}
	}

	// Fallback to protoregistry
	var foundMsg protoreflect.MessageDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		messages := fd.Messages()
		for i := 0; i < messages.Len(); i++ {
			msg := messages.Get(i)
			if messageFQN(fd, msg) == fqn {
				foundMsg = msg
				return false
			}
		}
		return true
	})

	if foundMsg != nil {
		return s.buildMessageFields(foundMsg), nil
	}

	return nil, fmt.Errorf("message not found: %s", fqn)
}

// buildMessageFields builds field info from a protoreflect.MessageDescriptor
func (s *Service) buildMessageFields(msg protoreflect.MessageDescriptor) []map[string]interface{} {
	fields := make([]map[string]interface{}, 0)
	msgFields := msg.Fields()
	for i := 0; i < msgFields.Len(); i++ {
		fd := msgFields.Get(i)
		fi := map[string]interface{}{
			"name":     string(fd.Name()),
			"number":   int32(fd.Number()),
			"type":     fd.Kind().String(),
			"repeated": fd.IsList(),
			"optional": fd.HasPresence(),
			"message":  fd.Message() != nil,
		}
		if fd.Message() != nil {
			fi["messageType"] = string(fd.Message().FullName())
		}
		if enumDesc := fd.Enum(); enumDesc != nil {
			fi["enum"] = true
			fi["enumName"] = string(enumDesc.Name())
			vals := enumDesc.Values()
			enumValues := make([]map[string]interface{}, 0, vals.Len())
			enumNames := make([]string, 0, vals.Len())
			for j := 0; j < vals.Len(); j++ {
				val := vals.Get(j)
				deprecated := false
				if opts, ok := val.Options().(*descriptorpb.EnumValueOptions); ok && opts != nil {
					deprecated = opts.GetDeprecated()
				}
				enumValues = append(enumValues, map[string]interface{}{
					"name":       string(val.Name()),
					"number":     int32(val.Number()),
					"deprecated": deprecated,
				})
				enumNames = append(enumNames, string(val.Name()))
			}
			fi["enumValues"] = enumValues
			fi["enumValuesNames"] = enumNames
		}
		if oneof := fd.ContainingOneof(); oneof != nil {
			fi["oneof"] = true
			fi["oneofName"] = string(oneof.Name())
		}
		// Add deprecated information
		if opts, ok := fd.Options().(*descriptorpb.FieldOptions); ok && opts != nil {
			fi["deprecated"] = opts.GetDeprecated()
		}
		fields = append(fields, fi)
	}
	return fields
}

// GetComprehensiveMessageFields returns all fields including nested fields with dot notation paths
func (s *Service) GetComprehensiveMessageFields(fqn string) ([]map[string]interface{}, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	// Search through descFiles
	for _, fd := range s.descFiles {
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			msg := msgs.Get(i)
			if messageFQN(fd, msg) == fqn {
				return s.extractComprehensiveFieldsFromProtoreflect(msg, "", make(map[string]bool))
			}
		}
	}

	// Fallback to protoregistry
	var foundMsg protoreflect.MessageDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		messages := fd.Messages()
		for i := 0; i < messages.Len(); i++ {
			msg := messages.Get(i)
			if messageFQN(fd, msg) == fqn {
				foundMsg = msg
				return false
			}
		}
		return true
	})

	if foundMsg != nil {
		return s.extractComprehensiveFieldsFromProtoreflect(foundMsg, "", make(map[string]bool))
	}

	return nil, fmt.Errorf("message not found: %s", fqn)
}

// extractComprehensiveFieldsFromProtoreflect recursively extracts all fields including nested ones
func (s *Service) extractComprehensiveFieldsFromProtoreflect(msg protoreflect.MessageDescriptor, prefix string, visited map[string]bool) ([]map[string]interface{}, error) {
	fields := make([]map[string]interface{}, 0)

	msgFqn := string(msg.FullName())
	shouldExpandWellKnown := msgFqn == "google.protobuf.Timestamp" ||
		msgFqn == "google.protobuf.Duration" ||
		msgFqn == "google.type.Date" ||
		msgFqn == "google.type.TimeOfDay"

	if visited[msgFqn] && !shouldExpandWellKnown {
		return fields, nil
	}
	visited[msgFqn] = true

	msgFields := msg.Fields()
	for i := 0; i < msgFields.Len(); i++ {
		fd := msgFields.Get(i)
		fieldPath := string(fd.Name())
		if prefix != "" {
			fieldPath = prefix + "." + string(fd.Name())
		}

		fieldInfo := map[string]interface{}{
			"path":     fieldPath,
			"name":     string(fd.Name()),
			"number":   int32(fd.Number()),
			"type":     fd.Kind().String(),
			"repeated": fd.IsList(),
			"optional": fd.HasPresence(),
			"message":  fd.Message() != nil,
		}

		if opts, ok := fd.Options().(*descriptorpb.FieldOptions); ok && opts != nil {
			fieldInfo["deprecated"] = opts.GetDeprecated()
		}

		if enumDesc := fd.Enum(); enumDesc != nil {
			fieldInfo["enum"] = true
			fieldInfo["enumName"] = string(enumDesc.Name())
			vals := enumDesc.Values()
			enumValues := make([]map[string]interface{}, 0, vals.Len())
			enumNames := make([]string, 0, vals.Len())
			for j := 0; j < vals.Len(); j++ {
				val := vals.Get(j)
				deprecated := false
				if opts, ok := val.Options().(*descriptorpb.EnumValueOptions); ok && opts != nil {
					deprecated = opts.GetDeprecated()
				}
				enumValues = append(enumValues, map[string]interface{}{
					"name":       string(val.Name()),
					"number":     int32(val.Number()),
					"deprecated": deprecated,
				})
				enumNames = append(enumNames, string(val.Name()))
			}
			fieldInfo["enumValues"] = enumValues
			fieldInfo["enumValuesNames"] = enumNames
		}

		if oneof := fd.ContainingOneof(); oneof != nil {
			fieldInfo["oneof"] = true
			fieldInfo["oneofName"] = string(oneof.Name())
		}

		if fd.Message() != nil {
			msgFullName := string(fd.Message().FullName())
			fieldInfo["messageType"] = msgFullName

			shouldExpand := msgFullName == "google.protobuf.Timestamp" ||
				msgFullName == "google.protobuf.Duration" ||
				msgFullName == "google.type.Date" ||
				msgFullName == "google.type.TimeOfDay"
			isWKT := strings.HasPrefix(msgFullName, "google.protobuf.") || strings.HasPrefix(msgFullName, "google.type.")

			if !isWKT || shouldExpand {
				if nestedFields, err := s.extractComprehensiveFieldsFromProtoreflect(fd.Message(), fieldPath, visited); err == nil {
					fields = append(fields, fieldInfo)
					fields = append(fields, nestedFields...)
				} else {
					fields = append(fields, fieldInfo)
				}
			} else {
				fields = append(fields, fieldInfo)
			}
		} else {
			fields = append(fields, fieldInfo)
		}
	}

	return fields, nil
}

// GetFileDescriptor returns a file descriptor by path
func (s *Service) GetFileDescriptor(path string) (protoreflect.FileDescriptor, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	var foundFile protoreflect.FileDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Path() == path {
			foundFile = fd
			return false
		}
		return true
	})

	if foundFile == nil {
		return nil, fmt.Errorf("file not found: %s", path)
	}

	return foundFile, nil
}

// SetLogger sets the logger for the service
func (s *Service) SetLogger(logger zerolog.Logger) {
	s.logger = logger
}

// GetSchemaService returns the schema service
func (s *Service) GetSchemaService() *SchemaService {
	return s.schema
}

// LoadFromDatabase loads the latest registry descriptor from DB and populates in-memory registry.
func (s *Service) LoadFromDatabase(ctx context.Context, name string) error {
	if s.repo == nil {
		return fmt.Errorf("repository not configured")
	}
	rec, err := s.repo.GetLatestByName(ctx, name)
	if err != nil {
		return err
	}

	s.mu.Lock()
	if cached, ok := s.parsedCache[rec.DescriptorSHA256]; ok && cached != nil {
		s.files = cached
		s.descFiles = nil
		s.lastSHA = rec.DescriptorSHA256
		s.mu.Unlock()
		return nil
	}
	s.mu.Unlock()

	var descriptorSet descriptorpb.FileDescriptorSet
	if err := proto.Unmarshal(rec.DescriptorBytes, &descriptorSet); err != nil {
		return fmt.Errorf("failed to unmarshal descriptor set from DB: %w", err)
	}
	newFiles, err := protodesc.NewFiles(&descriptorSet)
	if err != nil {
		return fmt.Errorf("failed to create new files registry: %w", err)
	}

	s.mu.Lock()
	s.files = newFiles
	s.descFiles = nil
	s.parsedCache[rec.DescriptorSHA256] = newFiles
	s.lastSHA = rec.DescriptorSHA256
	s.mu.Unlock()

	s.logger.Info().Int("fileCount", len(descriptorSet.File)).Msg("Successfully registered Protobuf files")
	return nil
}

// NewEphemeralFromVirtualFS builds an isolated registry from proto file contents.
// It does not mutate any process-wide registry instance.
func NewEphemeralFromVirtualFS(fileContents map[string][]byte, logger zerolog.Logger) (*Service, error) {
	s := NewService()
	s.SetLogger(logger)
	if len(fileContents) == 0 {
		return s, nil
	}
	if err := s.RegisterFromVirtualFS(fileContents); err != nil {
		return nil, err
	}
	return s, nil
}

// MessageTypesFromFileContents compiles protos and returns all message FQNs without mutating a shared registry.
func MessageTypesFromFileContents(fileContents map[string][]byte, logger zerolog.Logger) ([]string, error) {
	s, err := NewEphemeralFromVirtualFS(fileContents, logger)
	if err != nil {
		return nil, err
	}
	return s.ListMessageTypes()
}

// TryCompileFileContents validates that proto files compile without mutating a shared registry.
func TryCompileFileContents(fileContents map[string][]byte, logger zerolog.Logger) error {
	if len(fileContents) == 0 {
		return nil
	}
	_, err := NewEphemeralFromVirtualFS(fileContents, logger)
	return err
}

// GetMessageTypesWithPrecedence returns message types with collection precedence
func (s *Service) GetMessageTypesWithPrecedence(collectionID string, ownerID uuid.UUID) ([]string, error) {
	collectionTypes, err := s.getCollectionMessageTypes(collectionID, ownerID)
	if err != nil {
		s.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to get collection message types")
		collectionTypes = []string{}
	}

	if len(collectionTypes) == 0 {
		return []string{}, nil
	}

	globalTypes, err := s.listOwnerGlobalMessageTypes(ownerID)
	if err != nil {
		s.logger.Warn().Err(err).Msg("Failed to get global message types")
		globalTypes = []string{}
	}

	collectionMap := make(map[string]bool)
	for _, mt := range collectionTypes {
		collectionMap[mt] = true
	}

	var result []string
	result = append(result, collectionTypes...)
	for _, globalType := range globalTypes {
		if !collectionMap[globalType] {
			result = append(result, globalType)
		}
	}

	return result, nil
}

func (s *Service) listOwnerGlobalMessageTypes(ownerID uuid.UUID) ([]string, error) {
	if s.repo == nil || ownerID == uuid.Nil {
		return []string{}, nil
	}
	globals, err := s.repo.GetGlobalProtobufsForOwner(ownerID)
	if err != nil {
		return nil, err
	}
	if len(globals) == 0 {
		return []string{}, nil
	}
	fileContents := make(map[string][]byte, len(globals))
	for _, g := range globals {
		key := filepath.ToSlash(g.Name)
		if g.ImportPath != nil && strings.TrimSpace(*g.ImportPath) != "" {
			key = filepath.ToSlash(strings.TrimSpace(*g.ImportPath))
		}
		fileContents[key] = []byte(g.Content)
	}
	return MessageTypesFromFileContents(fileContents, s.logger)
}

// getCollectionMessageTypes returns message types from collection-specific protobufs
func (s *Service) getCollectionMessageTypes(collectionID string, ownerID uuid.UUID) ([]string, error) {
	if s.repo == nil {
		return []string{}, nil
	}

	collectionProtos, err := s.repo.GetCollectionProtobufs(collectionID)
	if err != nil {
		return nil, fmt.Errorf("failed to get collection protobufs: %w", err)
	}
	if len(collectionProtos) == 0 {
		return []string{}, nil
	}

	globals, err := s.repo.GetGlobalProtobufsForOwner(ownerID)
	if err != nil {
		return nil, fmt.Errorf("failed to get global protobufs: %w", err)
	}

	collectionFiles := make(map[string][]byte)
	collectionPathSet := make(map[string]bool)
	collectionBaseSet := make(map[string]bool)

	for _, p := range collectionProtos {
		key := filepath.ToSlash(p.Name)
		collectionFiles[key] = []byte(p.Content)
		collectionPathSet[key] = true
		collectionBaseSet[filepath.Base(key)] = true
	}
	globalFiles := make(map[string][]byte, len(globals))
	for _, g := range globals {
		key := filepath.ToSlash(g.Name)
		if g.ImportPath != nil && strings.TrimSpace(*g.ImportPath) != "" {
			key = filepath.ToSlash(strings.TrimSpace(*g.ImportPath))
		}
		globalFiles[key] = []byte(g.Content)
	}
	// Collection files shadow globals that are the same logical file
	// (same path or basename). Byte-identical files under different names
	// both survive the merge; the compiler prefers collection paths below
	// so ownership filters still match.
	fileContents, shadowed := MergeProtoTiers([]ProtoFileTier{
		{Scope: "global", Files: globalFiles},
		{Scope: "collection", Files: collectionFiles},
	})
	for _, drop := range shadowed {
		s.logger.Info().
			Str("file", drop.Name).
			Str("shadowedBy", drop.ShadowedBy).
			Str("reason", drop.Reason).
			Msg("Global proto shadowed by collection proto")
	}

	// Prefer collection-owned paths among byte-identical duplicates so the
	// surviving descriptor still passes the ownership filter below.
	localFDs, err := s.compileVirtualFS(fileContents, collectionPathSet)
	if err != nil {
		s.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to parse union of collection+global protobufs for message listing")
		return []string{}, nil
	}

	out := make([]string, 0)
	seen := make(map[string]bool)
	for _, fd := range localFDs {
		name := filepath.ToSlash(fd.Path())
		if strings.HasPrefix(name, "google/") {
			continue
		}
		base := filepath.Base(name)
		if !(collectionPathSet[name] || collectionBaseSet[base]) {
			continue
		}
		pkg := string(fd.Package())
		if pkg == "" {
			pkg = "default"
		}
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			m := msgs.Get(i)
			fqn := fmt.Sprintf("%s.%s", pkg, m.Name())
			if !seen[fqn] {
				seen[fqn] = true
				out = append(out, fqn)
			}
		}
	}
	return out, nil
}

// ReloadDescriptors reloads descriptors from persisted global protobuf sources.
func (s *Service) ReloadDescriptors() error {
	if s.repo == nil {
		return nil
	}

	protos, err := s.repo.GetGlobalProtobufs()
	if err != nil {
		return fmt.Errorf("failed to load global protobufs: %w", err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	s.parsedCache = make(map[string]*protoregistry.Files)
	s.lastSHA = ""
	s.descFiles = nil

	if len(protos) == 0 {
		s.files = &protoregistry.Files{}
		return nil
	}

	fileContents := make(map[string][]byte)
	for _, p := range protos {
		fileContents[p.Name] = []byte(p.Content)
	}
	return s.registerFromVirtualFSLocked(fileContents)
}

// LoadRegistriesForCollection loads all registries for a specific collection
func (s *Service) LoadRegistriesForCollection(ctx context.Context, collectionID string) error {
	if s.repo == nil {
		return fmt.Errorf("repository not configured")
	}

	registries, err := s.repo.GetRegistriesForCollection(ctx, collectionID)
	if err != nil {
		return err
	}

	if len(registries) == 0 {
		return fmt.Errorf("no registries found for collection %s", collectionID)
	}

	latest := registries[0]

	s.mu.Lock()
	if cached, ok := s.parsedCache[latest.DescriptorSHA256]; ok && cached != nil {
		s.files = cached
		s.descFiles = nil
		s.lastSHA = latest.DescriptorSHA256
		s.mu.Unlock()
		return nil
	}
	s.mu.Unlock()

	var descriptorSet descriptorpb.FileDescriptorSet
	if err := proto.Unmarshal(latest.DescriptorBytes, &descriptorSet); err != nil {
		return fmt.Errorf("failed to unmarshal descriptor set from DB: %w", err)
	}

	newFiles, err := protodesc.NewFiles(&descriptorSet)
	if err != nil {
		return fmt.Errorf("failed to create new files registry: %w", err)
	}

	s.mu.Lock()
	s.files = newFiles
	s.descFiles = nil
	s.parsedCache[latest.DescriptorSHA256] = newFiles
	s.lastSHA = latest.DescriptorSHA256
	s.mu.Unlock()

	s.logger.Info().Int("fileCount", len(descriptorSet.File)).Msg("Successfully registered Protobuf files")
	return nil
}

// LoadAnyAvailableRegistry loads any available registry
func (s *Service) LoadAnyAvailableRegistry(ctx context.Context) error {
	if s.repo == nil {
		return fmt.Errorf("repository not configured")
	}
	rec, err := s.repo.GetAnyAvailableRegistry(ctx)
	if err != nil {
		return err
	}
	return s.LoadFromDatabase(ctx, rec.Name)
}

// HasProtobufStore reports whether owner-aware protobuf persistence is wired
// (false when running without a DB / repository).
func (s *Service) HasProtobufStore() bool {
	return s != nil && s.protoStore != nil
}

func (s *Service) requireProtobufStore() error {
	if s == nil || s.protoStore == nil {
		return fmt.Errorf("protobuf store not configured")
	}
	return nil
}

func generateProtobufVersionString() string {
	return "v" + time.Now().UTC().Format("20060102150405")
}

// ListGlobalProtobufs returns an owner-scoped page of active global protobufs.
// Fetches limit+1 rows so HasMore / NextCursor* match the existing HTTP keyset behavior.
func (s *Service) ListGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, limit int, cursorName string, cursorUpdated time.Time) (*ListGlobalProtobufsResult, error) {
	if err := s.requireProtobufStore(); err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.protoStore.ListGlobalProtobufs(ctx, ownerID, limit+1, cursorName, cursorUpdated)
	if err != nil {
		return nil, fmt.Errorf("failed to list global protobufs: %w", err)
	}
	res := &ListGlobalProtobufsResult{Items: make([]ProtobufRecord, 0)}
	if len(rows) > limit {
		overflow := rows[limit]
		res.Items = rows[:limit]
		res.HasMore = true
		res.NextCursorName = overflow.Name
		res.NextCursorUpdated = overflow.UpdatedAt
	} else {
		res.Items = rows
	}
	return res, nil
}

// InsertGlobalProtobuf inserts a simple global protobuf row for an owner.
func (s *Service) InsertGlobalProtobuf(ctx context.Context, ownerID uuid.UUID, name, content string) (int, error) {
	if err := s.requireProtobufStore(); err != nil {
		return 0, err
	}
	id, err := s.protoStore.InsertGlobalProtobuf(ctx, ownerID, name, content)
	if err != nil {
		return 0, fmt.Errorf("failed to insert global protobuf: %w", err)
	}
	return id, nil
}

// SoftDeleteGlobalProtobufs soft-deletes global protobufs for an owner (all versions or one).
func (s *Service) SoftDeleteGlobalProtobufs(ctx context.Context, ownerID uuid.UUID, name string, version *string) error {
	if err := s.requireProtobufStore(); err != nil {
		return err
	}
	if err := s.protoStore.SoftDeleteGlobalProtobufs(ctx, ownerID, name, version); err != nil {
		return fmt.Errorf("failed to soft-delete global protobufs: %w", err)
	}
	return nil
}

// PersistUploadedProtobuf runs the upload-path hash-dedupe / activate / insert loop for one file.
// content and hash should already be canonicalized by the caller (matching the handler).
func (s *Service) PersistUploadedProtobuf(ctx context.Context, ownerID uuid.UUID, name, content, hash string, importPath *string) error {
	if err := s.requireProtobufStore(); err != nil {
		return err
	}

	existing, err := s.protoStore.FindProtobufByNameHashOwner(ctx, ownerID, name, hash)
	if err == nil && existing != nil {
		if !existing.Active {
			if err := s.protoStore.DeactivateProtobufsByNameOwner(ctx, ownerID, name); err != nil {
				return fmt.Errorf("failed to deactivate existing protobufs: %w", err)
			}
			if err := s.protoStore.ActivateProtobufByID(ctx, existing.ID); err != nil {
				return fmt.Errorf("failed to activate protobuf: %w", err)
			}
		} else {
			if err := s.protoStore.TouchProtobufUpdatedAt(ctx, existing.ID); err != nil {
				return fmt.Errorf("failed to update protobuf timestamp: %w", err)
			}
		}
		return nil
	}
	if err != nil && !errors.Is(err, ErrProtobufNotFound) {
		return fmt.Errorf("failed to look up existing protobuf: %w", err)
	}

	version := generateProtobufVersionString()
	if err := s.protoStore.InsertOrUpsertUploadedProtobuf(ctx, ownerID, name, content, version, hash, importPath); err != nil {
		return fmt.Errorf("failed to insert/update protobuf: %w", err)
	}
	if err := s.protoStore.DeactivateOtherProtobufVersions(ctx, ownerID, name, hash); err != nil {
		return fmt.Errorf("failed to deactivate other versions: %w", err)
	}
	return nil
}
