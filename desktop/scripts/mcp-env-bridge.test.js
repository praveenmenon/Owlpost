/**
 * Unit tests for mcp-env-bridge (run after `npm run build` in desktop/).
 * Usage: node scripts/mcp-env-bridge.test.js
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  syncActiveEnvironmentForMCP,
  mcpBridgePointerPath,
  mcpEnvSnapshotPath,
  MCP_BRIDGE_FILENAME,
  MCP_ENV_SNAPSHOT_FILENAME,
} = require("../out/mcp-env-bridge.js");
const { getEnvironmentSecrets } = require("../out/secrets-store.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

console.log("mcp-env-bridge tests");

test("syncActiveEnvironmentForMCP writes pointer without variable values", () => {
  const owlPostDir = tempDir("owlpost-bridge-");
  const userDataDir = tempDir("owlpost-userdata-");
  const ownerSub = "guest:test-install";
  const activeEnvironment = "local offline";

  syncActiveEnvironmentForMCP({
    owlPostDir,
    userDataDir,
    ownerSub,
    activeEnvironment,
    variables: { GRPC: "tunnel.example.com:443", baseUrl: "https://staging.example.com" },
  });

  const pointerPath = mcpBridgePointerPath(owlPostDir);
  assert.ok(fs.existsSync(pointerPath));
  const pointer = JSON.parse(fs.readFileSync(pointerPath, "utf8"));
  assert.equal(pointer.version, 1);
  assert.equal(pointer.ownerSub, ownerSub);
  assert.equal(pointer.activeEnvironment, activeEnvironment);
  assert.equal(pointer.userDataDir, userDataDir);
  assert.equal(pointer.variables, undefined);
  assert.equal(pointer.GRPC, undefined);
});

test("syncActiveEnvironmentForMCP writes snapshot outside secrets store", () => {
  const owlPostDir = tempDir("owlpost-bridge-");
  const userDataDir = tempDir("owlpost-userdata-");
  const ownerSub = "guest:snapshot";
  const activeEnvironment = "staging";

  syncActiveEnvironmentForMCP({
    owlPostDir,
    userDataDir,
    ownerSub,
    activeEnvironment,
    variables: { baseUrl: "https://staging.example.com" },
  });

  const snapshotPath = mcpEnvSnapshotPath(owlPostDir);
  assert.ok(fs.existsSync(snapshotPath));
  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.activeEnvironment, activeEnvironment);
  assert.equal(snapshot.variables.baseUrl, "https://staging.example.com");

  const secrets = getEnvironmentSecrets(userDataDir, ownerSub, activeEnvironment);
  assert.deepEqual(secrets, {});
});

test("MCP_BRIDGE_FILENAME is mcp-bridge.json", () => {
  assert.equal(MCP_BRIDGE_FILENAME, "mcp-bridge.json");
});

test("MCP_ENV_SNAPSHOT_FILENAME is mcp-env-snapshot.json", () => {
  assert.equal(MCP_ENV_SNAPSHOT_FILENAME, "mcp-env-snapshot.json");
});

console.log("all mcp-env-bridge tests passed");
