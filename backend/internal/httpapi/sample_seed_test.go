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

func TestDemoProtoIsReplaceableStock(t *testing.T) {
	t.Parallel()

	t.Run("current template is not replaceable", func(t *testing.T) {
		t.Parallel()
		if demoProtoIsReplaceableStock(demoProtoContent) {
			t.Fatal("expected current demo proto content to be fresh")
		}
	})

	t.Run("known stale stock is replaceable", func(t *testing.T) {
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
		if !demoProtoIsReplaceableStock(preError) {
			t.Fatal("expected known stale stock demo.v1 proto to be replaceable")
		}
	})

	t.Run("user edit removing streaming RPC is not replaceable", func(t *testing.T) {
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
		if demoProtoIsReplaceableStock(userEdited) {
			t.Fatal("expected user-edited proto without streaming RPC to be preserved on version bump")
		}
	})

	t.Run("HTTP-only demo.v1 customization is not replaceable", func(t *testing.T) {
		t.Parallel()
		httpOnly := `syntax = "proto3";
package demo.v1;

message CreateUserRequest {
  string name = 1;
}

message ErrorResponse {
  string code = 1;
}
`
		if demoProtoIsReplaceableStock(httpOnly) {
			t.Fatal("expected customized HTTP-only demo.v1 proto to be preserved on version bump")
		}
	})

	t.Run("custom package is not replaceable", func(t *testing.T) {
		t.Parallel()
		custom := `syntax = "proto3";
package myapp.v1;

message Widget {
  string id = 1;
}
`
		if demoProtoIsReplaceableStock(custom) {
			t.Fatal("expected unrelated custom proto to be preserved")
		}
	})

	t.Run("proto with streaming RPCs is not replaceable", func(t *testing.T) {
		t.Parallel()
		if demoProtoIsReplaceableStock(demoProtoContent) {
			t.Fatal("expected current streaming template to be non-replaceable")
		}
	})
}
