/**
 * Unit tests for local-workspace-core (run after `npm run build` in desktop/).
 * Usage: node scripts/local-workspace.test.js
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  buildSampleCollection,
  CURRENT_SAMPLE_SEED_VERSION,
  buildLocalCollectionStats,
  demoProtoIsKnownStaleStock,
  ensureDemoProto,
  ensureGuestWorkspaceAt,
  getOrCreateInstallIdAt,
  installIdFilePath,
  sanitizeProtoRelativePath,
  sanitizeCollectionIdForPath,
  seedSampleIfNeeded,
  mergeProtosForCollection,
  writeCollectionProtosAt,
  writeGlobalProtosAt,
  readGlobalProtosAt,
  globalProtosDir,
  migrateLegacyFlatProtosIfNeeded,
  SAMPLE_COLLECTION_ID,
} = require("../out/local-workspace-core.js");
const { DEMO_PROTO_CONTENT } = require("../out/demo-proto-content.js");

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

console.log("local-workspace-core tests");

test("buildSampleCollection matches backend sample seed", () => {
  const fixedNow = "2020-01-01T00:00:00.000Z";
  const col = buildSampleCollection(fixedNow);
  const nowSec = Math.floor(new Date(fixedNow).getTime() / 1000);
  assert.equal(col.version, 1);
  assert.equal(col.isSample, true);
  assert.equal(col.demoEndpointPending, false);
  assert.equal(col.sampleSeedVersion, CURRENT_SAMPLE_SEED_VERSION);
  assert.equal(col.id, "sample");
  assert.equal(col.requests.length, 4);
  const createUser = col.requests.find((r) => r.name === "Create User (All Types)");
  assert.ok(createUser);
  const body = Object.fromEntries(createUser.body.map((f) => [f.path, f.value]));
  assert.equal(body["user.created_at.seconds"], nowSec - 86400);
  assert.equal(body["user.updated_at.seconds"], nowSec);
  assert.equal(body["payment.payment_date.seconds"], nowSec);
  assert.equal(body["requested_at.seconds"], nowSec);
  const getUser = col.requests.find((r) => r.name === "Get User (Decoded Response)");
  assert.ok(getUser);
  assert.equal(getUser.url, "/api/demo/users/user-123");
  assert.equal(getUser.method, "GET");
});

test("getOrCreateInstallIdAt is stable across calls", () => {
  const userData = tempDir("owlpost-install-");
  const a = getOrCreateInstallIdAt(userData);
  const b = getOrCreateInstallIdAt(userData);
  assert.equal(a, b);
  assert.ok(fs.existsSync(installIdFilePath(userData)));
});

test("ensureGuestWorkspaceAt seeds protos and sample once", () => {
  const root = tempDir("owlpost-ws-");
  const userData = path.join(root, "userData");
  const owlPost = path.join(root, "OwlPost");
  fs.mkdirSync(userData, { recursive: true });

  const boot1 = ensureGuestWorkspaceAt({ owlPostDir: owlPost, userDataDir: userData }, DEMO_PROTO_CONTENT);
  assert.ok(boot1.installId);
  assert.ok(boot1.protos["demo.proto"]);
  assert.equal(boot1.collections.length, 1);
  assert.equal(boot1.collections[0].demoEndpointPending, false);
  assert.equal(boot1.collections[0].requests.length, 4);
  assert.ok(boot1.protos["demo.proto"].includes("service UserService"));
  assert.ok(
    fs.existsSync(path.join(owlPost, "collections", SAMPLE_COLLECTION_ID, "protos", "demo.proto")),
  );

  const boot2 = ensureGuestWorkspaceAt({ owlPostDir: owlPost, userDataDir: userData }, DEMO_PROTO_CONTENT);
  assert.equal(boot2.installId, boot1.installId);
  assert.equal(Object.keys(boot2.protos).length, 1);
});

test("seedSampleIfNeeded upgrades stale sample seed version", () => {
  const root = tempDir("owlpost-reseed-");
  const userData = path.join(root, "userData");
  const owlPost = path.join(root, "OwlPost");
  fs.mkdirSync(path.join(owlPost, "collections"), { recursive: true });
  fs.mkdirSync(path.join(owlPost, "protos"), { recursive: true });
  fs.writeFileSync(
    path.join(owlPost, "collections", "sample.json"),
    JSON.stringify({
      version: 1,
      id: "sample",
      name: "Sample Collection",
      isSample: true,
      demoEndpointPending: true,
      sampleSeedVersion: 1,
      protoRoots: [],
      requests: [{ id: "old", name: "Old", method: "POST", url: "localhost:50051", headers: [], body: [] }],
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
    }),
    "utf8",
  );

  seedSampleIfNeeded({ owlPostDir: owlPost, userDataDir: userData }, DEMO_PROTO_CONTENT);
  const upgraded = JSON.parse(fs.readFileSync(path.join(owlPost, "collections", "sample.json"), "utf8"));
  assert.equal(upgraded.sampleSeedVersion, CURRENT_SAMPLE_SEED_VERSION);
  assert.equal(upgraded.requests.length, 4);
  assert.equal(upgraded.demoEndpointPending, false);
});

test("sanitizeProtoRelativePath keeps nested relative paths", () => {
  assert.equal(sanitizeProtoRelativePath("admin/types.proto"), "admin/types.proto");
  assert.equal(sanitizeProtoRelativePath("billing\\types.proto"), "billing/types.proto");
  assert.throws(() => sanitizeProtoRelativePath("../escape.proto"));
});

test("writeGlobalProtosAt preserves nested proto layout", () => {
  const root = tempDir("owlpost-protos-");
  writeGlobalProtosAt(root, {
    "admin/types.proto": "syntax = \"proto3\";",
    "billing/types.proto": "syntax = \"proto3\"; package billing;",
  });
  const protos = readGlobalProtosAt(root);
  assert.equal(Object.keys(protos).length, 2);
  assert.ok(protos["admin/types.proto"]);
  assert.ok(protos["billing/types.proto"]);
  assert.ok(protos["billing/types.proto"].includes("package billing"));
});

test("demoProtoIsKnownStaleStock matches cloud sample upgrade rules", () => {
  assert.equal(demoProtoIsKnownStaleStock(DEMO_PROTO_CONTENT, DEMO_PROTO_CONTENT), false);

  const defective = `${DEMO_PROTO_CONTENT}\nrpc GetUser(CreateUserRequest) returns (GetUserResponse);`;
  assert.equal(demoProtoIsKnownStaleStock(defective, DEMO_PROTO_CONTENT), true);

  const preError = `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
}

message CreateUserRequest {
  string name = 1;
}
`;
  assert.equal(demoProtoIsKnownStaleStock(preError, DEMO_PROTO_CONTENT), true);

  const userEdited = `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}

message CreateUserRequest {
  string name = 1;
}

message GetUserRequest {
  string id = 1;
}

message ErrorResponse {
  string code = 1;
  string message = 2;
}
`;
  assert.equal(demoProtoIsKnownStaleStock(userEdited, DEMO_PROTO_CONTENT), false);
});

test("ensureDemoProto preserves user-edited proto without streaming RPCs", () => {
  const root = tempDir("owlpost-proto-preserve-");
  const userEdited = `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
  rpc GetUser(GetUserRequest) returns (GetUserResponse);
}

message CreateUserRequest {
  string name = 1;
}

message GetUserRequest {
  string id = 1;
}

message ErrorResponse {
  string code = 1;
  string message = 2;
}
`;
  const sampleProtoDir = path.join(root, "collections", SAMPLE_COLLECTION_ID, "protos");
  fs.mkdirSync(sampleProtoDir, { recursive: true });
  fs.writeFileSync(path.join(sampleProtoDir, "demo.proto"), userEdited, "utf8");

  ensureDemoProto({ owlPostDir: root, userDataDir: path.join(root, "userData") }, DEMO_PROTO_CONTENT);

  const after = fs.readFileSync(path.join(sampleProtoDir, "demo.proto"), "utf8");
  assert.equal(after, userEdited);
  assert.ok(!after.includes("rpc StreamUsers"));
});

test("ensureDemoProto upgrades known stale stock templates", () => {
  const root = tempDir("owlpost-proto-upgrade-");
  const preError = `syntax = "proto3";
package demo.v1;

service UserService {
  rpc CreateUser(CreateUserRequest) returns (CreateUserResponse);
}

message CreateUserRequest {
  string name = 1;
}
`;
  const sampleProtoDir = path.join(root, "collections", SAMPLE_COLLECTION_ID, "protos");
  fs.mkdirSync(sampleProtoDir, { recursive: true });
  fs.writeFileSync(path.join(sampleProtoDir, "demo.proto"), preError, "utf8");

  ensureDemoProto({ owlPostDir: root, userDataDir: path.join(root, "userData") }, DEMO_PROTO_CONTENT);

  const after = fs.readFileSync(path.join(sampleProtoDir, "demo.proto"), "utf8");
  assert.equal(after, DEMO_PROTO_CONTENT);
});

test("mergeProtosForCollection merges global and collection files", () => {
  const root = tempDir("owlpost-merge-");
  writeGlobalProtosAt(root, { "global.proto": "syntax = \"proto3\"; package g;" });
  writeCollectionProtosAt(root, SAMPLE_COLLECTION_ID, {
    "demo.proto": "syntax = \"proto3\"; package d;",
    "global.proto": "syntax = \"proto3\"; package collection_wins;",
  });
  const merged = mergeProtosForCollection(root, SAMPLE_COLLECTION_ID);
  assert.equal(Object.keys(merged).length, 2);
  assert.ok(merged["global.proto"].includes("collection_wins"));
  assert.ok(merged["demo.proto"].includes("package d"));
});

test("migrateLegacyFlatProtosIfNeeded moves flat protos to scoped dirs", () => {
  const root = tempDir("owlpost-migrate-");
  const userData = path.join(root, "userData");
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(path.join(root, "protos"), { recursive: true });
  fs.writeFileSync(path.join(root, "protos", "demo.proto"), DEMO_PROTO_CONTENT, "utf8");
  fs.writeFileSync(path.join(root, "protos", "shared.proto"), "syntax = \"proto3\"; package shared;", "utf8");

  migrateLegacyFlatProtosIfNeeded({ owlPostDir: root, userDataDir: userData });

  assert.ok(fs.existsSync(path.join(root, "collections", SAMPLE_COLLECTION_ID, "protos", "demo.proto")));
  assert.ok(fs.existsSync(path.join(globalProtosDir(root), "shared.proto")));
  assert.equal(readGlobalProtosAt(root)["shared.proto"]?.includes("package shared"), true);
});

test("buildLocalCollectionStats refreshes http count while preserving rpc metadata", () => {
  const collection = {
    requests: [
      { id: "1", method: "GET", url: "/a" },
      { id: "2", method: "GET", url: "/b" },
    ],
    stats: { httpRequestCount: 1, rpcMethodCount: 5, itemCount: 6, protosReady: true },
  };
  const stats = buildLocalCollectionStats(
    collection,
    collection.stats.rpcMethodCount,
    collection.stats.protosReady,
  );
  assert.equal(stats.httpRequestCount, 2);
  assert.equal(stats.rpcMethodCount, 5);
  assert.equal(stats.itemCount, 7);
  assert.equal(stats.protosReady, true);
});

test("sanitizeCollectionIdForPath rejects unsafe ids", () => {
  assert.equal(sanitizeCollectionIdForPath("sample"), "sample");
  assert.throws(() => sanitizeCollectionIdForPath("../evil"));
  assert.throws(() => sanitizeCollectionIdForPath("a/b"));
});

console.log("all local-workspace-core tests passed");
