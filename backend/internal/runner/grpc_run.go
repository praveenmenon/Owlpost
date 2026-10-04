package runner

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

const rpcRequestIDPrefix = "rpc::"

func grpcConnectTimeoutSeconds(requestTimeoutSec int) int {
	if requestTimeoutSec <= 0 {
		requestTimeoutSec = DefaultRequestTimeoutSec
	}
	if requestTimeoutSec < DefaultGrpcConnectTimeoutSec {
		return requestTimeoutSec
	}
	return DefaultGrpcConnectTimeoutSec
}

// runGrpc executes a gRPC call when RunReq.RequestId starts with "rpc::".
// Supports unary and server-streaming based on RunReq.MethodType.
func (s *Service) runGrpc(req *RunReq) (*RunRes, error) {
	fullMethod := strings.TrimPrefix(req.RequestId, rpcRequestIDPrefix)
	if fullMethod == req.RequestId {
		return nil, fmt.Errorf("invalid RPC requestId: expected prefix %q", rpcRequestIDPrefix)
	}
	fullMethod = strings.TrimSpace(fullMethod)
	if fullMethod == "" {
		return nil, fmt.Errorf("RPC requestId missing method (e.g. rpc::package.Service/Method)")
	}

	// Build request context first (interpolates URL and encodes body)
	encodeStart := time.Now()
	rctx, err := s.buildRequestContext(req)
	encodeDurationMs := time.Since(encodeStart).Milliseconds()
	if err != nil {
		return nil, fmt.Errorf("failed to build request: %w", err)
	}

	// Parse interpolated URL to get target (host:port)
	rawURL := strings.TrimSpace(rctx.URL)
	if rawURL == "" {
		return nil, fmt.Errorf("RPC server URL is empty")
	}
	if !strings.Contains(rawURL, "://") {
		rawURL = "http://" + rawURL
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("invalid RPC server URL: %w", err)
	}
	target := u.Host
	if target == "" {
		return nil, fmt.Errorf("RPC server URL has no host (e.g. localhost:50051)")
	}

	var bodyBytes []byte
	if rctx.Body != nil {
		if b, ok := rctx.Body.([]byte); ok {
			bodyBytes = b
		}
	}
	requestBodyBytes := int64(len(bodyBytes))

	// Resolve request and response types
	if req.ProtoMessage == "" {
		return nil, fmt.Errorf("RPC request requires protoMessage (request type)")
	}
	if req.ResponseType == "" {
		return nil, fmt.Errorf("RPC request requires responseType")
	}
	reqDesc, err := s.registry.GetMessageDescriptor(req.ProtoMessage)
	if err != nil {
		return nil, fmt.Errorf("request message type not found: %w", err)
	}
	respDesc, err := s.registry.GetMessageDescriptor(req.ResponseType)
	if err != nil {
		return nil, fmt.Errorf("response message type not found: %w", err)
	}

	// Build request message
	reqMsg := dynamicpb.NewMessage(reqDesc)
	if len(bodyBytes) > 0 {
		if err := proto.Unmarshal(bodyBytes, reqMsg); err != nil {
			return nil, fmt.Errorf("failed to unmarshal request body: %w", err)
		}
	}

	// Dial gRPC server; use TLS when URL scheme is https
	timeout := req.TimeoutSeconds
	if timeout <= 0 {
		timeout = DefaultRequestTimeoutSec
	}
	runCtx, cancel := context.WithTimeout(context.Background(), time.Duration(timeout)*time.Second)
	defer cancel()

	var transportCreds credentials.TransportCredentials
	if u.Scheme == "https" {
		transportCreds = credentials.NewTLS(&tls.Config{})
	} else {
		transportCreds = insecure.NewCredentials()
	}

	connectTimeoutSec := grpcConnectTimeoutSeconds(timeout)
	connectCtx, connectCancel := context.WithTimeout(runCtx, time.Duration(connectTimeoutSec)*time.Second)
	defer connectCancel()

	networkStart := time.Now()
	conn, err := grpc.DialContext(
		connectCtx,
		target,
		grpc.WithTransportCredentials(transportCreds),
		grpc.WithBlock(),
	)
	if err != nil {
		networkDurationMs := time.Since(networkStart).Milliseconds()
		st := status.New(codes.Unavailable, fmt.Sprintf("gRPC dial failed: %v", err))
		return grpcErrorRunRes(st, networkDurationMs, encodeDurationMs, requestBodyBytes), nil
	}
	defer conn.Close()

	methodName := "/" + fullMethod
	methodType := strings.ToUpper(req.MethodType)

	switch methodType {
	case "SERVER_STREAMING":
		return s.runServerStreaming(runCtx, conn, methodName, reqMsg, respDesc, req, encodeDurationMs, requestBodyBytes, networkStart)
	case "CLIENT_STREAMING", "BIDI_STREAMING":
		return nil, fmt.Errorf("client and bidi streaming are only supported in the Desktop app; method type %q is not supported from the backend", methodType)
	default:
		return s.runUnary(runCtx, conn, methodName, reqMsg, respDesc, req, encodeDurationMs, requestBodyBytes, networkStart)
	}
}

// runUnary executes a unary gRPC call.
func (s *Service) runUnary(
	ctx context.Context,
	conn *grpc.ClientConn,
	methodName string,
	reqMsg *dynamicpb.Message,
	respDesc protoreflect.MessageDescriptor,
	req *RunReq,
	encodeDurationMs int64,
	requestBodyBytes int64,
	networkStart time.Time,
) (*RunRes, error) {
	replyMsg := dynamicpb.NewMessage(respDesc)

	err := conn.Invoke(ctx, methodName, reqMsg, replyMsg)
	networkDurationMs := time.Since(networkStart).Milliseconds()

	if err != nil {
		st, ok := status.FromError(err)
		if !ok {
			return nil, fmt.Errorf("gRPC call failed: %w", err)
		}
		return grpcErrorRunRes(st, networkDurationMs, encodeDurationMs, requestBodyBytes), nil
	}

	// Success: decode reply to JSON
	replyBytes, err := proto.Marshal(replyMsg)
	if err != nil {
		return &RunRes{
			Status:            200,
			Headers:           map[string]string{"Content-Type": "application/grpc"},
			DecodeError:       fmt.Sprintf("failed to marshal response: %v", err),
			NetworkDurationMs: networkDurationMs,
			EncodeDurationMs:  encodeDurationMs,
			RequestBodyBytes:  requestBodyBytes,
		}, nil
	}
	decodeStart := time.Now()
	decoded, err := s.decodeProtobufResponse(req.ResponseType, replyBytes)
	decodeDurationMs := time.Since(decodeStart).Milliseconds()
	decodeErrStr := ""
	if err != nil {
		decodeErrStr = err.Error()
	}
	rawStr := "base64:" + base64.StdEncoding.EncodeToString(replyBytes)
	return &RunRes{
		Status:             200,
		GrpcStatus:         int(codes.OK),
		Headers:            map[string]string{"Content-Type": "application/grpc"},
		Decoded:            decoded,
		Raw:                rawStr,
		DecodeError:        decodeErrStr,
		NetworkDurationMs:  networkDurationMs,
		EncodeDurationMs:   encodeDurationMs,
		DecodeDurationMs:   decodeDurationMs,
		RequestBodyBytes:   requestBodyBytes,
		RequestHeaderBytes: int64(len(methodName) + 32),
	}, nil
}

func grpcErrorRunRes(st *status.Status, networkDurationMs, encodeDurationMs, requestBodyBytes int64) *RunRes {
	return &RunRes{
		Status:            int(grpcCodeToHTTP(st.Code())),
		GrpcStatus:        int(st.Code()),
		GrpcMessage:       st.Message(),
		Headers:           map[string]string{"Content-Type": "application/grpc"},
		NetworkDurationMs: networkDurationMs,
		EncodeDurationMs:  encodeDurationMs,
		RequestBodyBytes:  requestBodyBytes,
	}
}

// runServerStreaming executes a server-streaming gRPC call.
// It collects all response messages from the stream and returns them as a JSON array.
func (s *Service) runServerStreaming(
	ctx context.Context,
	conn *grpc.ClientConn,
	methodName string,
	reqMsg *dynamicpb.Message,
	respDesc protoreflect.MessageDescriptor,
	req *RunReq,
	encodeDurationMs int64,
	requestBodyBytes int64,
	networkStart time.Time,
) (*RunRes, error) {
	// Create a streaming call descriptor
	streamDesc := &grpc.StreamDesc{
		StreamName:    methodName,
		ServerStreams:  true,
		ClientStreams:  false,
	}

	stream, err := conn.NewStream(ctx, streamDesc, methodName)
	if err != nil {
		st, ok := status.FromError(err)
		if !ok {
			return nil, fmt.Errorf("gRPC stream creation failed: %w", err)
		}
		return grpcErrorRunRes(st, time.Since(networkStart).Milliseconds(), encodeDurationMs, requestBodyBytes), nil
	}

	// Send the request message
	if err := stream.SendMsg(reqMsg); err != nil {
		st, ok := status.FromError(err)
		if !ok {
			return nil, fmt.Errorf("gRPC send failed: %w", err)
		}
		return grpcErrorRunRes(st, time.Since(networkStart).Milliseconds(), encodeDurationMs, requestBodyBytes), nil
	}

	// Close the send side (we only send one message for server-streaming)
	if err := stream.CloseSend(); err != nil {
		st, ok := status.FromError(err)
		if !ok {
			return nil, fmt.Errorf("gRPC CloseSend failed: %w", err)
		}
		return grpcErrorRunRes(st, time.Since(networkStart).Milliseconds(), encodeDurationMs, requestBodyBytes), nil
	}

	// Receive all streamed messages
	var decodedMessages []json.RawMessage
	var rawBytes []byte
	decodeStart := time.Now()

	for {
		replyMsg := dynamicpb.NewMessage(respDesc)
		err := stream.RecvMsg(replyMsg)
		if err == io.EOF {
			break
		}
		if err != nil {
			st, ok := status.FromError(err)
			if !ok {
				return nil, fmt.Errorf("gRPC recv failed: %w", err)
			}
			networkDurationMs := time.Since(networkStart).Milliseconds()

			// If we received some messages before the error, return them with the error
			if len(decodedMessages) > 0 {
				combined, _ := json.MarshalIndent(decodedMessages, "", "  ")
				return &RunRes{
					Status:            grpcCodeToHTTP(st.Code()),
					GrpcStatus:        int(st.Code()),
					GrpcMessage:       st.Message(),
					Headers:           map[string]string{"Content-Type": "application/grpc"},
					Decoded:           string(combined),
					DecodeError:       fmt.Sprintf("stream ended with error: %s", st.Message()),
					NetworkDurationMs: networkDurationMs,
					EncodeDurationMs:  encodeDurationMs,
					DecodeDurationMs:  time.Since(decodeStart).Milliseconds(),
					RequestBodyBytes:  requestBodyBytes,
				}, nil
			}

			return grpcErrorRunRes(st, networkDurationMs, encodeDurationMs, requestBodyBytes), nil
		}

		// Marshal reply to protobuf bytes, then decode to JSON
		replyBytes, marshalErr := proto.Marshal(replyMsg)
		if marshalErr != nil {
			continue
		}
		rawBytes = append(rawBytes, replyBytes...)

		decoded, decErr := s.decodeProtobufResponse(req.ResponseType, replyBytes)
		if decErr != nil {
			continue
		}
		decodedMessages = append(decodedMessages, json.RawMessage(decoded))
	}

	networkDurationMs := time.Since(networkStart).Milliseconds()
	decodeDurationMs := time.Since(decodeStart).Milliseconds()

	// Combine all decoded messages into a JSON array
	var combinedDecoded string
	if len(decodedMessages) > 0 {
		combined, err := json.MarshalIndent(decodedMessages, "", "  ")
		if err != nil {
			combinedDecoded = fmt.Sprintf("[%s]", strings.Join(func() []string {
				ss := make([]string, len(decodedMessages))
				for i, m := range decodedMessages {
					ss[i] = string(m)
				}
				return ss
			}(), ","))
		} else {
			combinedDecoded = string(combined)
		}
	}

	rawStr := "base64:" + base64.StdEncoding.EncodeToString(rawBytes)
	return &RunRes{
		Status:             200,
		GrpcStatus:         int(codes.OK),
		Headers:            map[string]string{"Content-Type": "application/grpc"},
		Decoded:            combinedDecoded,
		Raw:                rawStr,
		NetworkDurationMs:  networkDurationMs,
		EncodeDurationMs:   encodeDurationMs,
		DecodeDurationMs:   decodeDurationMs,
		RequestBodyBytes:     requestBodyBytes,
		RequestHeaderBytes: int64(len(methodName) + 32),
	}, nil
}

func grpcCodeToHTTP(c codes.Code) int {
	switch c {
	case codes.OK:
		return 200
	case codes.Canceled:
		return 499
	case codes.InvalidArgument, codes.FailedPrecondition, codes.OutOfRange:
		return 400
	case codes.Unauthenticated:
		return 401
	case codes.PermissionDenied:
		return 403
	case codes.NotFound:
		return 404
	case codes.AlreadyExists, codes.Aborted:
		return 409
	case codes.ResourceExhausted:
		return 429
	case codes.Unimplemented:
		return 501
	case codes.Unavailable:
		return 503
	case codes.DeadlineExceeded:
		return 504
	default:
		return 500
	}
}
