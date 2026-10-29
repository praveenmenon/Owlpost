import { describe, expect, it } from 'vitest';
import { cleanProtoErrorMessage, missingDependencyBanner, missingProtoDependencies } from './protoCompileError';

const IPC_ERROR =
  `Error invoking remote method 'dh:guest-proto-write': Error: sidecar protos/load failed: HTTP 400 ` +
  `{"error":"failed to parse proto files: payment3_paymentmethod.proto:11:8: file not found: common/common.proto"}`;

describe('protoCompileError', () => {
  it('extracts the missing import path', () => {
    expect(missingProtoDependencies(IPC_ERROR)).toEqual(['common/common.proto']);
  });

  it('dedupes repeated missing imports', () => {
    expect(missingProtoDependencies('file not found: a/b.proto and file not found: a/b.proto')).toEqual(['a/b.proto']);
  });

  it('cleans the raw IPC/sidecar wrapper into the compiler message', () => {
    expect(cleanProtoErrorMessage(IPC_ERROR)).toBe(
      'failed to parse proto files: payment3_paymentmethod.proto:11:8: file not found: common/common.proto',
    );
  });

  it('banner names the missing file and the next step', () => {
    const banner = missingDependencyBanner(['common/common.proto']);
    expect(banner).toContain('common/common.proto');
    expect(banner).toContain('Add that file');
  });

  it('returns no missing files for unrelated errors', () => {
    expect(missingProtoDependencies('Local sidecar is not running')).toEqual([]);
    expect(cleanProtoErrorMessage('Local sidecar is not running')).toBe('Local sidecar is not running');
  });
});
