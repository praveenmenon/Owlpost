package registry

import (
	"strings"
	"testing"
)

func TestParseRPCName(t *testing.T) {
	tests := []struct {
		in      string
		service string
		method  string
		ok      bool
	}{
		{"orders.v1.OrderService/CreateOrder", "orders.v1.OrderService", "CreateOrder", true},
		{"/orders.v1.OrderService/CreateOrder", "orders.v1.OrderService", "CreateOrder", true},
		{"Greeter/SayHello", "Greeter", "SayHello", true},
		{"  Greeter/SayHello  ", "Greeter", "SayHello", true},
		{"", "", "", false},
		{"/", "", "", false},
		{"CreateOrder", "", "", false},
		{"orders.v1.OrderService/", "", "", false},
		{"/CreateOrder", "", "", false},
		{"a/b/c", "", "", false},
	}
	for _, tt := range tests {
		service, method, err := ParseRPCName(tt.in)
		if tt.ok {
			if err != nil {
				t.Errorf("ParseRPCName(%q): %v", tt.in, err)
				continue
			}
			if service != tt.service || method != tt.method {
				t.Errorf("ParseRPCName(%q) = %q, %q; want %q, %q", tt.in, service, method, tt.service, tt.method)
			}
			continue
		}
		if err == nil {
			t.Errorf("ParseRPCName(%q): expected error", tt.in)
		}
	}
}

func TestGetMethodDescriptor_NoPackage(t *testing.T) {
	svc := NewService()
	err := svc.RegisterFromVirtualFS(map[string][]byte{
		"greeter.proto": []byte(`
syntax = "proto3";
message HelloRequest { string name = 1; }
message HelloReply { string message = 1; }
service Greeter {
  rpc SayHello(HelloRequest) returns (HelloReply);
}
`),
	})
	if err != nil {
		t.Fatalf("RegisterFromVirtualFS: %v", err)
	}

	md, err := svc.GetMethodDescriptor("Greeter/SayHello")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	if RPCName(md) != "Greeter/SayHello" {
		t.Errorf("RPCName = %q, want Greeter/SayHello", RPCName(md))
	}
	if string(md.Input().FullName()) != "HelloRequest" {
		t.Errorf("input = %s, want HelloRequest", md.Input().FullName())
	}
	if string(md.Output().FullName()) != "HelloReply" {
		t.Errorf("output = %s, want HelloReply", md.Output().FullName())
	}

	if _, err := svc.GetMethodDescriptor("default.Greeter/SayHello"); err == nil {
		t.Fatal("packageless lookup must use the real name, not default. prefix")
	}

	methods, err := svc.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods: %v", err)
	}
	found := false
	for _, m := range methods {
		if m.FullMethod == "default.Greeter/SayHello" {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("ListRPCMethods should still prefix packageless services with default., got %+v", methods)
	}

	if _, err := svc.GetMessageDescriptor("default.HelloRequest"); err != nil {
		t.Fatalf("GetMessageDescriptor(default.HelloRequest) should still work: %v", err)
	}
}

func TestGetMethodDescriptor_NestedRequestType(t *testing.T) {
	svc := NewService()
	err := svc.RegisterFromVirtualFS(map[string][]byte{
		"nested.proto": []byte(`
syntax = "proto3";
package nest.v1;
message Wrapper {
  message Inner {
    string id = 1;
  }
}
message Reply { string id = 1; }
service NestService {
  rpc Echo(Wrapper.Inner) returns (Reply);
}
`),
	})
	if err != nil {
		t.Fatalf("RegisterFromVirtualFS: %v", err)
	}

	md, err := svc.GetMethodDescriptor("nest.v1.NestService/Echo")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	if string(md.Input().FullName()) != "nest.v1.Wrapper.Inner" {
		t.Errorf("input = %s, want nest.v1.Wrapper.Inner", md.Input().FullName())
	}
	if string(md.Output().FullName()) != "nest.v1.Reply" {
		t.Errorf("output = %s, want nest.v1.Reply", md.Output().FullName())
	}

	if _, err := svc.GetMessageDescriptor("nest.v1.Wrapper.Inner"); err == nil {
		t.Fatal("GetMessageDescriptor still only finds top-level messages; nested types come from the method descriptor")
	}
}

func TestGetMethodDescriptor_GoogleProtobufEmpty(t *testing.T) {
	svc := NewService()
	err := svc.RegisterFromVirtualFS(map[string][]byte{
		"health.proto": []byte(`
syntax = "proto3";
package health.v1;
import "google/protobuf/empty.proto";
service Health {
  rpc Ping(google.protobuf.Empty) returns (google.protobuf.Empty);
}
`),
	})
	if err != nil {
		t.Fatalf("RegisterFromVirtualFS: %v", err)
	}

	md, err := svc.GetMethodDescriptor("/health.v1.Health/Ping")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	if string(md.Input().FullName()) != "google.protobuf.Empty" {
		t.Errorf("input = %s, want google.protobuf.Empty", md.Input().FullName())
	}
	if string(md.Output().FullName()) != "google.protobuf.Empty" {
		t.Errorf("output = %s, want google.protobuf.Empty", md.Output().FullName())
	}
	if md.IsStreamingClient() || md.IsStreamingServer() {
		t.Error("Ping should be unary")
	}
}

func TestGetMethodDescriptor_GoogleImport(t *testing.T) {
	svc := NewService()
	err := svc.RegisterFromVirtualFS(map[string][]byte{
		"google/rpc/status.proto": []byte(`
syntax = "proto3";
package google.rpc;
message Status {
  int32 code = 1;
  string message = 2;
}
`),
		"shop.proto": []byte(`
syntax = "proto3";
package shop.v1;
import "google/rpc/status.proto";
message CheckRequest { google.rpc.Status status = 1; }
message CheckReply { google.rpc.Status status = 1; }
service Shop {
  rpc Check(CheckRequest) returns (CheckReply);
}
`),
	})
	if err != nil {
		t.Fatalf("RegisterFromVirtualFS with google/ import: %v", err)
	}

	md, err := svc.GetMethodDescriptor("shop.v1.Shop/Check")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	if string(md.Input().FullName()) != "shop.v1.CheckRequest" {
		t.Errorf("input = %s, want shop.v1.CheckRequest", md.Input().FullName())
	}
	statusField := md.Input().Fields().ByName("status")
	if statusField == nil || statusField.Message() == nil {
		t.Fatal("expected status field on CheckRequest")
	}
	if string(statusField.Message().FullName()) != "google.rpc.Status" {
		t.Errorf("status type = %s, want google.rpc.Status", statusField.Message().FullName())
	}

	types, err := svc.ListMessageTypes()
	if err != nil {
		t.Fatalf("ListMessageTypes: %v", err)
	}
	for _, tp := range types {
		if tp == "google.rpc.Status" {
			t.Fatal("ListMessageTypes should not surface google/ import messages")
		}
	}

	methods, err := svc.ListRPCMethods()
	if err != nil {
		t.Fatalf("ListRPCMethods: %v", err)
	}
	if len(methods) != 1 || methods[0].FullMethod != "shop.v1.Shop/Check" {
		t.Fatalf("ListRPCMethods should still list only the user service, got %+v", methods)
	}
}

func TestGetMethodDescriptor_NotFound(t *testing.T) {
	svc := NewService()
	if err := svc.RegisterFromVirtualFS(map[string][]byte{
		"svc.proto": []byte(`syntax = "proto3"; package demo; message Req {} message Resp {} service Svc { rpc Do(Req) returns (Resp); }`),
	}); err != nil {
		t.Fatalf("RegisterFromVirtualFS: %v", err)
	}
	_, err := svc.GetMethodDescriptor("demo.Svc/Missing")
	if err == nil {
		t.Fatal("expected error for missing method")
	}
	if !strings.Contains(err.Error(), "demo.Svc/Missing") {
		t.Errorf("error should name the method, got %v", err)
	}
}

func TestGetMethodDescriptor_IncludePathDependency(t *testing.T) {
	svc := NewService()
	mainDir := t.TempDir()
	includeDir := t.TempDir()
	writeProto(t, includeDir, "dep.proto", `
syntax = "proto3";
package dep;
message PingRequest { string name = 1; }
message PingReply { string name = 1; }
`)
	writeProto(t, mainDir, "main.proto", `
syntax = "proto3";
package main;
import "dep.proto";
service Main {
  rpc Ping(dep.PingRequest) returns (dep.PingReply);
}
`)
	if err := svc.RegisterRoot(mainDir, []string{includeDir}); err != nil {
		t.Fatalf("RegisterRoot: %v", err)
	}
	md, err := svc.GetMethodDescriptor("main.Main/Ping")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	if string(md.Input().FullName()) != "dep.PingRequest" {
		t.Errorf("input = %s, want dep.PingRequest", md.Input().FullName())
	}
}
