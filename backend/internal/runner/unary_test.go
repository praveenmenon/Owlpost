package runner

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/registry"
	"github.com/praveenmenon/Owlpost/backend/internal/types"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

const secretCanary = "owlpost-canary-s3cret-value-9f3a"

const demoProto = `
syntax = "proto3";
package demo.v1;
message GetUserRequest { string id = 1; }
message GetUserResponse { string id = 1; string name = 2; }
service UserService {
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}
`

type unaryHook func(ctx context.Context, req proto.Message) (proto.Message, error)

func registerDemo(t *testing.T) (*registry.Service, protoreflect.MethodDescriptor) {
	t.Helper()
	reg := registry.NewService()
	reg.SetLogger(zerolog.Nop())
	if err := reg.RegisterFromVirtualFS(map[string][]byte{"demo.proto": []byte(demoProto)}); err != nil {
		t.Fatalf("register proto: %v", err)
	}
	md, err := reg.GetMethodDescriptor("demo.v1.UserService/GetUser")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	return reg, md
}

func demoRequest(t *testing.T, md protoreflect.MethodDescriptor, id string) *dynamicpb.Message {
	t.Helper()
	msg := dynamicpb.NewMessage(md.Input())
	field := md.Input().Fields().ByName("id")
	if field == nil {
		t.Fatal("missing id field")
	}
	msg.Set(field, protoreflect.ValueOfString(id))
	return msg
}

func startUnaryServer(t *testing.T, md protoreflect.MethodDescriptor, hook unaryHook, serverOpt grpc.ServerOption) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	var opts []grpc.ServerOption
	if serverOpt != nil {
		opts = append(opts, serverOpt)
	}
	srv := grpc.NewServer(opts...)
	parent, ok := md.Parent().(protoreflect.ServiceDescriptor)
	if !ok {
		t.Fatal("method has no service parent")
	}
	srv.RegisterService(&grpc.ServiceDesc{
		ServiceName: string(parent.FullName()),
		HandlerType: (*any)(nil),
		Methods: []grpc.MethodDesc{{
			MethodName: string(md.Name()),
			Handler: func(_ any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				in := dynamicpb.NewMessage(md.Input())
				if err := dec(in); err != nil {
					return nil, err
				}
				if interceptor == nil {
					return hook(ctx, in)
				}
				info := &grpc.UnaryServerInfo{FullMethod: "/" + string(parent.FullName()) + "/" + string(md.Name())}
				return interceptor(ctx, in, info, func(ctx context.Context, req any) (any, error) {
					msg, ok := req.(proto.Message)
					if !ok {
						return nil, status.Errorf(codes.Internal, "unexpected request type")
					}
					return hook(ctx, msg)
				})
			},
		}},
	}, nil)
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(srv.GracefulStop)
	return lis.Addr().String()
}

func echoUser(md protoreflect.MethodDescriptor) unaryHook {
	return func(_ context.Context, req proto.Message) (proto.Message, error) {
		idField := req.ProtoReflect().Descriptor().Fields().ByName("id")
		id := req.ProtoReflect().Get(idField).String()
		resp := dynamicpb.NewMessage(md.Output())
		resp.Set(md.Output().Fields().ByName("id"), protoreflect.ValueOfString(id))
		resp.Set(md.Output().Fields().ByName("name"), protoreflect.ValueOfString("ada"))
		return resp, nil
	}
}

func TestParseGRPCEndpoint(t *testing.T) {
	tests := []struct {
		in     string
		target string
		scheme string
	}{
		{"localhost:50051", "localhost:50051", "http"},
		{"http://localhost:50051", "localhost:50051", "http"},
		{"https://orders.example:443", "orders.example:443", "https"},
		{"  127.0.0.1:9  ", "127.0.0.1:9", "http"},
	}
	for _, tt := range tests {
		target, scheme, err := parseGRPCEndpoint(tt.in)
		if err != nil {
			t.Errorf("parseGRPCEndpoint(%q): %v", tt.in, err)
			continue
		}
		if target != tt.target || scheme != tt.scheme {
			t.Errorf("parseGRPCEndpoint(%q) = %q, %q; want %q, %q", tt.in, target, scheme, tt.target, tt.scheme)
		}
	}
	if _, _, err := parseGRPCEndpoint(""); err == nil {
		t.Fatal("expected error for empty URL")
	}
}

func testCtx(t *testing.T) (context.Context, context.CancelFunc) {
	t.Helper()
	return context.WithTimeout(context.Background(), 5*time.Second)
}

func TestRunUnary_MessageAndMetadata(t *testing.T) {
	reg, md := registerDemo(t)
	var gotMD metadata.MD
	var gotID string
	addr := startUnaryServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		gotMD, _ = metadata.FromIncomingContext(ctx)
		idField := req.ProtoReflect().Descriptor().Fields().ByName("id")
		gotID = req.ProtoReflect().Get(idField).String()
		return echoUser(md)(ctx, req)
	}, nil)

	var logBuf bytes.Buffer
	svc := NewService(reg)
	svc.SetLogger(zerolog.New(&logBuf).Level(zerolog.DebugLevel))

	ctx, cancel := testCtx(t)
	defer cancel()
	result, err := svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
		Metadata:     map[string]string{"Authorization": "Bearer " + secretCanary, "x-request-id": "req-1"},
	})
	if err != nil {
		t.Fatalf("RunUnary: %v", err)
	}
	if result.Status != codes.OK {
		t.Fatalf("status=%v %q", result.Status, result.StatusMessage)
	}
	if gotID != "user-1" {
		t.Errorf("server got id %q, want user-1", gotID)
	}
	if got := gotMD.Get("authorization"); len(got) != 1 || got[0] != "Bearer "+secretCanary {
		t.Errorf("server metadata authorization=%v", gotMD.Get("authorization"))
	}
	if got := gotMD.Get("x-request-id"); len(got) != 1 || got[0] != "req-1" {
		t.Errorf("server metadata x-request-id=%v", gotMD.Get("x-request-id"))
	}
	name := result.Response.ProtoReflect().Get(md.Output().Fields().ByName("name")).String()
	if name != "ada" {
		t.Errorf("response name=%q, want ada", name)
	}
	if logs := logBuf.String(); strings.Contains(logs, secretCanary) {
		t.Errorf("RunUnary logs leaked canary: %s", logs)
	}
}

func TestRun_DoesNotForwardMetadata(t *testing.T) {
	reg, md := registerDemo(t)
	var gotMD metadata.MD
	addr := startUnaryServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		gotMD, _ = metadata.FromIncomingContext(ctx)
		return echoUser(md)(ctx, req)
	}, nil)

	svc := NewService(reg)
	svc.SetLogger(zerolog.Nop())
	res, err := svc.Run(&RunReq{
		RequestId:      "rpc::demo.v1.UserService/GetUser",
		URL:            addr,
		ProtoMessage:   "demo.v1.GetUserRequest",
		ResponseType:   "demo.v1.GetUserResponse",
		Headers:        map[string]string{"authorization": "Bearer " + secretCanary},
		Body:           []types.BodyField{{Path: "id", Value: "user-1"}},
		TimeoutSeconds: 5,
	})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if res.GrpcStatus != int(codes.OK) {
		t.Fatalf("grpcStatus=%d message=%q", res.GrpcStatus, res.GrpcMessage)
	}
	if got := gotMD.Get("authorization"); len(got) != 0 {
		t.Fatalf("Run must not forward headers as gRPC metadata, got %v", got)
	}
}

func TestRunUnary_ExpectedStatus(t *testing.T) {
	reg, md := registerDemo(t)
	addr := startUnaryServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		return nil, status.Error(codes.NotFound, "missing user")
	}, nil)
	svc := NewService(reg)
	svc.SetLogger(zerolog.Nop())
	ctx, cancel := testCtx(t)
	defer cancel()
	result, err := svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "missing"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
	})
	if err != nil {
		t.Fatalf("RunUnary: %v", err)
	}
	if result.Status != codes.NotFound {
		t.Fatalf("status=%v, want NOT_FOUND", result.Status)
	}
	if result.StatusMessage != "missing user" {
		t.Errorf("message=%q", result.StatusMessage)
	}
}

func TestRunUnary_Timeout(t *testing.T) {
	reg, md := registerDemo(t)
	addr := startUnaryServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		select {
		case <-time.After(2 * time.Second):
			return echoUser(md)(ctx, req)
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}, nil)
	svc := NewService(reg)
	svc.SetLogger(zerolog.Nop())
	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Millisecond)
	defer cancel()
	result, err := svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
	})
	if err != nil {
		t.Fatalf("RunUnary: %v", err)
	}
	if result.Status != codes.DeadlineExceeded {
		t.Fatalf("status=%v (%q), want DEADLINE_EXCEEDED", result.Status, result.StatusMessage)
	}
}

func TestRunUnary_Cancel(t *testing.T) {
	reg, md := registerDemo(t)
	started := make(chan struct{})
	addr := startUnaryServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	}, nil)
	svc := NewService(reg)
	svc.SetLogger(zerolog.Nop())
	parent, stop := testCtx(t)
	defer stop()
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	go func() {
		<-started
		cancel()
	}()
	result, err := svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
	})
	if err != nil {
		t.Fatalf("RunUnary: %v", err)
	}
	if result.Status != codes.Canceled {
		t.Fatalf("status=%v (%q), want CANCELED", result.Status, result.StatusMessage)
	}
}

func TestRunUnary_CustomCA(t *testing.T) {
	reg, md := registerDemo(t)
	serverTLS, caPEM := testServerTLS(t)
	addr := startUnaryServer(t, md, echoUser(md), grpc.Creds(credentials.NewTLS(serverTLS)))
	svc := NewService(reg)
	svc.SetLogger(zerolog.Nop())

	ctx, cancel := testCtx(t)
	defer cancel()
	ok, err := svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
		TLS:          TLSSettings{Enabled: true, CACertPEM: caPEM},
	})
	if err != nil {
		t.Fatalf("RunUnary with custom CA: %v", err)
	}
	if ok.Status != codes.OK {
		t.Fatalf("status=%v %q", ok.Status, ok.StatusMessage)
	}

	_, err = svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
		TLS:          TLSSettings{Enabled: true},
	})
	if err == nil {
		t.Fatal("expected TLS verification failure without custom CA")
	}
	if strings.Contains(err.Error(), secretCanary) {
		t.Errorf("dial error leaked canary: %v", err)
	}
}

func TestRunUnary_SecretCanaryNotInErrorsOrLogs(t *testing.T) {
	reg, md := registerDemo(t)
	addr := startUnaryServer(t, md, func(ctx context.Context, req proto.Message) (proto.Message, error) {
		return nil, status.Error(codes.Internal, "echo "+secretCanary)
	}, nil)

	var logBuf bytes.Buffer
	svc := NewService(reg)
	svc.SetLogger(zerolog.New(&logBuf).Level(zerolog.DebugLevel))

	ctx, cancel := testCtx(t)
	defer cancel()
	result, err := svc.RunUnary(ctx, UnaryCall{
		Target:       addr,
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, secretCanary),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
		Metadata:     map[string]string{"authorization": "Bearer " + secretCanary},
	})
	if err != nil {
		if strings.Contains(err.Error(), secretCanary) {
			t.Fatalf("error leaked canary: %v", err)
		}
		t.Fatalf("RunUnary: %v", err)
	}
	if logs := logBuf.String(); strings.Contains(logs, secretCanary) {
		t.Errorf("logs leaked canary: %s", logs)
	}
	if result.Status != codes.Internal {
		t.Fatalf("status=%v, want INTERNAL", result.Status)
	}
	// StatusMessage is result data for the CLI to hide; the runner must still
	// not put that value into logs or returned errors.
}

func TestRunUnary_RedactsMetadataInDialError(t *testing.T) {
	reg, md := registerDemo(t)
	svc := NewService(reg)
	svc.SetLogger(zerolog.Nop())
	ctx, cancel := testCtx(t)
	defer cancel()
	_, err := svc.RunUnary(ctx, UnaryCall{
		Target:       "127.0.0.1:1",
		FullMethod:   "demo.v1.UserService/GetUser",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
		Metadata:     map[string]string{"authorization": secretCanary},
		TLS:          TLSSettings{Enabled: true, CACertPEM: []byte("-----BEGIN CERTIFICATE-----\n" + secretCanary + "\n-----END CERTIFICATE-----\n")},
	})
	if err == nil {
		t.Fatal("expected error")
	}
	if strings.Contains(err.Error(), secretCanary) {
		t.Fatalf("error leaked canary: %v", err)
	}
}

func TestRunUnary_Validation(t *testing.T) {
	reg, md := registerDemo(t)
	svc := NewService(reg)
	ctx, cancel := testCtx(t)
	defer cancel()
	_, err := svc.RunUnary(ctx, UnaryCall{
		Target:       "127.0.0.1:9",
		FullMethod:   "not-a-method",
		Request:      demoRequest(t, md, "user-1"),
		RequestDesc:  md.Input(),
		ResponseDesc: md.Output(),
	})
	if err == nil {
		t.Fatal("expected invalid method error")
	}
	_, err = svc.RunUnary(nil, UnaryCall{Target: "127.0.0.1:9", FullMethod: "demo.v1.UserService/GetUser"})
	if err == nil {
		t.Fatal("expected nil context error")
	}
}

func TestGrpcTransportCredentials_InvalidPEM(t *testing.T) {
	pemBytes := []byte("-----BEGIN CERTIFICATE-----\n" + secretCanary + "\n-----END CERTIFICATE-----\n")
	_, err := grpcTransportCredentials(true, pemBytes)
	if err == nil {
		t.Fatal("expected parse error")
	}
	if strings.Contains(err.Error(), secretCanary) {
		t.Fatalf("CA bytes leaked in error: %v", err)
	}
	if _, err := grpcTransportCredentials(false, pemBytes); err == nil {
		t.Fatal("expected error when CA is set without TLS")
	}
}

func TestMaskValues(t *testing.T) {
	got := maskValues("Bearer "+secretCanary+" failed", []string{secretCanary})
	if strings.Contains(got, secretCanary) {
		t.Errorf("maskValues leaked canary: %s", got)
	}
	if !strings.Contains(got, "***") {
		t.Errorf("maskValues = %q, want redacted marker", got)
	}
}

func testServerTLS(t *testing.T) (*tls.Config, []byte) {
	t.Helper()
	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	caTmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "owlpost-test-ca"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(24 * time.Hour),
		IsCA:                  true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
		BasicConstraintsValid: true,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTmpl, caTmpl, &caKey.PublicKey, caKey)
	if err != nil {
		t.Fatal(err)
	}
	caCert, err := x509.ParseCertificate(caDER)
	if err != nil {
		t.Fatal(err)
	}

	srvKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	srvTmpl := &x509.Certificate{
		SerialNumber: big.NewInt(2),
		Subject:      pkix.Name{CommonName: "127.0.0.1"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{net.ParseIP("127.0.0.1")},
	}
	srvDER, err := x509.CreateCertificate(rand.Reader, srvTmpl, caCert, &srvKey.PublicKey, caKey)
	if err != nil {
		t.Fatal(err)
	}
	cert := tls.Certificate{
		Certificate: [][]byte{srvDER},
		PrivateKey:  srvKey,
	}
	caPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER})
	return &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}, caPEM
}
