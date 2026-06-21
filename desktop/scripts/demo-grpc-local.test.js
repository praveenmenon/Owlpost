/**
 * Unit tests for demo-grpc-local (run after `npm run build` in desktop/).
 * Usage: node scripts/demo-grpc-local.test.js
 */

const assert = require("node:assert/strict");
const {
  isDemoGrpcTarget,
  isDemoServerStream,
  openDemoServerStream,
  cancelDemoServerStream,
} = require("../out/demo-grpc-local.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("demo-grpc-local tests");

test("isDemoGrpcTarget accepts bare demo host", () => {
  assert.equal(isDemoGrpcTarget("demo.local"), true);
  assert.equal(isDemoGrpcTarget("DEMO.LOCAL"), true);
});

test("isDemoGrpcTarget accepts demo host with explicit port", () => {
  assert.equal(isDemoGrpcTarget("demo.local:50051"), true);
  assert.equal(isDemoGrpcTarget("DEMO.LOCAL:50051"), true);
});

test("isDemoGrpcTarget rejects other hosts", () => {
  assert.equal(isDemoGrpcTarget("localhost:50051"), false);
  assert.equal(isDemoGrpcTarget("demo.localhost:50051"), false);
  assert.equal(isDemoGrpcTarget(""), false);
});

test("demo server stream cancel removes session", () => {
  const streamId = "ss-test-cancel-1";
  assert.equal(isDemoServerStream(streamId), false);
  openDemoServerStream(streamId);
  assert.equal(isDemoServerStream(streamId), true);
  cancelDemoServerStream(streamId);
  assert.equal(isDemoServerStream(streamId), false);
});
