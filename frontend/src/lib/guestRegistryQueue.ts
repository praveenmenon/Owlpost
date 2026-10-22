/**
 * Serializes guest sidecar registry operations.
 *
 * The sidecar holds ONE proto registry at a time: loading collection B
 * replaces collection A. RPC/message discovery is a load-then-read pair,
 * and the sidebar fans those pairs out in parallel for every expanded
 * collection — without serialization, collection A's read can execute
 * after collection B's (or the sample bootstrap's) load and return the
 * wrong registry's methods. Chaining each load+read pair through this
 * queue makes the pair atomic with respect to other queued pairs.
 */
let chain: Promise<unknown> = Promise.resolve();

export function enqueueGuestRegistryOp<T>(op: () => Promise<T>): Promise<T> {
  const run = chain.then(() => op());
  // Keep the chain alive (and always fulfilled) after this op settles.
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
