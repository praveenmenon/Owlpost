package registry

import (
	"fmt"
	"path/filepath"
	"strings"

	"google.golang.org/protobuf/reflect/protoreflect"
)

// ParseRPCName splits a gRPC method name into service and method.
// Accepted forms are "package.Service/Method" and "Service/Method" (no package),
// with or without a leading slash. This is the real protobuf name; packageless
// services are not prefixed with "default.".
func ParseRPCName(fullMethod string) (service, method string, err error) {
	name := strings.TrimSpace(fullMethod)
	name = strings.TrimPrefix(name, "/")
	if name == "" {
		return "", "", fmt.Errorf("invalid method name %q (want package.Service/Method)", fullMethod)
	}
	service, method, ok := strings.Cut(name, "/")
	if !ok || service == "" || method == "" || strings.Contains(method, "/") {
		return "", "", fmt.Errorf("invalid method name %q (want package.Service/Method)", fullMethod)
	}
	return service, method, nil
}

// RPCName returns the gRPC method name ("package.Service/Method", or
// "Service/Method" when the proto has no package) for a method descriptor.
func RPCName(md protoreflect.MethodDescriptor) string {
	if md == nil {
		return ""
	}
	parent := md.Parent()
	svc, ok := parent.(protoreflect.ServiceDescriptor)
	if !ok {
		return string(md.Name())
	}
	return string(svc.FullName()) + "/" + string(md.Name())
}

// GetMethodDescriptor returns a method descriptor by its real gRPC name
// ("package.Service/Method" or "Service/Method" when the file has no package)
// across all compiled files, including imported dependencies.
// Request and response types are md.Input() and md.Output().
func (s *Service) GetMethodDescriptor(fullMethod string) (protoreflect.MethodDescriptor, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.getMethodDescriptorLocked(fullMethod)
}

// RangeFiles calls fn for each compiled file descriptor, including import
// dependencies. Returning false from fn stops the walk.
func (s *Service) RangeFiles(fn func(protoreflect.FileDescriptor) bool) {
	if s == nil || fn == nil {
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	seen := map[string]bool{}
	stop := false
	if s.files != nil {
		s.files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
			seen[fd.Path()] = true
			if !fn(fd) {
				stop = true
				return false
			}
			return true
		})
	}
	if stop {
		return
	}
	for _, fd := range s.descFiles {
		if seen[fd.Path()] {
			continue
		}
		if !fn(fd) {
			return
		}
	}
}

func (s *Service) getMethodDescriptorLocked(fullMethod string) (protoreflect.MethodDescriptor, error) {
	service, method, err := ParseRPCName(fullMethod)
	if err != nil {
		return nil, err
	}
	methodFullName := protoreflect.FullName(service + "." + method)

	if d, err := s.files.FindDescriptorByName(methodFullName); err == nil {
		if md, ok := d.(protoreflect.MethodDescriptor); ok {
			return md, nil
		}
	}
	if d, err := s.files.FindDescriptorByName(protoreflect.FullName(service)); err == nil {
		if svc, ok := d.(protoreflect.ServiceDescriptor); ok {
			if md := svc.Methods().ByName(protoreflect.Name(method)); md != nil {
				return md, nil
			}
		}
	}

	var found protoreflect.MethodDescriptor
	match := func(fd protoreflect.FileDescriptor) bool {
		if md := methodInFile(fd, service, method); md != nil {
			found = md
			return false
		}
		return true
	}
	s.files.RangeFiles(match)
	if found != nil {
		return found, nil
	}
	for _, fd := range s.descFiles {
		if !match(fd) {
			break
		}
	}
	if found != nil {
		return found, nil
	}
	return nil, fmt.Errorf("method not found: %s", service+"/"+method)
}

func methodInFile(fd protoreflect.FileDescriptor, service, method string) protoreflect.MethodDescriptor {
	svcs := fd.Services()
	for i := 0; i < svcs.Len(); i++ {
		svc := svcs.Get(i)
		if string(svc.FullName()) != service {
			continue
		}
		if md := svc.Methods().ByName(protoreflect.Name(method)); md != nil {
			return md
		}
	}
	return nil
}

// listableFile reports whether a compiled file should appear in ListMessageTypes
// and ListRPCMethods. google/protobuf well-known types stay visible; other
// google/ paths are import dependencies used by method lookup but not listed.
func listableFile(path string) bool {
	p := filepath.ToSlash(path)
	return !strings.HasPrefix(p, "google/") || strings.HasPrefix(p, "google/protobuf/")
}

// isGoogleProtobufPath reports whether path is a well-known google/protobuf file.
func isGoogleProtobufPath(path string) bool {
	return strings.HasPrefix(filepath.ToSlash(path), "google/protobuf/")
}
