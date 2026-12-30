package runner

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

// TLSSettings controls transport security for RunUnary. Existing Run callers
// do not use this type; they still infer TLS only from an https URL scheme.
type TLSSettings struct {
	Enabled   bool
	CACertPEM []byte // optional; appended to the system cert pool
}

// UnaryCall is a unary gRPC invocation with an already-decoded request message.
type UnaryCall struct {
	Target       string
	FullMethod   string
	Request      proto.Message
	RequestDesc  protoreflect.MessageDescriptor
	ResponseDesc protoreflect.MessageDescriptor
	Metadata     map[string]string
	TLS          TLSSettings
}

// UnaryResult is the outcome of a completed RPC (including non-OK status).
type UnaryResult struct {
	Response      proto.Message
	Status        codes.Code
	StatusMessage string
	Header        metadata.MD
	Trailer       metadata.MD
}

// RunUnary executes a unary gRPC call using the provided context, decoded
// request, descriptors, metadata, and TLS settings. It shares dial and invoke
// with runGrpc. Connection and setup failures are returned as errors with
// metadata values redacted; RPC status (including non-OK) is returned in
// UnaryResult. This path does not log request content.
func (s *Service) RunUnary(ctx context.Context, call UnaryCall) (*UnaryResult, error) {
	if ctx == nil {
		return nil, fmt.Errorf("context is required")
	}
	if err := validateUnaryCall(call); err != nil {
		return nil, redactMetadataError(err, call.Metadata)
	}

	target, _, err := parseGRPCEndpoint(call.Target)
	if err != nil {
		return nil, redactMetadataError(err, call.Metadata)
	}

	creds, err := grpcTransportCredentials(call.TLS.Enabled, call.TLS.CACertPEM)
	if err != nil {
		return nil, redactMetadataError(err, call.Metadata)
	}

	connectTimeout := remainingOrDefault(ctx, time.Duration(DefaultGrpcConnectTimeoutSec)*time.Second)
	conn, err := dialGRPC(ctx, target, creds, connectTimeout)
	if err != nil {
		return nil, redactMetadataError(fmt.Errorf("gRPC dial failed: %w", err), call.Metadata)
	}
	defer conn.Close()

	rpcCtx := ctx
	if md := outgoingMetadata(call.Metadata); len(md) > 0 {
		rpcCtx = metadata.NewOutgoingContext(ctx, md)
	}

	reply := dynamicpb.NewMessage(call.ResponseDesc)
	var header, trailer metadata.MD
	err = invokeUnary(rpcCtx, conn, grpcMethodPath(call.FullMethod), call.Request, reply, grpc.Header(&header), grpc.Trailer(&trailer))
	if err != nil {
		st, ok := status.FromError(err)
		if !ok {
			return nil, redactMetadataError(fmt.Errorf("gRPC call failed: %w", err), call.Metadata)
		}
		return &UnaryResult{
			Status:        st.Code(),
			StatusMessage: st.Message(),
			Header:        header,
			Trailer:       trailer,
		}, nil
	}

	return &UnaryResult{
		Response:      reply,
		Status:        codes.OK,
		StatusMessage: "",
		Header:        header,
		Trailer:       trailer,
	}, nil
}

func validateUnaryCall(call UnaryCall) error {
	if strings.TrimSpace(call.Target) == "" {
		return fmt.Errorf("RPC server URL is empty")
	}
	if _, _, err := registry.ParseRPCName(call.FullMethod); err != nil {
		return err
	}
	if call.Request == nil {
		return fmt.Errorf("request message is required")
	}
	if call.RequestDesc == nil {
		return fmt.Errorf("request descriptor is required")
	}
	if call.ResponseDesc == nil {
		return fmt.Errorf("response descriptor is required")
	}
	got := call.Request.ProtoReflect().Descriptor()
	if got != nil && got.FullName() != call.RequestDesc.FullName() {
		return fmt.Errorf("request message type %s does not match descriptor %s", got.FullName(), call.RequestDesc.FullName())
	}
	return nil
}

func outgoingMetadata(headers map[string]string) metadata.MD {
	if len(headers) == 0 {
		return nil
	}
	md := metadata.MD{}
	for k, v := range headers {
		key := strings.TrimSpace(k)
		if key == "" {
			continue
		}
		md.Append(strings.ToLower(key), v)
	}
	if len(md) == 0 {
		return nil
	}
	return md
}

func remainingOrDefault(ctx context.Context, fallback time.Duration) time.Duration {
	if deadline, ok := ctx.Deadline(); ok {
		remain := time.Until(deadline)
		if remain <= 0 {
			return time.Nanosecond
		}
		if remain < fallback {
			return remain
		}
	}
	return fallback
}

func redactMetadataError(err error, headers map[string]string) error {
	if err == nil {
		return nil
	}
	values := make([]string, 0, len(headers))
	for _, v := range headers {
		if v != "" {
			values = append(values, v)
		}
	}
	masked := maskValues(err.Error(), values)
	if masked == err.Error() {
		return err
	}
	return fmt.Errorf("%s", masked)
}

func maskValues(s string, values []string) string {
	if s == "" || len(values) == 0 {
		return s
	}
	sorted := append([]string(nil), values...)
	sort.Slice(sorted, func(i, j int) bool { return len(sorted[i]) > len(sorted[j]) })
	for _, v := range sorted {
		if v == "" {
			continue
		}
		s = strings.ReplaceAll(s, v, "***")
	}
	return s
}
