package runner

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net/url"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/protobuf/proto"
)

// parseGRPCEndpoint returns the dial target (host:port) and URL scheme for a
// gRPC address. A missing scheme is treated as http:// (plaintext), matching
// existing Run/runGrpc behavior.
func parseGRPCEndpoint(raw string) (target, scheme string, err error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", "", fmt.Errorf("RPC server URL is empty")
	}
	if !strings.Contains(raw, "://") {
		raw = "http://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", "", fmt.Errorf("invalid RPC server URL: %w", err)
	}
	if u.Host == "" {
		return "", "", fmt.Errorf("RPC server URL has no host (e.g. localhost:50051)")
	}
	return u.Host, u.Scheme, nil
}

// grpcTransportCredentials builds client transport credentials.
// When useTLS is false, caCertPEM must be empty. A custom CA is appended to
// the system pool; certificate verification is never skipped.
func grpcTransportCredentials(useTLS bool, caCertPEM []byte) (credentials.TransportCredentials, error) {
	if !useTLS {
		if len(caCertPEM) > 0 {
			return nil, fmt.Errorf("CA certificate is set but TLS is disabled")
		}
		return insecure.NewCredentials(), nil
	}
	cfg := &tls.Config{}
	if len(caCertPEM) > 0 {
		pool, err := x509.SystemCertPool()
		if err != nil || pool == nil {
			pool = x509.NewCertPool()
		}
		if !pool.AppendCertsFromPEM(caCertPEM) {
			return nil, fmt.Errorf("failed to parse CA certificate")
		}
		cfg.RootCAs = pool
		cfg.MinVersion = tls.VersionTLS12
	}
	return credentials.NewTLS(cfg), nil
}

func dialGRPC(ctx context.Context, target string, creds credentials.TransportCredentials, connectTimeout time.Duration) (*grpc.ClientConn, error) {
	if connectTimeout <= 0 {
		connectTimeout = time.Duration(DefaultGrpcConnectTimeoutSec) * time.Second
	}
	connectCtx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()
	return grpc.DialContext(
		connectCtx,
		target,
		grpc.WithTransportCredentials(creds),
		grpc.WithBlock(),
	)
}

func invokeUnary(ctx context.Context, conn *grpc.ClientConn, methodName string, req, resp proto.Message, opts ...grpc.CallOption) error {
	return conn.Invoke(ctx, methodName, req, resp, opts...)
}

func grpcMethodPath(fullMethod string) string {
	return "/" + strings.TrimPrefix(strings.TrimSpace(fullMethod), "/")
}
