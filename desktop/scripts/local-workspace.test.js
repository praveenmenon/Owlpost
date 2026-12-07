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
  mergeProtoTiers,
  dedupeProtoEntries,
  writeCollectionProtosAt,
  writeGlobalProtosAt,
  readGlobalProtosAt,
  globalProtosDir,
  migrateLegacyFlatProtosIfNeeded,
  writeCollectionV2At,
  readCollectionsAt,
  deleteCollectionAt,
  writeEnvironmentV2At,
  readEnvironmentsV2At,
  protoTreeHashAt,
  protoLoadCacheHit,
  missingProtoDependencies,
  cleanProtoCompileError,
  slugifyName,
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
  assert.equal(col.version, 1); // seed template; stored as v2 on disk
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
    fs.existsSync(path.join(owlPost, ".owlpost", "collections", "sample-collection", "protos", "demo.proto")),
  );
  assert.ok(fs.existsSync(path.join(owlPost, ".owlpost", "collections", "sample-collection", "owlpost.yml")));
  assert.equal(boot1.collections[0].version, 2);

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
  const fsYaml = fs.readFileSync(
    path.join(owlPost, ".owlpost", "collections", "sample-collection", "owlpost.yml"),
    "utf8",
  );
  assert.ok(fsYaml.includes(`sampleSeedVersion: ${CURRENT_SAMPLE_SEED_VERSION}`));
  const reqFiles = fs.readdirSync(
    path.join(owlPost, ".owlpost", "collections", "sample-collection", "requests"),
  );
  assert.equal(reqFiles.length, 4);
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
  const sampleProtoDir = path.join(root, ".owlpost", "collections", "sample-collection", "protos");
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
  const sampleProtoDir = path.join(root, ".owlpost", "collections", "sample-collection", "protos");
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

test("mergeProtosForCollection: collection basename shadows global flat file", () => {
  const root = tempDir("owlpost-merge-basename-");
  writeGlobalProtosAt(root, { "common.proto": 'syntax="proto3"; package global_common;' });
  writeCollectionProtosAt(root, SAMPLE_COLLECTION_ID, {
    "proto/common/common.proto": 'syntax="proto3"; package collection_common;',
    "proto/rpctest/rpctest.proto": 'syntax="proto3"; package rpctest;',
  });
  const merged = mergeProtosForCollection(root, SAMPLE_COLLECTION_ID);
  assert.deepEqual(Object.keys(merged).sort(), ["proto/common/common.proto", "proto/rpctest/rpctest.proto"]);
  assert.ok(merged["proto/common/common.proto"].includes("collection_common"));
});

test("mergeProtosForCollection: identical content under a different name survives for imports", () => {
  const root = tempDir("owlpost-merge-identical-");
  // Files import targets by NAME: a global shared.proto identical to the
  // collection's renamed.proto must stay importable; the compiler dedupes
  // the identical symbols itself.
  const same = 'syntax="proto3"; package common;';
  writeGlobalProtosAt(root, { "shared.proto": same });
  writeCollectionProtosAt(root, SAMPLE_COLLECTION_ID, { "renamed.proto": same });
  const merged = mergeProtosForCollection(root, SAMPLE_COLLECTION_ID);
  assert.deepEqual(Object.keys(merged).sort(), ["renamed.proto", "shared.proto"]);
});

test("mergeProtoTiers: protoRoot shadows global and collection shadows protoRoot", () => {
  const { files, shadowed } = mergeProtoTiers([
    { scope: "global", files: { "common.proto": "global", "types.proto": "global-types" } },
    { scope: "protoRoot", files: { "common/common.proto": "root", "root/types.proto": "root-types" } },
    { scope: "collection", files: { "a/types.proto": "collection-types" } },
  ]);
  assert.equal(files["common/common.proto"], "root"); // root beats global by basename
  assert.equal(files["a/types.proto"], "collection-types"); // collection beats root by basename
  assert.equal(files["common.proto"], undefined);
  assert.equal(files["types.proto"], undefined);
  assert.equal(files["root/types.proto"], undefined);
  assert.equal(shadowed.length, 3);
});

test("mergeProtoTiers: same-basename files within one scope both survive", () => {
  const { files, shadowed } = mergeProtoTiers([
    { scope: "global", files: { "g.proto": "g" } },
    {
      scope: "collection",
      files: { "admin/types.proto": "package admin;", "billing/types.proto": "package billing;" },
    },
  ]);
  assert.equal(files["admin/types.proto"], "package admin;");
  assert.equal(files["billing/types.proto"], "package billing;");
  assert.equal(shadowed.length, 0);
});

test("protoTreeHashAt ignores shadowed global edits but tracks the collection winner", () => {
  const root = tempDir("owlpost-hash-shadow-");
  writeGlobalProtosAt(root, { "common.proto": 'syntax="proto3"; package global_v1;' });
  writeCollectionProtosAt(root, SAMPLE_COLLECTION_ID, {
    "proto/common/common.proto": 'syntax="proto3"; package collection_v1;',
  });
  const h1 = protoTreeHashAt(root, SAMPLE_COLLECTION_ID);
  writeGlobalProtosAt(root, { "common.proto": 'syntax="proto3"; package global_v2;' });
  assert.equal(protoTreeHashAt(root, SAMPLE_COLLECTION_ID), h1); // shadowed: no reload churn
  writeCollectionProtosAt(root, SAMPLE_COLLECTION_ID, {
    "proto/common/common.proto": 'syntax="proto3"; package collection_v2;',
  });
  assert.notEqual(protoTreeHashAt(root, SAMPLE_COLLECTION_ID), h1);
});

test("dedupeProtoEntries collapses legacy+v2 duplicates, first (v2) wins", () => {
  const entries = dedupeProtoEntries([
    { name: "proto/common/common.proto", updatedAt: "2026-10-20T22:29:00.000Z" }, // v2 copy
    { name: "proto/rpctest/rpctest.proto", updatedAt: "2026-10-20T22:29:00.000Z" },
    { name: "proto/common/common.proto", updatedAt: "2026-06-23T14:12:00.000Z" }, // legacy copy
    { name: "proto/rpctest/rpctest.proto", updatedAt: "2026-06-23T14:12:00.000Z" },
  ]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].updatedAt, "2026-10-20T22:29:00.000Z");
  assert.equal(entries[1].updatedAt, "2026-10-20T22:29:00.000Z");
});

test("migrateLegacyFlatProtosIfNeeded moves flat protos to scoped dirs", () => {
  const root = tempDir("owlpost-migrate-");
  const userData = path.join(root, "userData");
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(path.join(root, "protos"), { recursive: true });
  fs.writeFileSync(path.join(root, "protos", "demo.proto"), DEMO_PROTO_CONTENT, "utf8");
  fs.writeFileSync(path.join(root, "protos", "shared.proto"), "syntax = \"proto3\"; package shared;", "utf8");

  migrateLegacyFlatProtosIfNeeded({ owlPostDir: root, userDataDir: userData });

  assert.ok(fs.existsSync(path.join(root, "collections", SAMPLE_COLLECTION_ID, "protos", "demo.proto"))); // legacy scoped dir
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

test("v2 write/read round-trip and delete (including no reseed of deleted sample)", () => {
  const root = tempDir("owlpost-v2-");
  const col = {
    version: 2, id: "c1", name: "Billing API", protoRoots: [],
    requests: [{ id: "r1", name: "Get User", method: "GET", url: "https://x/1", headers: [], body: [] }],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
  writeCollectionV2At(root, col);
  const cols = readCollectionsAt(root);
  assert.equal(cols.length, 1);
  assert.equal(cols[0].requests.length, 1);
  assert.equal(slugifyName("Billing API"), "billing-api");
  deleteCollectionAt(root, "c1");
  assert.equal(readCollectionsAt(root).length, 0);
});

test("v2 environments split secrets into .local.yml", () => {
  const root = tempDir("owlpost-env-");
  writeEnvironmentV2At(root, { name: "dev", variables: { baseUrl: "https://dev", apiKey: "shh" }, secretKeys: ["apiKey"] });
  const pub = fs.readFileSync(path.join(root, ".owlpost", "environments", "dev.yml"), "utf8");
  assert.ok(!pub.includes("shh"));
  const envs = readEnvironmentsV2At(root);
  assert.equal(envs[0].variables.apiKey, "shh");
  assert.ok(fs.existsSync(path.join(root, ".owlpost", ".gitignore")));
});

test("v2 collections whose names collide keep separate folders, rename keeps folder", () => {
  const root = tempDir("owlpost-slug-");
  const mk = (id, name) => ({
    version: 2, id, name, protoRoots: [],
    requests: [{ id: `req-${id}`, name: "Get User", method: "GET", url: "https://x/1", headers: [], body: [] }],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  });
  writeCollectionV2At(root, mk("c1", "Billing API"));
  // "Billing-API" slugifies to the same folder name as "Billing API".
  writeCollectionV2At(root, mk("c2", "Billing-API"));
  const cols = readCollectionsAt(root);
  assert.equal(cols.length, 2);
  assert.deepEqual(cols.map((c) => c.name).sort(), ["Billing API", "Billing-API"]);

  // Renaming without a slug must rewrite the folder it already owns.
  const renamed = { ...mk("c1", "Renamed"), requests: cols.find((c) => c.id === "c1").requests };
  writeCollectionV2At(root, renamed);
  const after = readCollectionsAt(root);
  assert.equal(after.length, 2);
  assert.equal(after.filter((c) => c.id === "c1")[0].name, "Renamed");

  // Two requests with the same name in one collection must not share a file.
  const dup = {
    version: 2, id: "c3", name: "Dup", protoRoots: [],
    requests: [
      { id: "r1", name: "Get User", method: "GET", url: "https://x/1", headers: [], body: [] },
      { id: "r2", name: "Get User", method: "POST", url: "https://x/2", headers: [], body: [] },
    ],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
  writeCollectionV2At(root, dup);
  assert.equal(readCollectionsAt(root).find((c) => c.id === "c3").requests.length, 2);
});

test("v2 env: clearing the last secret removes the stale .local.yml", () => {
  const root = tempDir("owlpost-env-clear-");
  writeEnvironmentV2At(root, { name: "dev", variables: { apiKey: "shh" }, secretKeys: ["apiKey"] });
  writeEnvironmentV2At(root, { name: "dev", variables: {}, secretKeys: [] });
  assert.ok(!fs.existsSync(path.join(root, ".owlpost", "environments", "dev.local.yml")));
  assert.deepEqual(readEnvironmentsV2At(root)[0].variables, {});
});

test("v2 env: reserved .local suffix is rejected (no secret-file collision)", () => {
  const root = tempDir("owlpost-env-local-");
  writeEnvironmentV2At(root, { name: "dev", variables: { apiKey: "shh" }, secretKeys: ["apiKey"] });
  assert.throws(() => writeEnvironmentV2At(root, { name: "dev.local", variables: { x: "1" } }));
  assert.equal(
    fs.readFileSync(path.join(root, ".owlpost", "environments", "dev.local.yml"), "utf8").includes("shh"),
    true,
  );
});

test("deleteCollectionAt rejects path-traversal ids before any unlink", () => {
  const root = tempDir("owlpost-del-");
  const sentinel = path.join(root, "target.json");
  fs.writeFileSync(sentinel, '{"keep":true}', "utf8");
  assert.throws(() => deleteCollectionAt(root, "../target"));
  assert.ok(fs.existsSync(sentinel));
});

test("read heals missing collection id; delete accepts undefined sentinel for single orphan", () => {
  const root = tempDir("owlpost-noid-");
  const colDir = path.join(root, ".owlpost", "collections", "orphan-imported");
  fs.mkdirSync(path.join(colDir, "requests"), { recursive: true });
  fs.writeFileSync(
    path.join(colDir, "owlpost.yml"),
    'name: "orphan imported"\nprotoRoots: []\nupdatedAt: "2026-01-01T00:00:00.000Z"\n',
    "utf8",
  );

  const listed = readCollectionsAt(root);
  assert.equal(listed.length, 1);
  assert.ok(listed[0].id && listed[0].id !== "undefined");
  assert.match(
    fs.readFileSync(path.join(colDir, "owlpost.yml"), "utf8"),
    /^id:/m,
  );

  // Fresh orphan (no id on disk) — UI historically sent String(undefined).
  fs.writeFileSync(
    path.join(colDir, "owlpost.yml"),
    'name: "orphan imported"\nprotoRoots: []\nupdatedAt: "2026-01-01T00:00:00.000Z"\n',
    "utf8",
  );
  deleteCollectionAt(root, "undefined");
  assert.equal(readCollectionsAt(root).length, 0);
});

test("writeCollectionV2At mints an id when omitted", () => {
  const root = tempDir("owlpost-mint-id-");
  const saved = writeCollectionV2At(root, {
    version: 2,
    name: "No Id Yet",
    protoRoots: [],
    requests: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.ok(saved.id);
  assert.equal(readCollectionsAt(root)[0].id, saved.id);
});

test("deleted sample does not recreate orphan demo.proto on boot", () => {
  const root = tempDir("owlpost-sample-deleted-");
  const userData = path.join(root, "userData");
  const owlPost = path.join(root, "OwlPost");
  ensureGuestWorkspaceAt({ owlPostDir: owlPost, userDataDir: userData }, DEMO_PROTO_CONTENT);
  deleteCollectionAt(owlPost, "sample");
  assert.ok(fs.existsSync(path.join(owlPost, ".owlpost", ".sample-deleted")));
  // A later boot must not recreate sample-collection/protos without owlpost.yml.
  ensureGuestWorkspaceAt({ owlPostDir: owlPost, userDataDir: userData }, DEMO_PROTO_CONTENT);
  assert.ok(!fs.existsSync(path.join(owlPost, ".owlpost", "collections", "sample-collection")));
  assert.equal(readCollectionsAt(owlPost).filter((c) => c.id === "sample").length, 0);
});

test("renamed sample is found by id and is not falsely reseeded", () => {
  const root = tempDir("owlpost-sample-rename-");
  const userData = path.join(root, "userData");
  const owlPost = path.join(root, "OwlPost");
  fs.mkdirSync(path.join(owlPost, "collections"), { recursive: true });
  // Simulate a user-renamed v1 sample that migrates into a non-default slug
  // (my-demo), then ensureGuestWorkspaceAt converts + checks seed version.
  fs.writeFileSync(
    path.join(owlPost, "collections", "sample.json"),
    JSON.stringify({
      version: 1,
      id: "sample",
      name: "My Demo",
      isSample: true,
      sampleSeedVersion: CURRENT_SAMPLE_SEED_VERSION,
      protoRoots: [],
      requests: [{ id: "custom", name: "Custom", method: "GET", url: "https://x", headers: [], body: [] }],
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
    }),
    "utf8",
  );
  ensureGuestWorkspaceAt({ owlPostDir: owlPost, userDataDir: userData }, DEMO_PROTO_CONTENT);
  const cols = readCollectionsAt(owlPost);
  const sample = cols.find((c) => c.id === "sample");
  assert.ok(sample);
  assert.equal(sample.name, "My Demo");
  assert.equal(sample.requests.length, 1);
  assert.equal(sample.requests[0].id, "custom");
  // Must not have been written under the hard-coded "sample-collection" slug.
  assert.ok(!fs.existsSync(path.join(owlPost, ".owlpost", "collections", "sample-collection")));
});

test("v1→v2 migration copies protos into the resolved (possibly suffixed) slug", () => {
  const root = tempDir("owlpost-migrate-proto-");
  const colsDir = path.join(root, "collections");
  fs.mkdirSync(colsDir, { recursive: true });
  const mk = (id, name, protoBody) => {
    fs.writeFileSync(
      path.join(colsDir, `${id}.json`),
      JSON.stringify({
        version: 1, id, name, protoRoots: [], requests: [],
        createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
      }),
      "utf8",
    );
    const protoDir = path.join(colsDir, id, "protos");
    fs.mkdirSync(protoDir, { recursive: true });
    fs.writeFileSync(path.join(protoDir, "svc.proto"), protoBody);
  };
  mk("c1", "Billing API", 'syntax="proto3"; package c1;');
  mk("c2", "Billing-API", 'syntax="proto3"; package c2;');
  // convertV1ToV2At is triggered via ensureGuestWorkspaceAt
  ensureGuestWorkspaceAt({ owlPostDir: root, userDataDir: path.join(root, "ud") }, DEMO_PROTO_CONTENT);
  const cols = readCollectionsAt(root).filter((c) => c.id === "c1" || c.id === "c2");
  assert.equal(cols.length, 2);
  const merged1 = mergeProtosForCollection(root, "c1");
  const merged2 = mergeProtosForCollection(root, "c2");
  assert.ok(Object.values(merged1).some((c) => c.includes("package c1")), merged1);
  assert.ok(Object.values(merged2).some((c) => c.includes("package c2")), merged2);
});

test("Go-written block scalars (yaml.v3 style) parse without dropping fields", () => {
  const root = tempDir("owlpost-yaml-");
  writeCollectionV2At(root, {
    version: 2, id: "c1", name: "C", protoRoots: [],
    requests: [{ id: "r1", name: "Unary Echo", method: "POST", url: "https://x/1", headers: [], body: [] }],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  });
  // Exactly what gopkg.in/yaml.v3 emits for a multiline rawJsonBody,
  // followed by more fields (the Go sidecar/MCP may have written this).
  const reqDir = path.join(root, ".owlpost", "collections", "c", "requests");
  fs.writeFileSync(
    path.join(reqDir, "unary-echo.yml"),
    [
      "id: r1",
      "name: Unary Echo",
      "method: POST",
      "url: https://x/1",
      "rawJsonBody: |",
      "    {",
      '      "echo": "hello"',
      "    }",
      "note: |-",
      "    line1",
      "    line2",
      "grpcFullMethod: demo.v1.Svc/Echo",
      "",
    ].join("\n"),
    "utf8",
  );
  const req = readCollectionsAt(root).find((c) => c.id === "c1").requests.find((r) => r.id === "r1");
  assert.equal(req.rawJsonBody, '{\n  "echo": "hello"\n}\n');
  assert.equal(req.note, "line1\nline2");
  assert.equal(req.grpcFullMethod, "demo.v1.Svc/Echo");
});

test("protoTreeHashAt changes when a protoRoot file changes", () => {
  const root = tempDir("owlpost-hash-");
  const src = path.join(root, "src");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "a.proto"), 'syntax="proto3"; package a;');
  writeCollectionV2At(root, {
    version: 2, id: "c1", name: "C", protoRoots: [src], requests: [],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const h1 = protoTreeHashAt(root, "c1");
  fs.writeFileSync(path.join(src, "a.proto"), 'syntax="proto3"; package b;');
  assert.notEqual(h1, protoTreeHashAt(root, "c1"));
});

test("compile error helpers name the missing dependency", () => {
  const raw = 'sidecar protos/load failed: HTTP 400 {"error":"failed to parse proto files: payment3_paymentmethod.proto:11:8: file not found: common/common.proto"}';
  assert.deepEqual(missingProtoDependencies(raw), ["common/common.proto"]);
  assert.equal(
    cleanProtoCompileError(new Error(raw)),
    "failed to parse proto files: payment3_paymentmethod.proto:11:8: file not found: common/common.proto",
  );
  assert.deepEqual(missingProtoDependencies("Local sidecar is not running"), []);
});

test("protoLoadCacheHit only hits for the last-loaded collection (sidecar registry is a singleton)", () => {
  const cache = { collectionId: "a", hash: "h1" };
  assert.equal(protoLoadCacheHit(cache, "a", "h1"), true);
  assert.equal(protoLoadCacheHit(cache, "a", "h2"), false); // files changed
  assert.equal(protoLoadCacheHit(cache, "b", "h1"), false); // other collection evicted the registry
  assert.equal(protoLoadCacheHit(null, "a", "h1"), false);
});

test("importedFrom and bundledProtos survive save/rename/save", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "owlpost-import-meta-"));
  writeCollectionV2At(root, {
    version: 2,
    id: "imp-1",
    name: "Shared",
    protoRoots: [],
    requests: [],
    importedFrom: { sourceId: "src-9", exportedAt: "2026-01-01T00:00:00Z", trustedHosts: [] },
    bundledProtos: ["common/money.proto"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const first = readCollectionsAt(root).find((c) => c.id === "imp-1");
  assert.equal(first.importedFrom.sourceId, "src-9");
  assert.deepEqual(first.bundledProtos, ["common/money.proto"]);
  writeCollectionV2At(root, { ...first, name: "Shared Renamed" });
  const second = readCollectionsAt(root).find((c) => c.id === "imp-1");
  assert.equal(second.name, "Shared Renamed");
  assert.equal(second.importedFrom.sourceId, "src-9");
  assert.deepEqual(second.bundledProtos, ["common/money.proto"]);
});

console.log("all local-workspace-core tests passed");
