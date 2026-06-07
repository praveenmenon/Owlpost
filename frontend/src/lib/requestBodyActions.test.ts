import { describe, expect, it, vi } from 'vitest';
import type { BodyField } from './types';
import {
  bodyFieldsHaveContent,
  confirmClearAll,
  confirmFillSample,
} from './requestBodyActions';

describe('requestBodyActions', () => {
  it('detects whether body fields have meaningful values', () => {
    const empty: BodyField[] = [{ path: 'a', value: '' }, { path: 'b', value: '   ' }];
    const quotedEmpty: BodyField[] = [{ path: 'a', value: '""' }];
    const filled: BodyField[] = [{ path: 'a', value: 'hello' }];

    expect(bodyFieldsHaveContent(empty)).toBe(false);
    expect(bodyFieldsHaveContent(quotedEmpty)).toBe(false);
    expect(bodyFieldsHaveContent(filled)).toBe(true);
  });

  it('does not throw when a field value cannot be JSON-stringified', () => {
    const circular: { self?: unknown } = {};
    circular.self = circular;
    expect(() => bodyFieldsHaveContent([{ path: 'a', value: circular }])).not.toThrow();
    expect(bodyFieldsHaveContent([{ path: 'a', value: circular }])).toBe(true);
  });

  it('fills sample without prompt when body is empty', async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const onApply = vi.fn();

    const applied = await confirmFillSample(confirm, [{ path: 'a', value: '' }], onApply);

    expect(applied).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it('prompts before fill sample when body has content', async () => {
    const confirm = vi.fn().mockResolvedValue(false);
    const onApply = vi.fn();

    const applied = await confirmFillSample(confirm, [{ path: 'a', value: 'x' }], onApply);

    expect(applied).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Replace body with sample values?',
      confirmLabel: 'Fill sample',
      variant: 'warning',
    }));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('prompts before clear all when body has content', async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const onApply = vi.fn();

    const applied = await confirmClearAll(confirm, [{ path: 'a', value: 'x' }], onApply);

    expect(applied).toBe(true);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Clear all request body fields?',
      confirmLabel: 'Clear all',
      variant: 'danger',
      focusTarget: 'cancel',
    }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});

