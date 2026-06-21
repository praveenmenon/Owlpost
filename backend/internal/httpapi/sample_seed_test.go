package httpapi

import "testing"

func TestDemoProtoIsKnownStaleStock(t *testing.T) {
	t.Parallel()

	t.Run("current template is not stale", func(t *testing.T) {
		t.Parallel()
		if demoProtoIsKnownStaleStock(demoProtoContent) {
			t.Fatal("expected current demo proto content to be fresh")
		}
	})

	t.Run("defective GetUser signature is stale", func(t *testing.T) {
		t.Parallel()
		defective := demoProtoContent + "\n// patched\nrpc GetUser(CreateUserRequest) returns (GetUserResponse);"
		if !demoProtoIsKnownStaleStock(defective) {
			t.Fatal("expected defective GetUser(CreateUserRequest) template to be stale")
		}
	})

	t.Run("pre-ErrorResponse stock template is stale", func(t *testing.T) {
		t.Parallel()
		preError := `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
}

message CreateUserRequest {
  string name = 1;
}
`
		if !demoProtoIsKnownStaleStock(preError) {
			t.Fatal("expected pre-ErrorResponse stock template to be stale")
		}
	})

	t.Run("user edit removing streaming RPC is not stale", func(t *testing.T) {
		t.Parallel()
		userEdited := `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}

message CreateUserRequest {
  string name = 1;
}

message GetUserRequest {
  string id = 1;
}

message ErrorResponse {
  string code = 1;
  string message = 2;
}
`
		if demoProtoIsKnownStaleStock(userEdited) {
			t.Fatal("expected user-edited proto without streaming RPC to be preserved")
		}
	})

	t.Run("unrelated custom proto is not stale", func(t *testing.T) {
		t.Parallel()
		custom := `syntax = "proto3";
package myapp.v1;

message Widget {
  string id = 1;
}
`
		if demoProtoIsKnownStaleStock(custom) {
			t.Fatal("expected unrelated custom proto to be preserved")
		}
	})
}
