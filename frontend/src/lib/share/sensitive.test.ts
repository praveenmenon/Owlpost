import { describe, expect, it } from 'vitest';
import {
  isPlaceholderOnly,
  isSensitiveForExport,
  looksLikeCredentialValue,
  matchesSensitiveName,
  sensitiveReason,
} from './sensitive';

describe('matchesSensitiveName', () => {
  it('matches camelCase and whole words', () => {
    expect(matchesSensitiveName('accessToken')).toBe(true);
    expect(matchesSensitiveName('apiKey')).toBe(true);
    expect(matchesSensitiveName('clientSecret')).toBe(true);
    expect(matchesSensitiveName('X_AUTH')).toBe(true);
    expect(matchesSensitiveName('token')).toBe(true);
    expect(matchesSensitiveName('author')).toBe(false);
    expect(matchesSensitiveName('authMode')).toBe(true);
  });

  it('does not treat page_token as a secret name', () => {
    expect(matchesSensitiveName('page_token')).toBe(false);
    expect(matchesSensitiveName('pageToken')).toBe(false);
    expect(matchesSensitiveName('next_page_token')).toBe(false);
    expect(matchesSensitiveName('nextPageToken')).toBe(false);
  });

  it('matches session credentials but not session_duration', () => {
    expect(matchesSensitiveName('session')).toBe(true);
    expect(matchesSensitiveName('sessionId')).toBe(true);
    expect(matchesSensitiveName('session_id')).toBe(true);
    expect(matchesSensitiveName('sessionToken')).toBe(true);
    expect(matchesSensitiveName('sessionKey')).toBe(true);
    expect(matchesSensitiveName('x-session-id')).toBe(true);
    expect(matchesSensitiveName('session_duration')).toBe(false);
    expect(matchesSensitiveName('sessionDuration')).toBe(false);
    expect(matchesSensitiveName('session_timeout')).toBe(false);
    expect(matchesSensitiveName('user.session_duration')).toBe(false);
  });
});

describe('looksLikeCredentialValue', () => {
  it('detects JWT Bearer Basic AWS and private keys', () => {
    expect(
      looksLikeCredentialValue(
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature',
      ),
    ).toBe(true);
    expect(looksLikeCredentialValue('Bearer abc')).toBe(true);
    expect(looksLikeCredentialValue('Basic abc')).toBe(true);
    expect(looksLikeCredentialValue('AKIAIOSFODNN7EXAMPLE')).toBe(true);
    expect(
      looksLikeCredentialValue('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----'),
    ).toBe(true);
    expect(looksLikeCredentialValue('Bearer {{token}}')).toBe(false);
  });
});

describe('isSensitiveForExport', () => {
  it('empties accessToken and apiKey by name', () => {
    expect(isSensitiveForExport('accessToken', 'secret')).toBe(true);
    expect(isSensitiveForExport('apiKey', 'secret')).toBe(true);
  });

  it('empties JWT under innocent name', () => {
    expect(
      isSensitiveForExport(
        'foo',
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature',
      ),
    ).toBe(true);
  });

  it('skips name checks when isSecret false but still checks value', () => {
    expect(sensitiveReason('authMode', 'oauth', { authMode: { isSecret: false } })).toBe(false);
    expect(
      sensitiveReason(
        'authMode',
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature',
        { authMode: { isSecret: false } },
      ),
    ).toBe('value');
  });

  it('recognizes placeholders', () => {
    expect(isPlaceholderOnly('Bearer {{token}}')).toBe(true);
    expect(isPlaceholderOnly('{{baseUrl}}')).toBe(true);
  });
});
