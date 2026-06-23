package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/praveenmenon/Owlpost/backend/internal/runner"
)

const (
	sampleCollectionName           = "Sample Collection"
	sampleCollectionDescription    = "This is a sample collection with demo protobuf requests. Feel free to edit or delete it."
	sampleSeedPreferenceKey        = "sample_collection_seeded"
	sampleSeedVersionPreferenceKey = "sample_collection_seed_version"
	// Keep in sync with desktop/src/sample-collection-seed.ts CURRENT_SAMPLE_SEED_VERSION.
	CURRENT_SAMPLE_SEED_VERSION = 2
)

// demoProtoFilename is the name stored in collection_protobufs.name.
// Keep it stable so message types remain consistent for saved requests.
const demoProtoFilename = "demo.proto"

// demoProtoIsKnownStaleStock reports whether content matches a defective or
// outdated built-in sample template that should be replaced once. It returns
// false for the current template and for user-customized protos so legitimate
// edits are not overwritten when listing collections.
func demoProtoIsKnownStaleStock(content string) bool {
	if strings.TrimSpace(content) == strings.TrimSpace(demoProtoContent) {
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

// demoProtoIsReplaceableStock reports whether demo.proto in a sample collection should
// be replaced during a version bump. Custom non-demo.v1 protos are never replaced.
func demoProtoIsReplaceableStock(content string) bool {
	if strings.TrimSpace(content) == strings.TrimSpace(demoProtoContent) {
		return false
	}
	if !strings.Contains(content, "package demo.v1") {
		return false
	}
	if demoProtoIsKnownStaleStock(content) {
		return true
	}
	if strings.Contains(content, "rpc StreamUsers") {
		return false
	}
	return true
}

// demoProtoContent is intentionally comprehensive: it includes scalar types, enums, oneofs, repeated, maps,
// WKTs (Timestamp, Duration), nested messages, and optional fields so users can explore the full range.
//
// Note: google/protobuf/duration.proto is supported by our virtual FS built-ins.
const demoProtoContent = `syntax = "proto3";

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

type sampleRequestSpec struct {
	Name             string
	Method           string
	URL              string
	ProtoMessageFQMN  string
	ResponseFQMN      string
	ErrorResponseFQMN string
	Headers           map[string]string
	BodyModel         map[string]any // stored as JSON object keyed by dot-paths
	TimeoutMS         int
}

func sampleRequests() []sampleRequestSpec {
	nowSec := time.Now().Unix()
	// Safe integer (<= 2^53-1) to avoid float64 precision issues in JSON.
	safeInt64 := int64(9007199254740991)

	return []sampleRequestSpec{
		{
			Name:            "Create User (All Types)",
			Method:          "POST",
			URL:             "/api/demo/users",
			ProtoMessageFQMN: "demo.v1.CreateUserRequest",
			ResponseFQMN:     "demo.v1.CreateUserResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Content-Type": "application/x-protobuf",
				"Accept":       "application/x-protobuf",
			},
			BodyModel: map[string]any{
				"user.id":           "user-123",
				"user.first_name":   "John",
				"user.last_name":    "Doe",
				"user.email":        "john@example.com",
				"user.age":          30,
				"user.user_id":      safeInt64,
				"user.score":        1337,
				"user.points":       safeInt64 - 1,
				"user.signed_score": -42,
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
				"user.avatar":    "aGVsbG8=",      // "hello"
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

				"user.metadata.plan":    "pro",
				"user.metadata.source":  "sample",
				"user.address_book.home.street":   "10 Home St",
				"user.address_book.home.city":     "Seattle",
				"user.address_book.home.state":    "WA",
				"user.address_book.home.zip_code": "98101",
				"user.address_book.home.country":  "USA",

				"user.nickname":      "JD",
				"user.optional_age":  31,

				"send_welcome_email": true,
				"roles":              []any{"admin", "user"},
				"preferences.theme":  "dark",
				"preferences.locale": "en-US",

				"payment.method_type": "PAYMENT_METHOD_CREDIT_CARD",
				"payment.credit_card": "4111111111111111",
				"payment.amount":      99.99,
				"payment.payment_date.seconds": nowSec,
				"payment.payment_date.nanos":   0,

				"notification_email": "notify@example.com",
				"requested_at.seconds": nowSec,
				"requested_at.nanos":   0,
			},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
		{
			Name:        "Get User (Decoded Response)",
			Method:      "GET",
			URL:         "/api/demo/users/user-123",
			ResponseFQMN: "demo.v1.GetUserResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Accept": "application/x-protobuf",
			},
			BodyModel:  map[string]any{},
			TimeoutMS:  runner.DefaultRequestTimeoutMs,
		},
		{
			Name:            "Update User (Oneof)",
			Method:          "PUT",
			URL:             "/api/demo/users/user-123",
			ProtoMessageFQMN: "demo.v1.UpdateUserRequest",
			ResponseFQMN:     "demo.v1.UpdateUserResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Content-Type": "application/x-protobuf",
				"Accept":       "application/x-protobuf",
			},
			BodyModel: map[string]any{
				"user_id":              "user-123",
				"updates.first_name":   "Jane",
				"updates.last_name":    "Doe",
				"updates.email":        "jane.updated@example.com",
				"updates.status":       "USER_STATUS_ACTIVE",
				"fields_to_update":     []any{"first_name", "email", "status"},
				"additional_data.source": "sample",
				"additional_data.version": "1",
				"partial_update":       true, // oneof update_type
			},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
		{
			Name:            "List Users (Repeated + Map)",
			Method:          "POST",
			URL:             "/api/demo/users/list",
			ProtoMessageFQMN: "demo.v1.ListUsersRequest",
			ResponseFQMN:     "demo.v1.ListUsersResponse",
			ErrorResponseFQMN: "demo.v1.ErrorResponse",
			Headers: map[string]string{
				"Content-Type": "application/x-protobuf",
				"Accept":       "application/x-protobuf",
			},
			BodyModel: map[string]any{
				"page_size":        10,
				"page_token":       "",
				"status_filter":    "USER_STATUS_ACTIVE",
				"tags_filter":      []any{"developer", "premium"},
				"query_params.sort":  "first_name",
				"query_params.order": "asc",
			},
			TimeoutMS: runner.DefaultRequestTimeoutMs,
		},
	}
}

func (api *API) ensureSampleSeeded(ctx context.Context, uid uuid.UUID, ownerSub string) error {
	if api.pool == nil {
		return nil
	}

	// Prefer owner_id; fall back to owner_sub when needed.
	hasUID := uid != uuid.Nil
	if !hasUID && ownerSub == "" {
		return nil
	}

	// Check if migration was applied BEFORE starting transaction (to avoid transaction errors).
	var colExists bool
	_ = api.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_name='collections' AND column_name='is_sample')`).Scan(&colExists)

	// Always refresh stale sample proto + patch requests for existing installs.
	if err := api.upgradeExistingSampleCollection(ctx, uid, ownerSub, hasUID, colExists); err != nil {
		return err
	}

	// If already seeded (preference), done.
	{
		var seeded sql.NullBool
		if hasUID {
			_ = api.pool.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key=$2`, uid, sampleSeedPreferenceKey).Scan(&seeded)
		}
		if seeded.Valid && seeded.Bool {
			return nil
		}
	}

	tx, err := api.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// Prevent concurrent seeding for the same user.
	if hasUID {
		_, _ = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, uid.String())
	} else {
		_, _ = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, ownerSub)
	}

	// Re-check seeded within the transaction.
	{
		var seeded sql.NullBool
		if hasUID {
			_ = tx.QueryRow(ctx, `SELECT bool_value FROM preferences WHERE owner_id=$1 AND key=$2`, uid, sampleSeedPreferenceKey).Scan(&seeded)
		}
		if seeded.Valid && seeded.Bool {
			return tx.Commit(ctx)
		}
	}

	// Check if sample collection already exists (by is_sample flag if migration applied, else by name).
	{
		var sampleExists bool
		var checkErr error
		if colExists {
			// Migration applied - check by is_sample flag first
			if hasUID {
				checkErr = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE owner_id=$1 AND is_sample=true)`, uid).Scan(&sampleExists)
			} else {
				checkErr = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE owner_sub=$1 AND is_sample=true)`, ownerSub).Scan(&sampleExists)
			}
		}
		// If migration not applied OR is_sample check returned false, fallback to name check
		if !colExists || checkErr != nil || !sampleExists {
			if hasUID {
				checkErr = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE owner_id=$1 AND name=$2)`, uid, sampleCollectionName).Scan(&sampleExists)
			} else {
				checkErr = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM collections WHERE owner_sub=$1 AND name=$2)`, ownerSub, sampleCollectionName).Scan(&sampleExists)
			}
		}
		if checkErr != nil {
			// If check failed, rollback and return error
			return checkErr
		}
		if sampleExists {
			var sampleColID uuid.UUID
			if hasUID {
				if colExists {
					_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND is_sample=true LIMIT 1`, uid).Scan(&sampleColID)
				}
				if sampleColID == uuid.Nil {
					_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND name=$2 LIMIT 1`, uid, sampleCollectionName).Scan(&sampleColID)
				}
			} else {
				if colExists {
					_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND is_sample=true LIMIT 1`, ownerSub).Scan(&sampleColID)
				}
				if sampleColID == uuid.Nil {
					_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND name=$2 LIMIT 1`, ownerSub, sampleCollectionName).Scan(&sampleColID)
				}
			}

			if sampleColID != uuid.Nil {
				if err := api.upgradeSampleCollectionTx(ctx, tx, sampleColID, uid, ownerSub, hasUID, colExists); err != nil {
					return err
				}
			}

			// Mark as seeded and return.
			if err := api.setSampleSeeded(ctx, tx, uid); err != nil {
				return err
			}
			return tx.Commit(ctx)
		}
	}

	colID := uuid.New()
	desc := sql.NullString{String: sampleCollectionDescription, Valid: true}
	if hasUID {
		if colExists {
			// Migration applied - include is_sample column
			if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, is_sample, owner_id, owner_sub) VALUES ($1,$2,$3,true,$4,$5)`, colID, sampleCollectionName, desc, uid, ownerSub); err != nil {
				return err
			}
		} else {
			// Migration not applied - omit is_sample column
			if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, owner_id, owner_sub) VALUES ($1,$2,$3,$4,$5)`, colID, sampleCollectionName, desc, uid, ownerSub); err != nil {
				return err
			}
		}
	} else {
		if colExists {
			// Migration applied - include is_sample column
			if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, is_sample, owner_sub) VALUES ($1,$2,$3,true,$4)`, colID, sampleCollectionName, desc, ownerSub); err != nil {
				return err
			}
		} else {
			// Migration not applied - omit is_sample column
			if _, err := tx.Exec(ctx, `INSERT INTO collections (id, name, description, owner_sub) VALUES ($1,$2,$3,$4)`, colID, sampleCollectionName, desc, ownerSub); err != nil {
				return err
			}
		}
	}

	// Register the demo proto into the collection.
	if _, err := tx.Exec(ctx, `INSERT INTO collection_protobufs (collection_id, name, content) VALUES ($1,$2,$3)`, colID, demoProtoFilename, demoProtoContent); err != nil {
		return err
	}

	// Insert sample requests.
	for _, r := range sampleRequests() {
		if err := api.upsertSampleRequest(ctx, tx, colID, r, ownerSub, uid); err != nil {
			return fmt.Errorf("failed to insert sample request %q: %w", r.Name, err)
		}
	}

	if err := api.setSampleSeeded(ctx, tx, uid); err != nil {
		return err
	}
	if err := api.setSampleSeedVersion(ctx, tx, uid, CURRENT_SAMPLE_SEED_VERSION); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if hasUID {
		api.recomputeCollectionRPCStatsBestEffort(ctx, uid, colID.String())
	}
	return nil
}

func (api *API) upgradeExistingSampleCollection(ctx context.Context, uid uuid.UUID, ownerSub string, hasUID, colExists bool) error {
	tx, err := api.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if hasUID {
		_, _ = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, uid.String())
	} else {
		_, _ = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, ownerSub)
	}

	sampleColID, err := api.findSampleCollectionIDTx(ctx, tx, uid, ownerSub, hasUID, colExists)
	if err != nil {
		return err
	}
	if sampleColID == uuid.Nil {
		return tx.Commit(ctx)
	}

	if err := api.upgradeSampleCollectionTx(ctx, tx, sampleColID, uid, ownerSub, hasUID, colExists); err != nil {
		return err
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if hasUID {
		api.recomputeCollectionRPCStatsBestEffort(ctx, uid, sampleColID.String())
	}
	return nil
}

func (api *API) upgradeSampleCollectionTx(ctx context.Context, tx pgx.Tx, sampleColID uuid.UUID, uid uuid.UUID, ownerSub string, hasUID, colExists bool) error {
	userVersion := 1
	if hasUID {
		userVersion = api.getSampleSeedVersionTx(ctx, tx, uid)
	}
	if hasUID && userVersion < CURRENT_SAMPLE_SEED_VERSION {
		_, err := api.applySampleSeedVersionUpgrade(ctx, tx, sampleColID, uid, ownerSub, userVersion, CURRENT_SAMPLE_SEED_VERSION, colExists)
		return err
	}
	_, err := api.applySampleCollectionUpgrades(ctx, tx, sampleColID, colExists)
	return err
}

func (api *API) findSampleCollectionIDTx(ctx context.Context, tx pgx.Tx, uid uuid.UUID, ownerSub string, hasUID, colExists bool) (uuid.UUID, error) {
	var sampleColID uuid.UUID
	if hasUID {
		if colExists {
			_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND is_sample=true LIMIT 1`, uid).Scan(&sampleColID)
		}
		if sampleColID == uuid.Nil {
			_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_id=$1 AND name=$2 LIMIT 1`, uid, sampleCollectionName).Scan(&sampleColID)
		}
	} else {
		if colExists {
			_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND is_sample=true LIMIT 1`, ownerSub).Scan(&sampleColID)
		}
		if sampleColID == uuid.Nil {
			_ = tx.QueryRow(ctx, `SELECT id FROM collections WHERE owner_sub=$1 AND name=$2 LIMIT 1`, ownerSub, sampleCollectionName).Scan(&sampleColID)
		}
	}
	return sampleColID, nil
}

func (api *API) applySampleCollectionUpgrades(ctx context.Context, tx pgx.Tx, sampleColID uuid.UUID, colExists bool) (bool, error) {
	if colExists {
		_, _ = tx.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, sampleColID)
	}

	for _, r := range sampleRequests() {
		if r.ErrorResponseFQMN != "" {
			_, _ = tx.Exec(ctx, `
				UPDATE requests
				SET error_response_message_fqmn = $1
				WHERE collection_id = $2
				  AND name = $3
				  AND verb = $4
				  AND url = $5
				  AND (error_response_message_fqmn IS NULL OR error_response_message_fqmn = '')
			`, r.ErrorResponseFQMN, sampleColID, r.Name, r.Method, r.URL)
		}
	}

	var protoContent string
	if err := tx.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, sampleColID, demoProtoFilename).Scan(&protoContent); err != nil {
		return false, nil
	}

	if !demoProtoIsKnownStaleStock(protoContent) {
		return false, nil
	}

	if _, err := tx.Exec(ctx, `UPDATE collection_protobufs SET content=$1 WHERE collection_id=$2 AND name=$3`, demoProtoContent, sampleColID, demoProtoFilename); err != nil {
		return false, err
	}
	return true, nil
}

func (api *API) applySampleSeedVersionUpgrade(
	ctx context.Context,
	tx pgx.Tx,
	sampleColID uuid.UUID,
	uid uuid.UUID,
	ownerSub string,
	fromVersion, toVersion int,
	colExists bool,
) (bool, error) {
	if fromVersion >= toVersion {
		return false, nil
	}

	if colExists {
		_, _ = tx.Exec(ctx, `UPDATE collections SET is_sample=true WHERE id=$1`, sampleColID)
	}

	protoUpdated := false
	var protoContent string
	err := tx.QueryRow(ctx, `SELECT content FROM collection_protobufs WHERE collection_id=$1 AND name=$2`, sampleColID, demoProtoFilename).Scan(&protoContent)
	switch {
	case err == nil:
		if demoProtoIsReplaceableStock(protoContent) {
			if _, err := tx.Exec(ctx, `UPDATE collection_protobufs SET content=$1 WHERE collection_id=$2 AND name=$3`, demoProtoContent, sampleColID, demoProtoFilename); err != nil {
				return false, err
			}
			protoUpdated = true
		}
	case errors.Is(err, pgx.ErrNoRows):
		if _, err := tx.Exec(ctx, `INSERT INTO collection_protobufs (collection_id, name, content) VALUES ($1,$2,$3)`, sampleColID, demoProtoFilename, demoProtoContent); err != nil {
			return false, err
		}
		protoUpdated = true
	default:
		return false, err
	}

	for _, r := range sampleRequests() {
		if err := api.upsertSampleRequest(ctx, tx, sampleColID, r, ownerSub, uid); err != nil {
			return false, err
		}
	}

	if uid != uuid.Nil {
		if err := api.setSampleSeedVersion(ctx, tx, uid, toVersion); err != nil {
			return false, err
		}
	}

	return protoUpdated, nil
}

func (api *API) upsertSampleRequest(ctx context.Context, tx pgx.Tx, sampleColID uuid.UUID, r sampleRequestSpec, ownerSub string, uid uuid.UUID) error {
	hdrJSON, _ := json.Marshal(r.Headers)
	bodyJSON, _ := json.Marshal(r.BodyModel)

	var existingID uuid.UUID
	err := tx.QueryRow(ctx, `
		SELECT id FROM requests
		WHERE collection_id=$1 AND name=$2 AND verb=$3 AND url=$4
		LIMIT 1
	`, sampleColID, r.Name, r.Method, r.URL).Scan(&existingID)
	if err == nil {
		_, err = tx.Exec(ctx, `
			UPDATE requests SET
				headers=$1::jsonb,
				body_model=$2::jsonb,
				proto_message_fqmn=$3,
				response_message_fqmn=$4,
				error_response_message_fqmn=$5,
				timeout_ms=$6
			WHERE id=$7
		`,
			string(hdrJSON), string(bodyJSON),
			nullIfEmpty(r.ProtoMessageFQMN), nullIfEmpty(r.ResponseFQMN), nullIfEmpty(r.ErrorResponseFQMN),
			r.TimeoutMS, existingID,
		)
		return err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}

	reqID := uuid.New()
	hasUID := uid != uuid.Nil
	_, err = tx.Exec(ctx, `
		INSERT INTO requests (
			id, collection_id, name, verb, url,
			headers, body_model,
			proto_message_fqmn, response_message_fqmn, error_response_message_fqmn,
			timeout_ms, owner_sub, owner_id
		) VALUES (
			$1,$2,$3,$4,$5,
			$6::jsonb,$7::jsonb,
			$8,$9,$10,
			$11,$12,$13
		)
	`,
		reqID, sampleColID, r.Name, r.Method, r.URL,
		string(hdrJSON), string(bodyJSON),
		nullIfEmpty(r.ProtoMessageFQMN), nullIfEmpty(r.ResponseFQMN), nullIfEmpty(r.ErrorResponseFQMN),
		r.TimeoutMS, ownerSub, func() any {
			if hasUID {
				return uid
			}
			return nil
		}(),
	)
	return err
}

func (api *API) getSampleSeedVersionTx(ctx context.Context, tx pgx.Tx, uid uuid.UUID) int {
	if uid == uuid.Nil {
		return 1
	}
	var v sql.NullString
	_ = tx.QueryRow(ctx, `SELECT text_value FROM preferences WHERE owner_id=$1 AND key=$2`, uid, sampleSeedVersionPreferenceKey).Scan(&v)
	if !v.Valid || strings.TrimSpace(v.String) == "" {
		return 1
	}
	n, err := strconv.Atoi(strings.TrimSpace(v.String))
	if err != nil || n < 1 {
		return 1
	}
	return n
}

func (api *API) setSampleSeedVersion(ctx context.Context, tx pgx.Tx, uid uuid.UUID, version int) error {
	if uid == uuid.Nil {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO preferences(owner_id,key,text_value) VALUES($1,$2,$3)
		ON CONFLICT (owner_id, key) DO UPDATE SET text_value=EXCLUDED.text_value, updated_at=NOW()`,
		uid, sampleSeedVersionPreferenceKey, strconv.Itoa(version))
	return err
}

func (api *API) setSampleSeeded(ctx context.Context, tx pgx.Tx, uid uuid.UUID) error {
	hasUID := uid != uuid.Nil
	if hasUID {
		_, err := tx.Exec(ctx, `INSERT INTO preferences(owner_id,key,bool_value) VALUES($1,$2,true)
			ON CONFLICT (owner_id, key) DO UPDATE SET bool_value=EXCLUDED.bool_value, updated_at=NOW()`, uid, sampleSeedPreferenceKey)
		return err
	}
	return nil
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}


