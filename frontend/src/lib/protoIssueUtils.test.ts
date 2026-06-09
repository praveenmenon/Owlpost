import { describe, expect, it } from 'vitest';
import {
  getProtoIssueAriaLabel,
  getProtoIssueSummary,
  hasProtoCompileIssue,
  matchProtoIssueToFile,
} from './protoIssueUtils';
import type { ProtoDependencyCheck } from './types';

describe('getProtoIssueSummary', () => {
  it('lists missing imports for collection check', () => {
    const check: ProtoDependencyCheck = {
      ok: false,
      missing: ['common/common.proto', 'other/deps.proto'],
    };
    const summary = getProtoIssueSummary({ check });
    expect(summary.title).toBe('Missing imports');
    expect(summary.lines).toEqual(['common.proto', 'deps.proto']);
    expect(summary.actionHint).toBeUndefined();
  });

  it('includes action hint when interactive', () => {
    const check: ProtoDependencyCheck = {
      ok: false,
      missing: ['common/common.proto'],
    };
    const summary = getProtoIssueSummary({ check, interactive: true });
    expect(summary.actionHint).toBe('Fix in Manage protos');
  });

  it('truncates long missing lists', () => {
    const check: ProtoDependencyCheck = {
      ok: false,
      missing: ['a/a.proto', 'b/b.proto', 'c/c.proto', 'd/d.proto'],
    };
    const summary = getProtoIssueSummary({ check });
    expect(summary.lines).toEqual(['a.proto', 'b.proto', 'c.proto', '+1 more']);
  });

  it('falls back to issue message', () => {
    const check: ProtoDependencyCheck = {
      ok: false,
      issues: [{ Message: 'Duplicate symbol in foo.proto' }],
    };
    const summary = getProtoIssueSummary({ check });
    expect(summary.title).toBe('Dependency issue');
    expect(summary.lines).toEqual(['Duplicate symbol in foo.proto']);
  });

  it('formats single-file issue with missing import', () => {
    const summary = getProtoIssueSummary({
      issue: { Missing: 'common/common.proto', File: 'api.proto' },
    });
    expect(summary.title).toBe('Dependency issue');
    expect(summary.lines).toEqual(['Missing: common.proto']);
  });

  it('formats single-file issue with message', () => {
    const summary = getProtoIssueSummary({
      issue: { Message: 'Parse error', File: 'api.proto' },
    });
    expect(summary.lines).toEqual(['Parse error']);
  });
});

describe('getProtoIssueAriaLabel', () => {
  it('combines title and lines', () => {
    const label = getProtoIssueAriaLabel({
      title: 'Missing imports',
      lines: ['common.proto', 'deps.proto'],
    });
    expect(label).toBe('Missing imports: common.proto, deps.proto');
  });
});

describe('matchProtoIssueToFile', () => {
  it('matches by basename', () => {
    expect(matchProtoIssueToFile({ File: 'path/to/api.proto' }, 'api.proto')).toBe(true);
  });

  it('matches by path suffix', () => {
    expect(matchProtoIssueToFile({ File: 'collection/api.proto' }, 'api.proto')).toBe(true);
  });

  it('returns false when file does not match', () => {
    expect(matchProtoIssueToFile({ File: 'other.proto' }, 'api.proto')).toBe(false);
  });

  it('returns false when issue has no file', () => {
    expect(matchProtoIssueToFile({ Message: 'error' }, 'api.proto')).toBe(false);
  });
});

describe('hasProtoCompileIssue', () => {
  it('returns true only when ok is false', () => {
    expect(hasProtoCompileIssue({ ok: false })).toBe(true);
    expect(hasProtoCompileIssue({ ok: true })).toBe(false);
    expect(hasProtoCompileIssue(undefined)).toBe(false);
  });
});
