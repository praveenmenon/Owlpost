import { describe, expect, it } from 'vitest';
import { enqueueGuestRegistryOp } from './guestRegistryQueue';

describe('enqueueGuestRegistryOp', () => {
  it('runs load+read pairs atomically in submission order', async () => {
    const events: string[] = [];
    const pair = (name: string, delayMs: number) =>
      enqueueGuestRegistryOp(async () => {
        events.push(`load:${name}`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        events.push(`read:${name}`);
        return name;
      });

    // The second pair is faster; without serialization its load would
    // interleave between the first pair's load and read.
    const results = await Promise.all([pair('a', 20), pair('b', 0), pair('c', 0)]);

    expect(results).toEqual(['a', 'b', 'c']);
    expect(events).toEqual(['load:a', 'read:a', 'load:b', 'read:b', 'load:c', 'read:c']);
  });

  it('keeps the queue alive after a rejected op', async () => {
    await expect(
      enqueueGuestRegistryOp(async () => {
        throw new Error('compile failed');
      }),
    ).rejects.toThrow('compile failed');

    await expect(enqueueGuestRegistryOp(async () => 'ok')).resolves.toBe('ok');
  });
});
