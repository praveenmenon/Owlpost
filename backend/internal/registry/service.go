package registry

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/datahopper/backend/internal/types"
	"github.com/jhump/protoreflect/desc"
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
	descFiles    []*desc.FileDescriptor // Store protoparse results directly
	logger       zerolog.Logger
	protoRoots   []string
	includePaths []string
	schema       *SchemaService
	repo         *Repository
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
	return s
}

// RegisterRoot registers a root directory or single .proto file
func (s *Service) RegisterRoot(path string, include []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.logger.Info().Str("path", path).Msg("Registering Protobuf root")

	// Add include paths
	if include != nil {
		s.includePaths = append(s.includePaths, include...)
	}

	// Check if path is a file or directory
	if strings.HasSuffix(path, ".proto") {
		return s.RegisterSingleFile(path)
	}

	return s.registerDirectory(path)
}

// registerSingleFile registers a single .proto file
func (s *Service) RegisterSingleFile(filePath string) error {
	// Read the file content
	content, err := os.ReadFile(filePath)
	if err != nil {
		return fmt.Errorf("failed to read file %s: %w", filePath, err)
	}

	// Use virtual filesystem approach for single files
	fileContents := map[string][]byte{
		filepath.Base(filePath): content,
	}

	return s.RegisterFromVirtualFS(fileContents)
}

// registerDirectory registers all .proto files in a directory recursively
func (s *Service) registerDirectory(dirPath string) error {
	// Check if protoc is available
	if _, err := exec.LookPath("protoc"); err != nil {
		return fmt.Errorf("protoc not found in PATH: %w", err)
	}

	// Find all .proto files recursively
	protoFiles, err := s.findProtoFilesRecursive(dirPath)
	if err != nil {
		return fmt.Errorf("failed to find .proto files: %w", err)
	}

	if len(protoFiles) == 0 {
		return fmt.Errorf("no .proto files found in directory: %s", dirPath)
	}

	s.logger.Info().Str("dirPath", dirPath).Strs("protoFiles", protoFiles).Msg("Found proto files recursively")

	// Build protoc command for all files
	cmd := exec.Command("protoc",
		"--descriptor_set_out=/dev/stdout",
		"--include_imports",
		"-I", dirPath,
	)

	// Add additional include paths
	for _, includePath := range s.includePaths {
		cmd.Args = append(cmd.Args, "-I", includePath)
	}

	// Add all .proto files
	cmd.Args = append(cmd.Args, protoFiles...)

	// Log the command being executed
	s.logger.Info().Str("command", cmd.String()).Strs("args", cmd.Args).Msg("Executing protoc command")

	// Execute protoc
	output, err := cmd.CombinedOutput()
	if err != nil {
		s.logger.Error().Err(err).Str("command", cmd.String()).Str("output", string(output)).Msg("protoc command failed")
		return fmt.Errorf("protoc failed: %w, output: %s", err, string(output))
	}

	// Parse descriptor set
	var descriptorSet descriptorpb.FileDescriptorSet
	if err := proto.Unmarshal(output, &descriptorSet); err != nil {
		return fmt.Errorf("failed to unmarshal descriptor set: %w", err)
	}

	// Register files
	if err := s.registerDescriptorSet(&descriptorSet); err != nil {
		return err
	}

	// Persist to database if repository is configured
	if s.repo != nil {
		// Compute SHA256 of descriptor bytes
		sum := sha256.Sum256(output)
		sha := fmt.Sprintf("%x", sum[:])
		// Upsert using collection-specific name
		ctx := context.Background()
		registryName := "collection:global" // Use a global collection name for now
		if err := s.repo.UpsertRegistry(ctx, registryName, output, sha); err != nil {
			s.logger.Error().Err(err).Msg("failed to upsert registry descriptor")
		}
		// Update parsed cache and invalidate prior
		if s.lastSHA != "" && s.lastSHA != sha {
			delete(s.parsedCache, s.lastSHA)
		}
		s.parsedCache[sha] = s.files
		s.lastSHA = sha
	}
	return nil
}

// findProtoFilesRecursive finds all .proto files in a directory recursively
func (s *Service) findProtoFilesRecursive(dirPath string) ([]string, error) {
	var protoFiles []string

	err := filepath.Walk(dirPath, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}

		if !info.IsDir() && strings.HasSuffix(path, ".proto") {
			protoFiles = append(protoFiles, path)
		}

		return nil
	})

	return protoFiles, err
}

// registerDescriptorSet registers a FileDescriptorSet
func (s *Service) registerDescriptorSet(descriptorSet *descriptorpb.FileDescriptorSet) error {
	// Create new registry
	newFiles, err := protodesc.NewFiles(descriptorSet)
	if err != nil {
		return fmt.Errorf("failed to create new files registry: %w", err)
	}

	// Merge with existing registry
	if err := s.mergeRegistries(newFiles); err != nil {
		return fmt.Errorf("failed to merge registries: %w", err)
	}

	s.logger.Info().Int("fileCount", len(descriptorSet.File)).Msg("Successfully registered Protobuf files")
	return nil
}

// mergeRegistries merges a new registry with the existing one
func (s *Service) mergeRegistries(newFiles *protoregistry.Files) error {
	// For now, we'll replace the entire registry
	// In a more sophisticated implementation, we could merge individual files
	s.files = newFiles
	return nil
}

// ListMessageTypes returns all available message type FQNs
func (s *Service) ListMessageTypes() ([]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	seen := make(map[string]bool)
	var messageTypes []string

	// First, include any protoparse descriptors (virtual FS path)
	if len(s.descFiles) > 0 {
		for _, fd := range s.descFiles {
			filePath := fd.GetName()
			s.logger.Debug().Str("file", filePath).Msg("Scanning desc file for message types")

			packageName := fd.GetPackage()
			if packageName == "" {
				packageName = "default"
			}
			for _, msg := range fd.GetMessageTypes() {
				fqn := fmt.Sprintf("%s.%s", packageName, msg.GetName())
				if !seen[fqn] {
					seen[fqn] = true
					messageTypes = append(messageTypes, fqn)
				}
			}
		}
	}

	// Then include from the main protoregistry (protoc-loaded path)
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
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

	// First, include any protoparse descriptors (virtual FS path)
	if len(s.descFiles) > 0 {
		for _, fd := range s.descFiles {
			filePath := fd.GetName()
			packageName := fd.GetPackage()
			if packageName == "" {
				packageName = "default"
			}

			for _, svc := range fd.GetServices() {
				svcName := svc.GetName()
				for _, mtd := range svc.GetMethods() {
					methodName := mtd.GetName()
					fullMethod := fmt.Sprintf("%s.%s/%s", packageName, svcName, methodName)
					if seen[fullMethod] {
						continue
					}
					seen[fullMethod] = true

					clientStream := mtd.IsClientStreaming()
					serverStream := mtd.IsServerStreaming()

					rpcMethod := &types.RPCMethod{
						ServiceName:    svcName,
						MethodName:     methodName,
						FullMethod:     fullMethod,
						InputType:      mtd.GetInputType().GetFullyQualifiedName(),
						OutputType:     mtd.GetOutputType().GetFullyQualifiedName(),
						IsClientStream: clientStream,
						IsServerStream: serverStream,
						MethodType:     classifyMethodType(clientStream, serverStream),
						SourceProto:    filePath,
					}

					// Attempt to extract custom options (httpMethod, URI) -- best-effort
					if opts := mtd.GetMethodOptions(); opts != nil {
						s.extractCustomOptions(rpcMethod, opts)
					}

					methods = append(methods, rpcMethod)
				}
			}
		}
	}

	// Then include from the main protoregistry (protoc-loaded path)
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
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
					SourceProto:    filepath.Base(string(fd.Path())),
				}

				methods = append(methods, rpcMethod)
			}
		}
		return true
	})

	return methods, nil
}

// extractCustomOptions attempts to read custom proto options (httpMethod, URI) from method options.
// This is best-effort; if the extensions are not registered or not present, the fields are left empty.
func (s *Service) extractCustomOptions(rpcMethod *types.RPCMethod, opts *descriptorpb.MethodOptions) {
	if opts == nil {
		return
	}
	// Try to extract from unknown fields (custom options encoded as unknown fields)
	// Custom options are typically encoded with high field numbers.
	// For now, we iterate known extension ranges. This is a best-effort approach.
	opts.ProtoReflect().Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		if !fd.IsExtension() {
			return true
		}
		name := string(fd.Name())
		switch {
		case strings.Contains(strings.ToLower(name), "httpmethod") || strings.Contains(strings.ToLower(name), "http_method"):
			if s := v.String(); s != "" {
				rpcMethod.HttpMethod = s
			}
		case strings.Contains(strings.ToLower(name), "uri") || strings.Contains(strings.ToLower(name), "http_uri"):
			if s := v.String(); s != "" {
				rpcMethod.HttpUri = s
			}
		}
		return true
	})
}

// GetMessageDescriptor returns a message descriptor by FQN
func (s *Service) GetMessageDescriptor(fqn string) (protoreflect.MessageDescriptor, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	// First: search existing protoregistry
	var foundMsg protoreflect.MessageDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		messages := fd.Messages()
		for i := 0; i < messages.Len(); i++ {
			msg := messages.Get(i)
			fullName := string(fd.Package()) + "." + string(msg.Name())
			if fullName == fqn {
				foundMsg = msg
				return false // stop iteration
			}
		}
		return true
	})
	if foundMsg != nil {
		return foundMsg, nil
	}

	// Fallback: search descFiles by converting to protoreflect using a composite resolver
	if len(s.descFiles) > 0 {
		resolver := compositeResolver{primary: s.files, fallback: protoregistry.GlobalFiles}
		for _, dfile := range s.descFiles {
			protoFD := dfile.AsFileDescriptorProto()
			if protoFD == nil {
				continue
			}
			fileDesc, err := protodesc.NewFile(protoFD, resolver)
			if err != nil {
				continue
			}
			messages := fileDesc.Messages()
			for i := 0; i < messages.Len(); i++ {
				msg := messages.Get(i)
				fullName := string(fileDesc.Package()) + "." + string(msg.Name())
				if fullName == fqn {
					return msg, nil
				}
			}
		}
	}

	return nil, fmt.Errorf("message not found: %s", fqn)
}

// compositeResolver checks the current registry first, then the global files
type compositeResolver struct {
	primary  *protoregistry.Files
	fallback *protoregistry.Files
}

func (r compositeResolver) FindFileByPath(path string) (protoreflect.FileDescriptor, error) {
	if r.primary != nil {
		if fd, err := r.primary.FindFileByPath(path); err == nil {
			return fd, nil
		}
	}
	if r.fallback != nil {
		return r.fallback.FindFileByPath(path)
	}
	return nil, protoregistry.NotFound
}

func (r compositeResolver) FindDescriptorByName(name protoreflect.FullName) (protoreflect.Descriptor, error) {
	if r.primary != nil {
		if d, err := r.primary.FindDescriptorByName(name); err == nil {
			return d, nil
		}
	}
	if r.fallback != nil {
		return r.fallback.FindDescriptorByName(name)
	}
	return nil, protoregistry.NotFound
}

// GetMessageFields returns field information for a message by FQN
func (s *Service) GetMessageFields(fqn string) ([]map[string]interface{}, error) {
	s.logger.Info().
		Str("method", "GetMessageFields").
		Str("fqn", fqn).
		Msg("GetMessageFields called")

	s.mu.RLock()
	defer s.mu.RUnlock()

	// Search through descFiles (protoparse descriptors from virtual filesystem) for immediate fields
	if len(s.descFiles) > 0 {
		s.logger.Info().
			Int("descFileCount", len(s.descFiles)).
			Str("searchingFor", fqn).
			Msg("Searching for message in descFiles")

		for _, fd := range s.descFiles {
			packageName := fd.GetPackage()
			if packageName == "" {
				packageName = "default"
			}
			messages := fd.GetMessageTypes()
			s.logger.Info().
				Str("filePackage", packageName).
				Int("messageCount", len(messages)).
				Msg("Processing desc file")

			// Log all messages in this file for debugging
			for _, msg := range messages {
				msgFqn := fmt.Sprintf("%s.%s", packageName, msg.GetName())
				s.logger.Info().
					Str("filePackage", packageName).
					Str("messageName", msg.GetName()).
					Str("messageFqn", msgFqn).
					Str("searchingFor", fqn).
					Bool("matches", msgFqn == fqn).
					Msg("Checking message in desc file")
			}

			for _, msg := range messages {
				msgFqn := fmt.Sprintf("%s.%s", packageName, msg.GetName())
				s.logger.Debug().
					Str("checkingFqn", msgFqn).
					Str("targetFqn", fqn).
					Bool("matches", msgFqn == fqn).
					Msg("Checking message FQN")

				if msgFqn == fqn {
					s.logger.Info().
						Str("fqn", fqn).
						Str("package", packageName).
						Str("message", msg.GetName()).
						Int("fieldCount", len(msg.GetFields())).
						Msg("Found message in descFiles - using protoparse path")

					fields := make([]map[string]interface{}, 0)
					for _, field := range msg.GetFields() {
						fi := map[string]interface{}{
							"name":     field.GetName(),
							"number":   field.GetNumber(),
							"type":     field.GetType().String(),
							"repeated": field.IsRepeated(),
							"optional": field.IsRepeated() || field.GetType().String() == "message",
							"message":  field.GetMessageType() != nil,
						}
						if field.GetMessageType() != nil {
							fi["messageType"] = field.GetMessageType().GetFullyQualifiedName()
						}
						if enumDesc := field.GetEnumType(); enumDesc != nil {
							fi["enum"] = true
							fi["enumName"] = enumDesc.GetName()
							vals := enumDesc.GetValues()
							enumNames := make([]string, 0, len(vals))
							for _, v := range vals {
								enumNames = append(enumNames, v.GetName())
							}
							fi["enumValues"] = enumNames
						}
						// Add oneof information
						if oneof := field.GetOneOf(); oneof != nil {
							s.logger.Info().
								Str("field", field.GetName()).
								Str("oneofName", oneof.GetName()).
								Str("message", msg.GetName()).
								Str("package", packageName).
								Msg("Found oneof field via protoparse")
							fi["oneof"] = true
							fi["oneofName"] = oneof.GetName()
						}
						fields = append(fields, fi)
					}
					return fields, nil
				}
			}
		}
	}

	// Fallback to protoregistry approach for immediate fields
	s.logger.Info().
		Str("fqn", fqn).
		Msg("Trying protoregistry fallback")
	var foundMsg protoreflect.MessageDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		packageName := string(fd.Package())
		messages := fd.Messages()
		s.logger.Info().
			Str("fqn", fqn).
			Str("package", packageName).
			Int("messageCount", messages.Len()).
			Msg("Checking protoregistry package")
		for i := 0; i < messages.Len(); i++ {
			msg := messages.Get(i)
			fullName := packageName + "." + string(msg.Name())
			s.logger.Info().
				Str("checking", fullName).
				Str("target", fqn).
				Bool("matches", fullName == fqn).
				Msg("Checking protoregistry message")
			if fullName == fqn {
				foundMsg = msg
				return false
			}
		}
		return true
	})

	if foundMsg != nil {
		s.logger.Info().
			Str("fqn", fqn).
			Msg("Found message in protoregistry - using protoregistry path")
		fields := make([]map[string]interface{}, 0)
		msgFields := foundMsg.Fields()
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
				// Also include enumValuesNames for backward compatibility
				fi["enumValuesNames"] = enumNames
			}
			// Add oneof information
			if oneof := fd.ContainingOneof(); oneof != nil {
				s.logger.Info().
					Str("field", string(fd.Name())).
					Str("oneofName", string(oneof.Name())).
					Str("message", string(foundMsg.Name())).
					Str("package", string(foundMsg.ParentFile().Package())).
					Msg("Found oneof field via protoregistry")
				fi["oneof"] = true
				fi["oneofName"] = string(oneof.Name())
			}
			fields = append(fields, fi)
		}
		return fields, nil
	}

	return nil, fmt.Errorf("message not found: %s", fqn)
}

// GetComprehensiveMessageFields returns all fields including nested fields with dot notation paths
func (s *Service) GetComprehensiveMessageFields(fqn string) ([]map[string]interface{}, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	// First, search through descFiles (protoparse descriptors)
	if len(s.descFiles) > 0 {
		for _, fd := range s.descFiles {
			// Get package name
			packageName := fd.GetPackage()
			if packageName == "" {
				packageName = "default"
			}

			// Get all message types
			messages := fd.GetMessageTypes()
			for _, msg := range messages {
				msgFqn := fmt.Sprintf("%s.%s", packageName, msg.GetName())
				if msgFqn == fqn {
					return s.extractComprehensiveFields(msg, "", make(map[string]bool))
				}
			}
		}
	}

	// Fallback to protoregistry approach
	var foundMsg protoreflect.MessageDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		messages := fd.Messages()
		for i := 0; i < messages.Len(); i++ {
			msg := messages.Get(i)
			fullName := string(fd.Package()) + "." + string(msg.Name())
			if fullName == fqn {
				foundMsg = msg
				return false // stop iteration
			}
		}
		return true
	})

	if foundMsg != nil {
		return s.extractComprehensiveFieldsFromProtoreflect(foundMsg, "", make(map[string]bool))
	}

	return nil, fmt.Errorf("message not found: %s", fqn)
}

// extractComprehensiveFields recursively extracts all fields including nested ones
func (s *Service) extractComprehensiveFields(msg *desc.MessageDescriptor, prefix string, visited map[string]bool) ([]map[string]interface{}, error) {
	fields := make([]map[string]interface{}, 0)

	// Prevent infinite recursion
	// Exception: well-known types that should be expanded (like Timestamp) can be extracted multiple times
	msgFqn := msg.GetFullyQualifiedName()
	shouldExpandWellKnown := msgFqn == "google.protobuf.Timestamp" || 
		msgFqn == "google.protobuf.Duration" ||
		msgFqn == "google.type.Date" ||
		msgFqn == "google.type.TimeOfDay"
	
	if visited[msgFqn] && !shouldExpandWellKnown {
		return fields, nil
	}
	visited[msgFqn] = true

	for _, field := range msg.GetFields() {
		fieldPath := field.GetName()
		if prefix != "" {
			fieldPath = prefix + "." + field.GetName()
		}

		fieldInfo := map[string]interface{}{
			"path":     fieldPath,
			"name":     field.GetName(),
			"number":   field.GetNumber(),
			"type":     field.GetType().String(),
			"repeated": field.IsRepeated(),
			"optional": field.IsRepeated() || field.GetType().String() == "message",
			"message":  field.GetMessageType() != nil,
		}

		// Add deprecated information
		if opts := field.GetFieldOptions(); opts != nil {
			fieldInfo["deprecated"] = opts.GetDeprecated()
		}

		// Enum metadata
		if enumDesc := field.GetEnumType(); enumDesc != nil {
			fieldInfo["enum"] = true
			fieldInfo["enumName"] = enumDesc.GetName()
			vals := enumDesc.GetValues()
			enumValues := make([]map[string]interface{}, 0, len(vals))
			for _, v := range vals {
				deprecated := false
				if opts := v.GetOptions(); opts != nil {
					if deprecatedOpt, ok := opts.(*descriptorpb.EnumValueOptions); ok {
						deprecated = deprecatedOpt.GetDeprecated()
					}
				}
				enumValues = append(enumValues, map[string]interface{}{
					"name":       v.GetName(),
					"number":     int32(v.GetNumber()),
					"deprecated": deprecated,
				})
			}
			fieldInfo["enumValues"] = enumValues
			// Also include enumValuesNames for backward compatibility
			enumNames := make([]string, 0, len(vals))
			for _, v := range vals {
				enumNames = append(enumNames, v.GetName())
			}
			fieldInfo["enumValuesNames"] = enumNames
		}

		// Add oneof information
		if oneof := field.GetOneOf(); oneof != nil {
			s.logger.Info().
				Str("field", field.GetName()).
				Str("oneofName", oneof.GetName()).
				Str("message", msg.GetName()).
				Str("path", fieldPath).
				Msg("Found oneof field via comprehensive extraction")
			fieldInfo["oneof"] = true
			fieldInfo["oneofName"] = oneof.GetName()
		}

		// Add message type if it's a message field
		if field.GetMessageType() != nil {
			msgFqn := field.GetMessageType().GetFullyQualifiedName()
			fieldInfo["messageType"] = msgFqn

			// Recursively get nested fields
			// For well-known types that should be expanded (like Timestamp), allow recursion
			// For others (like Any, Empty), skip recursion
			shouldExpandWellKnown := msgFqn == "google.protobuf.Timestamp" || 
				msgFqn == "google.protobuf.Duration" ||
				msgFqn == "google.type.Date" ||
				msgFqn == "google.type.TimeOfDay"
			isWellKnownType := strings.HasPrefix(msgFqn, "google.protobuf.") || strings.HasPrefix(msgFqn, "google.type.")
			
			if !isWellKnownType || shouldExpandWellKnown {
				if nestedFields, err := s.extractComprehensiveFields(field.GetMessageType(), fieldPath, visited); err == nil {
					fields = append(fields, fieldInfo)
					fields = append(fields, nestedFields...)
				} else {
					fields = append(fields, fieldInfo)
				}
			} else {
				// For well-known types that shouldn't be expanded, just add the field without recursing
				fields = append(fields, fieldInfo)
			}
		} else {
			fields = append(fields, fieldInfo)
		}
	}

	return fields, nil
}

// extractComprehensiveFieldsFromProtoreflect recursively extracts all fields including nested ones from protoreflect
func (s *Service) extractComprehensiveFieldsFromProtoreflect(msg protoreflect.MessageDescriptor, prefix string, visited map[string]bool) ([]map[string]interface{}, error) {
	fields := make([]map[string]interface{}, 0)

	// Prevent infinite recursion
	// Exception: well-known types that should be expanded (like Timestamp) can be extracted multiple times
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

		// Add deprecated information
		if opts, ok := fd.Options().(*descriptorpb.FieldOptions); ok && opts != nil {
			fieldInfo["deprecated"] = opts.GetDeprecated()
		}

		// Enum metadata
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
			// Also include enumValuesNames for backward compatibility
			fieldInfo["enumValuesNames"] = enumNames
		}

		// Add oneof information
		if oneof := fd.ContainingOneof(); oneof != nil {
			s.logger.Info().
				Str("field", string(fd.Name())).
				Str("oneofName", string(oneof.Name())).
				Str("message", string(msg.Name())).
				Str("package", string(msg.ParentFile().Package())).
				Str("path", fieldPath).
				Msg("Found oneof field via protoreflect comprehensive extraction")
			fieldInfo["oneof"] = true
			fieldInfo["oneofName"] = string(oneof.Name())
		}

		// Add message type if it's a message field
		if fd.Message() != nil {
			msgFullName := string(fd.Message().FullName())
			fieldInfo["messageType"] = msgFullName

			// Recursively get nested fields
			// For well-known types that should be expanded (like Timestamp), allow recursion
			// For others (like Any, Empty), skip recursion
			shouldExpandWellKnown := msgFullName == "google.protobuf.Timestamp" || 
				msgFullName == "google.protobuf.Duration" ||
				msgFullName == "google.type.Date" ||
				msgFullName == "google.type.TimeOfDay"
			isWellKnownType := strings.HasPrefix(msgFullName, "google.protobuf.") || strings.HasPrefix(msgFullName, "google.type.")
			
			if !isWellKnownType || shouldExpandWellKnown {
				if nestedFields, err := s.extractComprehensiveFieldsFromProtoreflect(fd.Message(), fieldPath, visited); err == nil {
					fields = append(fields, fieldInfo)
					fields = append(fields, nestedFields...)
				} else {
					fields = append(fields, fieldInfo)
				}
			} else {
				// For well-known types that shouldn't be expanded, just add the field without recursing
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

	// For now, we'll search through all files manually
	var foundFile protoreflect.FileDescriptor
	s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Path() == path {
			foundFile = fd
			return false // stop iteration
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
// If cache has parsed registry for the same SHA, reuse it.
func (s *Service) LoadFromDatabase(ctx context.Context, name string) error {
	if s.repo == nil {
		return fmt.Errorf("repository not configured")
	}
	rec, err := s.repo.GetLatestByName(ctx, name)
	if err != nil {
		return err
	}
	// If cached, reuse parsed registry
	if cached, ok := s.parsedCache[rec.DescriptorSHA256]; ok && cached != nil {
		s.mu.Lock()
		s.files = cached
		s.lastSHA = rec.DescriptorSHA256
		s.mu.Unlock()
		return nil
	}
	// Parse descriptor bytes
	var descriptorSet descriptorpb.FileDescriptorSet
	if err := proto.Unmarshal(rec.DescriptorBytes, &descriptorSet); err != nil {
		return fmt.Errorf("failed to unmarshal descriptor set from DB: %w", err)
	}
	// Register into service and populate cache
	if err := s.registerDescriptorSet(&descriptorSet); err != nil {
		return err
	}
	s.parsedCache[rec.DescriptorSHA256] = s.files
	s.lastSHA = rec.DescriptorSHA256
	return nil
}

// GetMessageTypesWithPrecedence returns message types with collection precedence
// Collection-specific protobufs take priority over global ones
func (s *Service) GetMessageTypesWithPrecedence(collectionID string) ([]string, error) {
	// Get collection-specific message types first (these take precedence)
	collectionTypes, err := s.getCollectionMessageTypes(collectionID)
	if err != nil {
		s.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to get collection message types")
		collectionTypes = []string{}
	}

	if len(collectionTypes) == 0 {
		return []string{}, nil
	}

	// Get global message types
	globalTypes, err := s.ListMessageTypes()
	if err != nil {
		s.logger.Warn().Err(err).Msg("Failed to get global message types")
		globalTypes = []string{}
	}

	// Create a map of collection types by FQN for quick lookup
	collectionMap := make(map[string]bool)
	for _, mt := range collectionTypes {
		collectionMap[mt] = true
	}

	// Merge global types, but collection types take precedence
	var result []string

	// Add collection types first (they have priority)
	result = append(result, collectionTypes...)

	// Add global types, but skip any that are already defined in collection
	for _, globalType := range globalTypes {
		if !collectionMap[globalType] {
			result = append(result, globalType)
		}
	}

	return result, nil
}

// getCollectionMessageTypes returns message types from collection-specific protobufs
func (s *Service) getCollectionMessageTypes(collectionID string) ([]string, error) {
	if s.repo == nil {
		return []string{}, nil
	}

	// Load collection protos
	collectionProtos, err := s.repo.GetCollectionProtobufs(collectionID)
	if err != nil {
		return nil, fmt.Errorf("failed to get collection protobufs: %w", err)
	}
	if len(collectionProtos) == 0 {
		return []string{}, nil
	}

	// Load globals and build a union with collection precedence
	globals, err := s.repo.GetGlobalProtobufs()
	if err != nil {
		return nil, fmt.Errorf("failed to get global protobufs: %w", err)
	}

	fileContents := make(map[string][]byte)
	collectionPathSet := make(map[string]bool)
	collectionBaseSet := make(map[string]bool)

	// Add collection files first (they take precedence)
	for _, p := range collectionProtos {
		key := filepath.ToSlash(p.Name)
		fileContents[key] = []byte(p.Content)
		collectionPathSet[key] = true
		collectionBaseSet[filepath.Base(key)] = true
	}
	// Add globals only if not shadowed by collection
	for _, g := range globals {
		key := filepath.ToSlash(g.Name)
		if _, exists := fileContents[key]; !exists {
			fileContents[key] = []byte(g.Content)
		}
	}

	if err := s.RegisterFromVirtualFS(fileContents); err != nil {
		s.logger.Warn().Err(err).Str("collectionId", collectionID).Msg("Failed to parse union of collection+global protobufs for message listing")
		// Return empty collection types on failure; caller will still include globals
		return []string{}, nil
	}

	// Extract FQNs only from collection-origin files
	out := make([]string, 0)
	seen := make(map[string]bool)
	for _, fd := range s.descFiles {
		name := filepath.ToSlash(fd.GetName())
		base := filepath.Base(name)
		if !(collectionPathSet[name] || collectionBaseSet[base]) {
			continue
		}
		pkg := fd.GetPackage()
		if pkg == "" {
			pkg = "default"
		}
		msgs := fd.GetMessageTypes()
		for _, m := range msgs {
			fqn := fmt.Sprintf("%s.%s", pkg, m.GetName())
			if !seen[fqn] {
				seen[fqn] = true
				out = append(out, fqn)
			}
		}
	}
	return out, nil
}

// extractMessageTypesFromContent extracts message types from protobuf content
func (s *Service) extractMessageTypesFromContent(content string) ([]string, error) {
	// This is a simplified implementation - in practice, you'd want to use
	// the protobuf parser to extract message types from the content
	// For now, return empty slice as placeholder
	return []string{}, nil
}

func extractImports(content string) []string {
	re := regexp.MustCompile(`(?m)^\s*import\s+"([^"]+)"\s*;`)
	matches := re.FindAllStringSubmatch(content, -1)
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			out = append(out, m[1])
		}
	}
	return out
}

func (s *Service) ReloadDescriptors() error {
	if s.repo == nil {
		return nil // No database connection, nothing to reload
	}

	// Load persisted global protobuf sources
	protos, err := s.repo.GetGlobalProtobufs()
	if err != nil {
		return fmt.Errorf("failed to load global protobufs: %w", err)
	}

	// Reset caches
	s.parsedCache = make(map[string]*protoregistry.Files)
	s.lastSHA = ""

	// Clear any stale protoparse descriptors so they don't shadow globals
	s.mu.Lock()
	s.descFiles = []*desc.FileDescriptor{}
	// Keep s.files; it will be replaced by registerDescriptorSet below
	s.mu.Unlock()

	if len(protos) == 0 {
		// Clear current registry
		s.mu.Lock()
		s.files = &protoregistry.Files{}
		s.mu.Unlock()
		return nil
	}

	// Write files to a temp dir and compile with protoc (robust WKT handling)
	tempDir, err := os.MkdirTemp("", "reload_global_protos_*")
	if err != nil {
		return fmt.Errorf("failed to create temp dir: %w", err)
	}
	defer os.RemoveAll(tempDir)

	var filenames []string
	for _, p := range protos {
		path := filepath.Join(tempDir, p.Name)
		if err := os.WriteFile(path, []byte(p.Content), 0644); err != nil {
			return fmt.Errorf("failed to write proto %s: %w", p.Name, err)
		}
		filenames = append(filenames, p.Name)
	}

	// alias missing import paths using basename map
	err = aliasMissingImports(tempDir, map[string]string{})
	if err != nil {
		s.logger.Warn().Err(err).Str("tempDir", tempDir).Msg("Failed to alias missing imports")
	}

	if _, err := exec.LookPath("protoc"); err != nil {
		return fmt.Errorf("protoc not found in PATH: %w", err)
	}

	cmd := exec.Command("protoc",
		"--descriptor_set_out=/dev/stdout",
		"--include_imports",
		"-I", tempDir,
	)
	cmd.Args = append(cmd.Args, filenames...)

	output, err := cmd.CombinedOutput()
	if err != nil {
		s.logger.Error().Err(err).Str("output", string(output)).Msg("protoc during reload failed")
		return fmt.Errorf("protoc failed during reload: %w", err)
	}

	var descriptorSet descriptorpb.FileDescriptorSet
	if err := proto.Unmarshal(output, &descriptorSet); err != nil {
		return fmt.Errorf("failed to unmarshal descriptor set during reload: %w", err)
	}

	if err := s.registerDescriptorSet(&descriptorSet); err != nil {
		return err
	}
	return nil
}

// SnapshotCollection compiles a descriptor image for a specific collection by
// combining all collection-scoped protos with the currently persisted globals,
// then persists the image to the registries table under name "collection:<id>".
func (s *Service) SnapshotCollection(ctx context.Context, collectionID string) error {
	if s.repo == nil {
		return fmt.Errorf("repository not configured")
	}

	// Load protos
	globals, err := s.repo.GetGlobalProtobufs()
	if err != nil {
		return fmt.Errorf("failed to load global protos: %w", err)
	}
	colls, err := s.repo.GetCollectionProtobufs(collectionID)
	if err != nil {
		return fmt.Errorf("failed to load collection protos: %w", err)
	}

	// Build union map with collection precedence on filename
	union := make(map[string][]byte)
	for _, g := range globals {
		union[g.Name] = []byte(g.Content)
	}
	for _, cp := range colls {
		union[cp.Name] = []byte(cp.Content)
	}
	if len(union) == 0 {
		// Persist empty snapshot (or skip). We'll persist an empty descriptor set.
		empty := &descriptorpb.FileDescriptorSet{}
		bytes, err := proto.Marshal(empty)
		if err != nil {
			return fmt.Errorf("failed to marshal empty descriptor set: %w", err)
		}
		sum := sha256.Sum256(bytes)
		sha := fmt.Sprintf("%x", sum[:])
		return s.repo.UpsertRegistry(ctx, "collection:"+collectionID, bytes, sha)
	}

	// Write to temp dir and compile via protoc
	tmpDir, err := os.MkdirTemp("", "snapshot_collection_*")
	if err != nil {
		return fmt.Errorf("failed to create temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	var filenames []string
	for name, content := range union {
		path := filepath.Join(tmpDir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			return fmt.Errorf("failed to create dir for %s: %w", name, err)
		}
		if err := os.WriteFile(path, content, 0644); err != nil {
			return fmt.Errorf("failed to write proto %s: %w", name, err)
		}
		filenames = append(filenames, name)
	}

	// alias missing import paths using basename map
	err = aliasMissingImports(tmpDir, map[string]string{})
	if err != nil {
		s.logger.Warn().Err(err).Str("tmpDir", tmpDir).Msg("Failed to alias missing imports for snapshot")
	}

	if _, err := exec.LookPath("protoc"); err != nil {
		return fmt.Errorf("protoc not found in PATH: %w", err)
	}

	cmd := exec.Command("protoc",
		"--descriptor_set_out=/dev/stdout",
		"--include_imports",
		"-I", tmpDir,
	)
	cmd.Args = append(cmd.Args, filenames...)

	out, err := cmd.CombinedOutput()
	if err != nil {
		s.logger.Error().Err(err).Str("output", string(out)).Msg("protoc during snapshot failed")
		return fmt.Errorf("protoc failed during snapshot: %w", err)
	}

	// Persist snapshot
	sum := sha256.Sum256(out)
	sha := fmt.Sprintf("%x", sum[:])
	if err := s.repo.UpsertRegistry(ctx, "collection:"+collectionID, out, sha); err != nil {
		return fmt.Errorf("failed to upsert collection snapshot: %w", err)
	}
	return nil
}

// aliasMissingImports creates alias files for imports that refer to nested paths
// when only a flat filename exists in the workspace. It scans all .proto files
// under tempDir, collects import statements, and if an imported path does not
// exist, it will create a copy from a file with the same basename. When
// nameToContent contains an entry for the basename, that content is used for
// the alias, otherwise the existing file on disk is copied.
func aliasMissingImports(tempDir string, nameToContent map[string]string) error {
	// Build map of basename -> absolute path on disk for files we have
	baseToPath := make(map[string]string)
	err := filepath.WalkDir(tempDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		if !strings.HasSuffix(strings.ToLower(d.Name()), ".proto") {
			return nil
		}
		base := filepath.Base(path)
		baseToPath[base] = path
		return nil
	})
	if err != nil {
		return err
	}

	importRe := regexp.MustCompile(`import\s+"([^"]+)"`)

	// Scan files for imports and materialize aliases if missing
	err = filepath.WalkDir(tempDir, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		if !strings.HasSuffix(strings.ToLower(d.Name()), ".proto") {
			return nil
		}
		data, rerr := os.ReadFile(path)
		if rerr != nil {
			return nil
		}
		matches := importRe.FindAllStringSubmatch(string(data), -1)
		for _, m := range matches {
			if len(m) < 2 {
				continue
			}
			imp := filepath.FromSlash(strings.TrimSpace(m[1]))
			aliasPath := filepath.Join(tempDir, imp)
			if _, statErr := os.Stat(aliasPath); statErr == nil {
				continue
			}
			// choose source by basename
			base := filepath.Base(imp)
			// Preferred: provided content
			if content, ok := nameToContent[imp]; ok {
				if mkErr := os.MkdirAll(filepath.Dir(aliasPath), 0755); mkErr == nil {
					_ = os.WriteFile(aliasPath, []byte(content), 0644)
				}
				continue
			}
			if content, ok := nameToContent[base]; ok {
				if mkErr := os.MkdirAll(filepath.Dir(aliasPath), 0755); mkErr == nil {
					_ = os.WriteFile(aliasPath, []byte(content), 0644)
				}
				continue
			}
			if src, ok := baseToPath[base]; ok {
				if b, rErr := os.ReadFile(src); rErr == nil {
					if mkErr := os.MkdirAll(filepath.Dir(aliasPath), 0755); mkErr == nil {
						_ = os.WriteFile(aliasPath, b, 0644)
					}
				}
			}
		}
		return nil
	})
	return err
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

	// Load the most recent registry for this collection
	latest := registries[0] // Already ordered by updated_at DESC

	// If cached, reuse parsed registry
	if cached, ok := s.parsedCache[latest.DescriptorSHA256]; ok && cached != nil {
		s.mu.Lock()
		s.files = cached
		s.lastSHA = latest.DescriptorSHA256
		s.mu.Unlock()
		return nil
	}

	// Parse descriptor bytes
	var descriptorSet descriptorpb.FileDescriptorSet
	if err := proto.Unmarshal(latest.DescriptorBytes, &descriptorSet); err != nil {
		return fmt.Errorf("failed to unmarshal descriptor set from DB: %w", err)
	}

	// Register into service and populate cache
	if err := s.registerDescriptorSet(&descriptorSet); err != nil {
		return err
	}
	s.parsedCache[latest.DescriptorSHA256] = s.files
	s.lastSHA = latest.DescriptorSHA256
	return nil
}

// LoadAnyAvailableRegistry loads any available registry (no "default" concept)
func (s *Service) LoadAnyAvailableRegistry(ctx context.Context) error {
	if s.repo == nil {
		return fmt.Errorf("repository not configured")
	}
	rec, err := s.repo.GetAnyAvailableRegistry(ctx)
	if err != nil {
		return err
	}
	// Use the existing LoadFromDatabase logic but with the found registry name
	return s.LoadFromDatabase(ctx, rec.Name)
}
