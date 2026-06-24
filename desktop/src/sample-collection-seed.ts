/** Keep in sync with backend CURRENT_SAMPLE_SEED_VERSION in internal/httpapi/sample_seed.go */
export const CURRENT_SAMPLE_SEED_VERSION = 2;

const SAFE_INT64 = 9007199254740991;

function headersFromRecord(headers: Record<string, string>): Array<{ key: string; value: string }> {
  return Object.entries(headers).map(([key, value]) => ({ key, value }));
}

function bodyFromModel(model: Record<string, unknown>): Array<{ path: string; value: unknown }> {
  return Object.entries(model).map(([path, value]) => ({ path, value }));
}

function requestTimestamps(now: string): { createdAt: string; updatedAt: string } {
  return { createdAt: now, updatedAt: now };
}

export function buildSampleCollection(now: string = new Date().toISOString()) {
  const nowSec = Math.floor(new Date(now).getTime() / 1000);
  const ts = requestTimestamps(now);

  return {
    version: 1 as const,
    id: "sample",
    name: "Sample Collection",
    description: "This is a sample collection with demo protobuf requests. Feel free to edit or delete it.",
    isSample: true,
    demoEndpointPending: false,
    sampleSeedVersion: CURRENT_SAMPLE_SEED_VERSION,
    protoRoots: [] as string[],
    requests: [
      {
        id: "req-create-user-all-types",
        name: "Create User (All Types)",
        method: "POST",
        url: "/api/demo/users",
        protoMessage: "demo.v1.CreateUserRequest",
        responseType: "demo.v1.CreateUserResponse",
        errorResponseType: "demo.v1.ErrorResponse",
        headers: headersFromRecord({
          "Content-Type": "application/x-protobuf",
          Accept: "application/x-protobuf",
        }),
        body: bodyFromModel({
          "user.id": "user-123",
          "user.first_name": "John",
          "user.last_name": "Doe",
          "user.email": "john@example.com",
          "user.age": 30,
          "user.user_id": SAFE_INT64,
          "user.score": 1337,
          "user.points": SAFE_INT64 - 1,
          "user.signed_score": -42,
          "user.signed_points": -1234567,
          "user.fixed_id": 4294967295,
          "user.fixed_ts": SAFE_INT64,
          "user.sfixed_value": 2147483647,
          "user.sfixed_large": SAFE_INT64,
          "user.rating": 4.5,
          "user.balance": 1234.5678,
          "user.is_active": true,
          "user.is_verified": false,
          "user.avatar": "aGVsbG8=",
          "user.signature": "b3dscG9zdA==",
          "user.status": "USER_STATUS_ACTIVE",
          "user.created_at.seconds": nowSec - 86400,
          "user.created_at.nanos": 0,
          "user.updated_at.seconds": nowSec,
          "user.updated_at.nanos": 0,
          "user.session_duration": "3600s",
          "user.address.street": "123 Main St",
          "user.address.city": "San Francisco",
          "user.address.state": "CA",
          "user.address.zip_code": "94102",
          "user.address.country": "USA",
          "user.tags": ["developer", "premium", "beta"],
          "user.scores": [95, 87, 92],
          "user.previous_addresses[0].street": "1 Old Rd",
          "user.previous_addresses[0].city": "Austin",
          "user.previous_addresses[0].state": "TX",
          "user.previous_addresses[0].zip_code": "73301",
          "user.previous_addresses[0].country": "USA",
          "user.metadata.plan": "pro",
          "user.metadata.source": "sample",
          "user.address_book.home.street": "10 Home St",
          "user.address_book.home.city": "Seattle",
          "user.address_book.home.state": "WA",
          "user.address_book.home.zip_code": "98101",
          "user.address_book.home.country": "USA",
          "user.nickname": "JD",
          "user.optional_age": 31,
          send_welcome_email: true,
          roles: ["admin", "user"],
          "preferences.theme": "dark",
          "preferences.locale": "en-US",
          "payment.method_type": "PAYMENT_METHOD_CREDIT_CARD",
          "payment.credit_card": "4111111111111111",
          "payment.amount": 99.99,
          "payment.payment_date.seconds": nowSec,
          "payment.payment_date.nanos": 0,
          notification_email: "notify@example.com",
          "requested_at.seconds": nowSec,
          "requested_at.nanos": 0,
        }),
        timeoutSeconds: 300,
        ...ts,
      },
      {
        id: "req-get-user-decoded",
        name: "Get User (Decoded Response)",
        method: "GET",
        url: "/api/demo/users/user-123",
        responseType: "demo.v1.GetUserResponse",
        errorResponseType: "demo.v1.ErrorResponse",
        headers: headersFromRecord({ Accept: "application/x-protobuf" }),
        body: [] as Array<{ path: string; value: unknown }>,
        timeoutSeconds: 300,
        ...ts,
      },
      {
        id: "req-update-user-oneof",
        name: "Update User (Oneof)",
        method: "PUT",
        url: "/api/demo/users/user-123",
        protoMessage: "demo.v1.UpdateUserRequest",
        responseType: "demo.v1.UpdateUserResponse",
        errorResponseType: "demo.v1.ErrorResponse",
        headers: headersFromRecord({
          "Content-Type": "application/x-protobuf",
          Accept: "application/x-protobuf",
        }),
        body: bodyFromModel({
          user_id: "user-123",
          "updates.first_name": "Jane",
          "updates.last_name": "Doe",
          "updates.email": "jane.updated@example.com",
          "updates.status": "USER_STATUS_ACTIVE",
          fields_to_update: ["first_name", "email", "status"],
          "additional_data.source": "sample",
          "additional_data.version": "1",
          partial_update: true,
        }),
        timeoutSeconds: 300,
        ...ts,
      },
      {
        id: "req-list-users",
        name: "List Users (Repeated + Map)",
        method: "POST",
        url: "/api/demo/users/list",
        protoMessage: "demo.v1.ListUsersRequest",
        responseType: "demo.v1.ListUsersResponse",
        errorResponseType: "demo.v1.ErrorResponse",
        headers: headersFromRecord({
          "Content-Type": "application/x-protobuf",
          Accept: "application/x-protobuf",
        }),
        body: bodyFromModel({
          page_size: 10,
          page_token: "",
          status_filter: "USER_STATUS_ACTIVE",
          tags_filter: ["developer", "premium"],
          "query_params.sort": "first_name",
          "query_params.order": "asc",
        }),
        timeoutSeconds: 300,
        ...ts,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}
