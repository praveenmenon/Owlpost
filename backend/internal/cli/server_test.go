package cli

import (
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
	"sync/atomic"
	"testing"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/fixture"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

type unaryHook func(ctx context.Context, req proto.Message) (proto.Message, error)

func startTestServer(t *testing.T, md protoreflect.MethodDescriptor, hook unaryHook, serverOpt grpc.ServerOption) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var opts []grpc.ServerOption
	if serverOpt != nil {
		opts = append(opts, serverOpt)
	}
	srv := grpc.NewServer(opts...)
	parent, ok := md.Parent().(protoreflect.ServiceDescriptor)
	if !ok {
		t.Fatal("no service parent")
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
						return nil, status.Error(codes.Internal, "bad type")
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

func echoGetUser(md protoreflect.MethodDescriptor) unaryHook {
	return func(_ context.Context, req proto.Message) (proto.Message, error) {
		idField := req.ProtoReflect().Descriptor().Fields().ByName("user_id")
		id := req.ProtoReflect().Get(idField).String()
		resp := dynamicpb.NewMessage(md.Output())
		resp.Set(md.Output().Fields().ByName("user_id"), protoreflect.ValueOfString(id))
		resp.Set(md.Output().Fields().ByName("name"), protoreflect.ValueOfString("ada"))
		return resp, nil
	}
}

func methodFromDisk(t *testing.T, protoDir, rpc string) protoreflect.MethodDescriptor {
	t.Helper()
	reg, err := compileRegistry(&fixture.Manifest{Dir: protoDir, ProtoPaths: []string{"."}})
	if err != nil {
		t.Fatal(err)
	}
	md, err := reg.GetMethodDescriptor(rpc)
	if err != nil {
		t.Fatal(err)
	}
	return md
}

func startGetUserServer(t *testing.T, protoDir string, hook unaryHook, opt grpc.ServerOption) (addr string, calls *atomic.Int32) {
	t.Helper()
	calls = &atomic.Int32{}
	md := methodFromDisk(t, protoDir, demoGetUserRPC)
	wrapped := func(ctx context.Context, req proto.Message) (proto.Message, error) {
		calls.Add(1)
		if hook == nil {
			return echoGetUser(md)(ctx, req)
		}
		return hook(ctx, req)
	}
	addr = startTestServer(t, md, wrapped, opt)
	return addr, calls
}

func testServerTLS(t *testing.T) (*tls.Config, []byte) {
	t.Helper()
	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	caTmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "owlpost-cli-test-ca"},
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
	cert := tls.Certificate{Certificate: [][]byte{srvDER}, PrivateKey: srvKey}
	caPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER})
	return &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12}, caPEM
}

func tlsServerOpt(t *testing.T) (grpc.ServerOption, []byte) {
	t.Helper()
	cfg, pem := testServerTLS(t)
	return grpc.Creds(credentials.NewTLS(cfg)), pem
}

func incomingAuth(ctx context.Context) string {
	md, _ := metadata.FromIncomingContext(ctx)
	vals := md.Get("authorization")
	if len(vals) == 0 {
		return ""
	}
	return vals[0]
}
