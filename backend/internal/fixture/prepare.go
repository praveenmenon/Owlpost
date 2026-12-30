package fixture

import (
	"fmt"
	"strings"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/dynamicpb"
)

// Options control payload variable resolution and decoding.
type Options struct {
	// Vars are placeholder values. Only these names are visible; the package
	// never reads the process environment.
	Vars map[string]string
	// AllowPartial fills unresolved payload placeholders with type-appropriate
	// stand-ins so the rest of the payload can be strictly decoded. Unresolved
	// names are reported on Result. This is the validate --allow-partial path.
	// Without it, unresolved payload variables are an error.
	AllowPartial bool
}

// Result is a fixture payload decoded into a request message.
type Result struct {
	Entry   Entry
	Method  protoreflect.MethodDescriptor
	Message proto.Message
	// Partial is true when AllowPartial filled one or more placeholders.
	Partial bool
	// Missing lists unresolved payload variable names, in first-seen order.
	Missing []string
}

// LoadPayload reads a payload file that stays inside dir after resolving
// symlinks. The relative path must use forward slashes.
func LoadPayload(dir, rel string) ([]byte, error) {
	real, err := resolvePayloadPath(dir, rel)
	if err != nil {
		return nil, err
	}
	return readCapped(real, maxPayloadBytes)
}

// Prepare reads one fixture payload, substitutes variables inside JSON string
// values, and strictly decodes it with default protojson options.
func Prepare(reg *registry.Service, dir string, entry Entry, opts Options) (*Result, error) {
	if reg == nil {
		return nil, prepareError(entry, "registry is required", opts.Vars)
	}
	raw, err := LoadPayload(dir, entry.Payload)
	if err != nil {
		return nil, prepareError(entry, err.Error(), opts.Vars)
	}
	return prepareBytes(reg, entry, raw, opts)
}

func prepareBytes(reg *registry.Service, entry Entry, raw []byte, opts Options) (*Result, error) {
	md, err := reg.GetMethodDescriptor(entry.RPC)
	if err != nil {
		return nil, prepareError(entry, err.Error(), opts.Vars)
	}
	if md.IsStreamingClient() || md.IsStreamingServer() {
		return nil, prepareError(entry, "only unary RPCs are supported", opts.Vars)
	}

	sub, err := substitutePayload(raw, md.Input(), opts.Vars, opts.AllowPartial)
	if err != nil {
		line, col := 0, 0
		if pe, ok := err.(*posError); ok {
			line, col = pe.line, pe.col
		}
		return nil, prepareErrorAt(entry, err.Error(), line, col, opts.Vars)
	}

	msg := dynamicpb.NewMessage(md.Input())
	uopts := protojson.UnmarshalOptions{
		Resolver: newTypeResolver(md),
	}
	if err := uopts.Unmarshal(sub.JSON, msg); err != nil {
		return nil, prepareError(entry, err.Error(), opts.Vars)
	}
	return &Result{
		Entry:   entry,
		Method:  md,
		Message: msg,
		Partial: sub.Partials,
		Missing: append([]string(nil), sub.Missing...),
	}, nil
}

// PrepareAll prepares every fixture in the manifest and reports all failures
// together. On any failure, results is nil.
func PrepareAll(reg *registry.Service, man *Manifest, opts Options) ([]*Result, error) {
	if man == nil {
		return nil, fmt.Errorf("nil manifest")
	}
	out := make([]*Result, 0, len(man.Fixtures))
	var failed []*Error
	for _, entry := range man.Fixtures {
		res, err := Prepare(reg, man.Dir, entry, opts)
		if err != nil {
			if fe, ok := err.(*Error); ok {
				failed = append(failed, fe)
			} else {
				failed = append(failed, prepareError(entry, err.Error(), opts.Vars))
			}
			continue
		}
		out = append(out, res)
	}
	if len(failed) > 0 {
		return nil, &MultiError{Errors: failed}
	}
	return out, nil
}

type typeResolver struct {
	messages map[protoreflect.FullName]protoreflect.MessageDescriptor
}

func newTypeResolver(md protoreflect.MethodDescriptor) *typeResolver {
	r := &typeResolver{messages: map[protoreflect.FullName]protoreflect.MessageDescriptor{}}
	if md == nil {
		return r
	}
	seen := map[string]bool{}
	var walkFile func(protoreflect.FileDescriptor)
	walkFile = func(fd protoreflect.FileDescriptor) {
		if fd == nil {
			return
		}
		p := fd.Path()
		if seen[p] {
			return
		}
		seen[p] = true
		var walkMsg func(protoreflect.MessageDescriptor)
		walkMsg = func(m protoreflect.MessageDescriptor) {
			r.messages[m.FullName()] = m
			nested := m.Messages()
			for i := 0; i < nested.Len(); i++ {
				walkMsg(nested.Get(i))
			}
		}
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			walkMsg(msgs.Get(i))
		}
		imps := fd.Imports()
		for i := 0; i < imps.Len(); i++ {
			walkFile(imps.Get(i).FileDescriptor)
		}
	}
	walkFile(md.ParentFile())
	return r
}

func (r *typeResolver) FindMessageByName(name protoreflect.FullName) (protoreflect.MessageType, error) {
	if m, ok := r.messages[name]; ok {
		return dynamicpb.NewMessageType(m), nil
	}
	return protoregistry.GlobalTypes.FindMessageByName(name)
}

func (r *typeResolver) FindMessageByURL(url string) (protoreflect.MessageType, error) {
	name := url
	if i := strings.LastIndexByte(url, '/'); i >= 0 {
		name = url[i+1:]
	}
	return r.FindMessageByName(protoreflect.FullName(name))
}

func (r *typeResolver) FindExtensionByName(field protoreflect.FullName) (protoreflect.ExtensionType, error) {
	return protoregistry.GlobalTypes.FindExtensionByName(field)
}

func (r *typeResolver) FindExtensionByNumber(message protoreflect.FullName, field protoreflect.FieldNumber) (protoreflect.ExtensionType, error) {
	return protoregistry.GlobalTypes.FindExtensionByNumber(message, field)
}
