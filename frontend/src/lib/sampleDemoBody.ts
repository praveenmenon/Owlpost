import type { BodyField } from './types';

const SAFE_INT64 = 9007199254740991;

/** Keep in sync with desktop/src/sample-collection-seed.ts Create User body. */
export function sampleCreateUserRequestBody(nowSec = Math.floor(Date.now() / 1000)): BodyField[] {
  const model: Record<string, unknown> = {
    'user.id': 'user-123',
    'user.first_name': 'John',
    'user.last_name': 'Doe',
    'user.email': 'john@example.com',
    'user.age': 30,
    'user.user_id': SAFE_INT64,
    'user.score': 1337,
    'user.points': SAFE_INT64 - 1,
    'user.signed_score': -42,
    'user.signed_points': -1234567,
    'user.fixed_id': 4294967295,
    'user.fixed_ts': SAFE_INT64,
    'user.sfixed_value': 2147483647,
    'user.sfixed_large': SAFE_INT64,
    'user.rating': 4.5,
    'user.balance': 1234.5678,
    'user.is_active': true,
    'user.is_verified': false,
    'user.avatar': 'aGVsbG8=',
    'user.signature': 'b3dscG9zdA==',
    'user.status': 'USER_STATUS_ACTIVE',
    'user.created_at.seconds': nowSec - 86400,
    'user.created_at.nanos': 0,
    'user.updated_at.seconds': nowSec,
    'user.updated_at.nanos': 0,
    'user.session_duration': '3600s',
    'user.address.street': '123 Main St',
    'user.address.city': 'San Francisco',
    'user.address.state': 'CA',
    'user.address.zip_code': '94102',
    'user.address.country': 'USA',
    'user.tags': ['developer', 'premium', 'beta'],
    'user.scores': [95, 87, 92],
    'user.previous_addresses[0].street': '1 Old Rd',
    'user.previous_addresses[0].city': 'Austin',
    'user.previous_addresses[0].state': 'TX',
    'user.previous_addresses[0].zip_code': '73301',
    'user.previous_addresses[0].country': 'USA',
    'user.metadata.plan': 'pro',
    'user.metadata.source': 'sample',
    'user.address_book.home.street': '10 Home St',
    'user.address_book.home.city': 'Seattle',
    'user.address_book.home.state': 'WA',
    'user.address_book.home.zip_code': '98101',
    'user.address_book.home.country': 'USA',
    'user.nickname': 'JD',
    'user.optional_age': 31,
    send_welcome_email: true,
    roles: ['admin', 'user'],
    'preferences.theme': 'dark',
    'preferences.locale': 'en-US',
    'payment.method_type': 'PAYMENT_METHOD_CREDIT_CARD',
    'payment.credit_card': '4111111111111111',
    'payment.amount': 99.99,
    'payment.payment_date.seconds': nowSec,
    'payment.payment_date.nanos': 0,
    notification_email: 'notify@example.com',
    'requested_at.seconds': nowSec,
    'requested_at.nanos': 0,
  };
  return Object.entries(model).map(([path, value]) => ({ path, value }));
}

export function sampleGetUserRequestBody(): BodyField[] {
  return [{ path: 'user_id', value: 'user-123' }];
}

export function sampleStreamUsersRequestBody(): BodyField[] {
  return [
    { path: 'page_size', value: 3 },
    { path: 'page_token', value: '' },
    { path: 'status_filter', value: 'USER_STATUS_ACTIVE' },
    { path: 'tags_filter', value: ['developer'] },
    { path: 'query_params.sort', value: 'first_name' },
  ];
}

/** Compact create payload for client-streaming BatchCreateUsers demo. */
export function sampleBatchCreateUserMessageBody(suffix = '1'): BodyField[] {
  return [
    { path: 'user.id', value: `batch-user-${suffix}` },
    { path: 'user.first_name', value: suffix === '1' ? 'Ada' : 'Grace' },
    { path: 'user.last_name', value: 'Lovelace' },
    { path: 'user.email', value: `batch${suffix}@example.com` },
    { path: 'user.status', value: 'USER_STATUS_ACTIVE' },
  ];
}

export function sampleWatchUserRequestBody(): BodyField[] {
  return [
    { path: 'user_id', value: 'user-123' },
    { path: 'action', value: 'subscribe' },
  ];
}

export function sampleDemoGrpcBody(fullMethod: string): BodyField[] {
  if (fullMethod === 'demo.v1.UserService/CreateUser') {
    return sampleCreateUserRequestBody();
  }
  if (fullMethod === 'demo.v1.UserService/GetUser') {
    return sampleGetUserRequestBody();
  }
  if (fullMethod === 'demo.v1.UserService/StreamUsers') {
    return sampleStreamUsersRequestBody();
  }
  if (fullMethod === 'demo.v1.UserService/BatchCreateUsers') {
    return sampleBatchCreateUserMessageBody('1');
  }
  if (fullMethod === 'demo.v1.UserService/WatchUser') {
    return sampleWatchUserRequestBody();
  }
  return [];
}

export function isBodyWithoutUserValues(body: BodyField[]): boolean {
  if (!body.length) return true;
  return body.every((field) => {
    const value = field.value;
    if (value === '' || value == null) return true;
    if (value === '{}') return true;
    if (Array.isArray(value) && value.length === 0) return true;
    return false;
  });
}
