package sampleseed

import (
	"strings"
	"time"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

const (
	SampleCollectionName           = "Sample Collection"
	SampleCollectionDescription    = "This is a sample collection with demo protobuf requests. Feel free to edit or delete it."
	SampleSeedPreferenceKey        = "sample_collection_seeded"
	SampleSeedVersionPreferenceKey = "sample_collection_seed_version"
	// CurrentSampleSeedVersion must stay in sync with
	// desktop/src/sample-collection-seed.ts CURRENT_SAMPLE_SEED_VERSION.
	CurrentSampleSeedVersion = 2
)

// DemoProtoFilename is the name stored in collection_protobufs.name.
// Keep it stable so message types remain consistent for saved requests.
const DemoProtoFilename = "demo.proto"

// DemoProtoIsKnownStaleStock reports whether content matches a defective or
// outdated built-in sample template that should be replaced once. It returns
// false for the current template and for user-customized protos so legitimate
// edits are not overwritten when listing collections.
func DemoProtoIsKnownStaleStock(content string) bool {
	if strings.TrimSpace(content) == strings.TrimSpace(DemoProtoContent) {
		return false
	}
	// Defective shipped template: GetUser incorrectly used CreateUserRequest.
	if strings.Contains(content, "GetUser(CreateUserRequest)") {
		return true
	}
	// Pre-ErrorResponse stock template: still has the original service shape.
	if strings.Contains(content, "package demo.v1") &&
		strings.Contains(content, "service UserService") &&
		strings.Contains(content, "message CreateUserRequest") &&
		!strings.Contains(content, "message ErrorResponse") {
		return true
	}
	return false
}

// DemoProtoIsReplaceableStock reports whether demo.proto in a sample collection should
// be replaced during a version bump. Only known defective/outdated stock templates are
// replaced; trimmed or otherwise customized demo.v1 protos are preserved.
func DemoProtoIsReplaceableStock(content string) bool {
	return DemoProtoIsKnownStaleStock(content)
}

// DemoProtoContent is intentionally comprehensive: it includes scalar types, enums, oneofs, repeated, maps,
// WKTs (Timestamp, Duration), nested messages, and optional fields so users can explore the full range.
//
// Note: google/protobuf/duration.proto is supported by our virtual FS built-ins.
const DemoProtoContent = `syntax = "proto3";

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
`

// RequestSpec describes one template request seeded into the sample
// collection.
type RequestSpec struct {
	Name              string
	Method            string
	URL               string
	ProtoMessageFQMN  string
	ResponseFQMN      string
	ErrorResponseFQMN string
	Headers           map[string]string
	BodyModel         map[string]any // stored as JSON object keyed by dot-paths
	TimeoutMS         int
}

// SampleRequests returns the template requests seeded/upserted into every
// sample collection.
func SampleRequests() []RequestSpec {
	nowSec := time.Now().Unix()
	// Safe integer (<= 2^53-1) to avoid float64 precision issues in JSON.
	safeInt64 := int64(9007199254740991)

	return []RequestSpec{
		{
			Name:              "Create User (All Types)",
			Method:            "POST",
			URL:               "/api/demo/users",
			ProtoMessageFQMN:  "demo.v1.CreateUserRequest",
			ResponseFQMN:      "demo.v1.CreateUserResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Content-Type": "application/x-protobuf",
				"Accept":       "application/x-protobuf",
			},
			BodyModel: map[string]any{
				"user.id":            "user-123",
				"user.first_name":    "John",
				"user.last_name":     "Doe",
				"user.email":         "john@example.com",
				"user.age":           30,
				"user.user_id":       safeInt64,
				"user.score":         1337,
				"user.points":        safeInt64 - 1,
				"user.signed_score":  -42,
				"user.signed_points": -1234567,
				"user.fixed_id":      4294967295,
				"user.fixed_ts":      safeInt64,
				"user.sfixed_value":  2147483647,
				"user.sfixed_large":  safeInt64,
				"user.rating":        4.5,
				"user.balance":       1234.5678,
				"user.is_active":     true,
				"user.is_verified":   false,
				// bytes are base64 strings in protojson
				"user.avatar":    "aGVsbG8=",     // "hello"
				"user.signature": "b3dscG9zdA==", // "owlpost"
				"user.status":    "USER_STATUS_ACTIVE",

				// Timestamps: provide seconds/nanos; runner will transform to RFC3339
				"user.created_at.seconds": nowSec - 86400,
				"user.created_at.nanos":   0,
				"user.updated_at.seconds": nowSec,
				"user.updated_at.nanos":   0,

				// Duration: provide as canonical string to avoid extra transform logic
				"user.session_duration": "3600s",

				"user.address.street":   "123 Main St",
				"user.address.city":     "San Francisco",
				"user.address.state":    "CA",
				"user.address.zip_code": "94102",
				"user.address.country":  "USA",

				"user.tags":   []any{"developer", "premium", "beta"},
				"user.scores": []any{95, 87, 92},

				"user.previous_addresses[0].street":   "1 Old Rd",
				"user.previous_addresses[0].city":     "Austin",
				"user.previous_addresses[0].state":    "TX",
				"user.previous_addresses[0].zip_code": "73301",
				"user.previous_addresses[0].country":  "USA",

				"user.metadata.plan":              "pro",
				"user.metadata.source":            "sample",
				"user.address_book.home.street":   "10 Home St",
				"user.address_book.home.city":     "Seattle",
				"user.address_book.home.state":    "WA",
				"user.address_book.home.zip_code": "98101",
				"user.address_book.home.country":  "USA",

				"user.nickname":     "JD",
				"user.optional_age": 31,

				"send_welcome_email": true,
				"roles":              []any{"admin", "user"},
				"preferences.theme":  "dark",
				"preferences.locale": "en-US",

				"payment.method_type":          "PAYMENT_METHOD_CREDIT_CARD",
				"payment.credit_card":          "4111111111111111",
				"payment.amount":               99.99,
				"payment.payment_date.seconds": nowSec,
				"payment.payment_date.nanos":   0,

				"notification_email":   "notify@example.com",
				"requested_at.seconds": nowSec,
				"requested_at.nanos":   0,
			},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
		{
			Name:              "Get User (Decoded Response)",
			Method:            "GET",
			URL:               "/api/demo/users/user-123",
			ResponseFQMN:      "demo.v1.GetUserResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Accept": "application/x-protobuf",
			},
			BodyModel: map[string]any{},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
		{
			Name:              "Update User (Oneof)",
			Method:            "PUT",
			URL:               "/api/demo/users/user-123",
			ProtoMessageFQMN:  "demo.v1.UpdateUserRequest",
			ResponseFQMN:      "demo.v1.UpdateUserResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Content-Type": "application/x-protobuf",
				"Accept":       "application/x-protobuf",
			},
			BodyModel: map[string]any{
				"user_id":                 "user-123",
				"updates.first_name":      "Jane",
				"updates.last_name":       "Doe",
				"updates.email":           "jane.updated@example.com",
				"updates.status":          "USER_STATUS_ACTIVE",
				"fields_to_update":        []any{"first_name", "email", "status"},
				"additional_data.source":  "sample",
				"additional_data.version": "1",
				"partial_update":          true, // oneof update_type
			},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
		{
			Name:              "List Users (Repeated + Map)",
			Method:            "POST",
			URL:               "/api/demo/users/list",
			ProtoMessageFQMN:  "demo.v1.ListUsersRequest",
			ResponseFQMN:      "demo.v1.ListUsersResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Content-Type": "application/x-protobuf",
				"Accept":       "application/x-protobuf",
			},
			BodyModel: map[string]any{
				"page_size":          10,
				"page_token":         "",
				"status_filter":      "USER_STATUS_ACTIVE",
				"tags_filter":        []any{"developer", "premium"},
				"query_params.sort":  "first_name",
				"query_params.order": "asc",
			},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
	}
}
