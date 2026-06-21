// Auto-synced from backend/internal/httpapi/sample_seed.go demoProtoContent
export const DEMO_PROTO_CONTENT = `syntax = "proto3";

package demo.v1;

import "google/protobuf/timestamp.proto";
import "google/protobuf/duration.proto";

option go_package = "demo/v1;demov1";

enum UserStatus {
  USER_STATUS_UNSPECIFIED = 0;
  USER_STATUS_ACTIVE = 1;
  USER_STATUS_INACTIVE = 2;
  USER_STATUS_SUSPENDED = 3;
  USER_STATUS_DELETED = 4;
}

enum PaymentMethod {
  PAYMENT_METHOD_UNSPECIFIED = 0;
  PAYMENT_METHOD_CREDIT_CARD = 1;
  PAYMENT_METHOD_DEBIT_CARD = 2;
  PAYMENT_METHOD_PAYPAL = 3;
  PAYMENT_METHOD_BANK_TRANSFER = 4;
}

message Address {
  string street = 1;
  string city = 2;
  string state = 3;
  string zip_code = 4;
  string country = 5;
}

message UserProfile {
  // Strings
  string id = 1;
  string first_name = 2;
  string last_name = 3;
  string email = 4;

  // Numerics
  int32 age = 5;
  int64 user_id = 6;
  uint32 score = 7;
  uint64 points = 8;
  sint32 signed_score = 9;
  sint64 signed_points = 10;
  fixed32 fixed_id = 11;
  fixed64 fixed_ts = 12;
  sfixed32 sfixed_value = 13;
  sfixed64 sfixed_large = 14;
  float rating = 15;
  double balance = 16;

  // Booleans
  bool is_active = 17;
  bool is_verified = 18;

  // Bytes (base64 in JSON)
  bytes avatar = 19;
  bytes signature = 20;

  // Enum
  UserStatus status = 21;

  // WKTs
  google.protobuf.Timestamp created_at = 22;
  google.protobuf.Timestamp updated_at = 23;
  google.protobuf.Duration session_duration = 24;

  // Nested
  Address address = 25;

  // Repeated
  repeated string tags = 26;
  repeated int32 scores = 27;
  repeated Address previous_addresses = 28;

  // Maps
  map<string, string> metadata = 29;
  map<string, Address> address_book = 30;

  // Optional (proto3)
  optional string nickname = 31;
  optional int32 optional_age = 32;
}

message PaymentDetails {
  oneof payment_method {
    string credit_card = 1;
    string debit_card = 2;
    string paypal_email = 3;
    string bank_account = 4;
  }

  PaymentMethod method_type = 5;
  double amount = 6;
  google.protobuf.Timestamp payment_date = 7;
}

message CreateUserRequest {
  UserProfile user = 1;
  bool send_welcome_email = 2;
  repeated string roles = 3;
  map<string, string> preferences = 4;
  PaymentDetails payment = 5;

  oneof notification_preference {
    string notification_email = 6;
    string notification_sms = 7;
    string notification_push_token = 8;
  }

  google.protobuf.Timestamp requested_at = 9;
}

message CreateUserResponse {
  string user_id = 1;
  string status = 2;
  UserProfile created_user = 3;
  google.protobuf.Timestamp created_at = 4;
  repeated string warnings = 5;
  map<string, string> metadata = 6;
}

message GetUserRequest {
  string user_id = 1;
}

message GetUserResponse {
  UserProfile user = 1;
  google.protobuf.Timestamp retrieved_at = 2;
  map<string, string> metadata = 3;
}

message UpdateUserRequest {
  string user_id = 1;
  UserProfile updates = 2;
  repeated string fields_to_update = 3;
  map<string, string> additional_data = 4;

  oneof update_type {
    bool full_replace = 5;
    bool partial_update = 6;
  }
}

message UpdateUserResponse {
  UserProfile updated_user = 1;
  google.protobuf.Timestamp updated_at = 2;
  repeated string changed_fields = 3;
  map<string, string> metadata = 4;
}

message ListUsersRequest {
  int32 page_size = 1;
  string page_token = 2;
  UserStatus status_filter = 3;
  repeated string tags_filter = 4;
  map<string, string> query_params = 5;
}

message ListUsersResponse {
  repeated UserProfile users = 1;
  string next_page_token = 2;
  int32 total_count = 3;
  google.protobuf.Timestamp retrieved_at = 4;
  map<string, string> metadata = 5;
}

message ErrorResponse {
  string message = 1;
  string code = 2;
  repeated string details = 3;
  map<string, string> metadata = 4;
}

message BatchCreateUsersResponse {
  int32 created_count = 1;
  repeated string user_ids = 2;
  map<string, string> metadata = 3;
}

message WatchUserRequest {
  string user_id = 1;
  string action = 2;
}

message WatchUserEvent {
  string user_id = 1;
  string event_type = 2;
  UserProfile user = 3;
  google.protobuf.Timestamp occurred_at = 4;
}

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
  rpc StreamUsers(ListUsersRequest) returns (stream UserProfile);
  rpc BatchCreateUsers(stream CreateUserRequest) returns (BatchCreateUsersResponse);
  rpc WatchUser(stream WatchUserRequest) returns (stream WatchUserEvent);
}
`;
