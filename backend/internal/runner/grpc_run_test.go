package runner

import (
	"testing"

	"google.golang.org/grpc/codes"
)

func TestGrpcCodeToHTTP(t *testing.T) {
	tests := []struct {
		code codes.Code
		want int
	}{
		{codes.OK, 200},
		{codes.Canceled, 499},
		{codes.Unknown, 500},
		{codes.InvalidArgument, 400},
		{codes.DeadlineExceeded, 504},
		{codes.NotFound, 404},
		{codes.AlreadyExists, 409},
		{codes.PermissionDenied, 403},
		{codes.ResourceExhausted, 429},
		{codes.FailedPrecondition, 400},
		{codes.Aborted, 409},
		{codes.OutOfRange, 400},
		{codes.Unimplemented, 501},
		{codes.Internal, 500},
		{codes.Unavailable, 503},
		{codes.DataLoss, 500},
		{codes.Unauthenticated, 401},
		{codes.Code(99), 500},
	}
	for _, tt := range tests {
		if got := grpcCodeToHTTP(tt.code); got != tt.want {
			t.Errorf("grpcCodeToHTTP(%v) = %d, want %d", tt.code, got, tt.want)
		}
	}
}
