/**
 * Unit tests for fixture export path safety and conflict handling.
 * Usage: node scripts/fixture-export.test.js  (after npm run build)
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  cleanExportRelativePath,
  findGitRoot,
  fixtureExportIO,
  inspectFixtureDirectory,
  inspectManifestText,
  protoTextProvidesRpc,
  relativeProtoPath,
  writeFixtureExport,
  FIXTURE_MANIFEST_NAME,
} = require("../out/fixture-export.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "owlpost-fx-"));
}

function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const dest = path.join(root, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
}

console.log("fixture-export tests");

test("cleanExportRelativePath rejects path escape", () => {
  assert.equal(cleanExportRelativePath("create-order.json"), "create-order.json");
  assert.equal(cleanExportRelativePath("owlpost.yaml"), "owlpost.yaml");
  assert.throws(() => cleanExportRelativePath("../secret.json"));
  assert.throws(() => cleanExportRelativePath("/tmp/x.json"));
  assert.throws(() => cleanExportRelativePath("notes.txt"));
});

test("writeFixtureExport writes only inside the picked directory", () => {
  const dir = tempDir();
  const outside = path.join(dir, "..", `outside-${process.pid}.json`);
  const result = writeFixtureExport({
    dir,
    files: [
      { relativePath: "create-order.json", content: "{}\n" },
      { relativePath: "owlpost.yaml", content: "version: 1\n" },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, "create-order.json"), "utf8"), "{}\n");
  assert.equal(fs.readFileSync(path.join(dir, FIXTURE_MANIFEST_NAME), "utf8"), "version: 1\n");
  assert.equal(fs.existsSync(outside), false);
});

test("writeFixtureExport refuses a path outside the directory and leaves the manifest unchanged", () => {
  const dir = tempDir();
  const manifest = `version: 1
protoPaths:
  - ..
fixtures:
  - payload: keep.json
    rpc: demo.v1.UserService/GetUser
`;
  fs.writeFileSync(path.join(dir, FIXTURE_MANIFEST_NAME), manifest);
  fs.writeFileSync(path.join(dir, "keep.json"), '{"ok":true}\n');
  assert.throws(() =>
    writeFixtureExport({
      dir,
      files: [{ relativePath: "../escape.json", content: "secret" }],
    }),
  );
  assert.equal(fs.readFileSync(path.join(dir, FIXTURE_MANIFEST_NAME), "utf8"), manifest);
  assert.equal(fs.readFileSync(path.join(dir, "keep.json"), "utf8"), '{"ok":true}\n');
  assert.equal(fs.existsSync(path.join(dir, "..", "escape.json")), false);
});

test("inspectFixtureDirectory reports payload conflict and existing metadata", () => {
  const dir = tempDir();
  const manifest = `version: 1
protoPaths:
  - ..
metadata:
  authorization: "Bearer {{OLD}}"
fixtures:
  - payload: create-order.json
    rpc: orders.v1.OrderService/CreateOrder
`;
  fs.writeFileSync(path.join(dir, FIXTURE_MANIFEST_NAME), manifest);
  fs.writeFileSync(path.join(dir, "create-order.json"), '{"id":"1"}\n');
  const info = inspectFixtureDirectory({
    dir,
    rpc: "orders.v1.OrderService/CreateOrder",
    payload: "create-order.json",
  });
  assert.equal(info.hasManifest, true);
  assert.equal(info.payloadExists, true);
  assert.equal(info.metadata.authorization, "Bearer {{OLD}}");
  assert.deepEqual(info.protoPaths, [".."]);
  assert.equal(info.manifestText, manifest);
});

test("inspect does not write when a conflict would later abort export", () => {
  const dir = tempDir();
  const manifest = "version: 1\nfixtures:\n  - payload: a.json\n    rpc: svc/M\n";
  fs.writeFileSync(path.join(dir, FIXTURE_MANIFEST_NAME), manifest);
  inspectFixtureDirectory({ dir, payload: "a.json", rpc: "svc/M" });
  assert.equal(fs.readFileSync(path.join(dir, FIXTURE_MANIFEST_NAME), "utf8"), manifest);
});

test("relativeProtoPath uses forward slashes", () => {
  const repo = tempDir();
  const proto = path.join(repo, "proto");
  const fixtures = path.join(proto, "orders", "v1", "fixtures");
  fs.mkdirSync(fixtures, { recursive: true });
  const rel = relativeProtoPath(fixtures, proto);
  assert.equal(rel, "../../..");
});

test("findGitRoot walks up to .git", () => {
  const repo = tempDir();
  fs.mkdirSync(path.join(repo, ".git"));
  const nested = path.join(repo, "proto", "fixtures");
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(findGitRoot(nested), repo);
});

test("protoTextProvidesRpc matches package, service, and method", () => {
  const proto = `
syntax = "proto3";
package orders.v1;
service OrderService {
  rpc CreateOrder (CreateOrderRequest) returns (Order);
}
`;
  assert.equal(protoTextProvidesRpc(proto, "orders.v1.OrderService/CreateOrder"), true);
  assert.equal(protoTextProvidesRpc(proto, "orders.v1.OrderService/GetOrder"), false);
});

test("protoTextProvidesRpc requires the method to belong to the named service", () => {
  const proto = `
syntax = "proto3";
package p;
service A {
  rpc Foo (Req) returns (Res);
}
service B {
  rpc Bar (Req) returns (Res);
}
`;
  assert.equal(protoTextProvidesRpc(proto, "p.A/Foo"), true);
  assert.equal(protoTextProvidesRpc(proto, "p.B/Bar"), true);
  assert.equal(protoTextProvidesRpc(proto, "p.A/Bar"), false);
  assert.equal(protoTextProvidesRpc(proto, "p.B/Foo"), false);
});

test("inspectManifestText ignores inline comments on protoPaths", () => {
  const inspected = inspectManifestText(`version: 1
protoPaths:
  - ../proto # shared definitions
fixtures:
  - payload: a.json
    rpc: demo.v1.S/M
`);
  assert.deepEqual(inspected.protoPaths, ["../proto"]);
});

test("inspectManifestText keeps hashes inside YAML block scalars", () => {
  const inspected = inspectManifestText(`version: 1
metadata:
  note: |
    keep this # not a comment
protoPaths:
  - ../proto # shared
fixtures:
  - payload: a.json
    rpc: demo.v1.S/M
`);
  assert.equal(inspected.metadata.note, "keep this # not a comment\n");
  assert.deepEqual(inspected.protoPaths, ["../proto"]);
});

test("inspectFixtureDirectory treats commented protoPaths as providing the RPC", () => {
  const dir = tempDir();
  const protoDir = path.join(dir, "proto");
  writeTree(protoDir, {
    "s.proto": `syntax = "proto3";
package demo.v1;
service S {
  rpc M (Req) returns (Res);
}
`,
  });
  const fixtures = path.join(dir, "fixtures");
  fs.mkdirSync(fixtures);
  fs.writeFileSync(
    path.join(fixtures, FIXTURE_MANIFEST_NAME),
    `version: 1
protoPaths:
  - ../proto # shared definitions
fixtures:
  - payload: a.json
    rpc: demo.v1.S/M
`,
  );
  const info = inspectFixtureDirectory({
    dir: fixtures,
    rpc: "demo.v1.S/M",
    payload: "a.json",
  });
  assert.deepEqual(info.protoPaths, ["../proto"]);
  assert.equal(info.protoPathsProvideRpc, true);
});

test("writeFixtureExport refuses a dest whose parent symlink escapes the directory", () => {
  const dir = tempDir();
  const outside = tempDir();
  const linked = path.join(dir, "linked");
  fs.symlinkSync(outside, linked);
  assert.throws(() =>
    writeFixtureExport({
      dir,
      files: [{ relativePath: "linked/leak.json", content: "secret\n" }],
    }),
  );
  assert.equal(fs.existsSync(path.join(outside, "leak.json")), false);
  assert.equal(fs.existsSync(path.join(outside, `leak.json.owlpost-tmp-${process.pid}`)), false);
});

test("writeFixtureExport restores earlier files if a later replace fails", () => {
  const dir = tempDir();
  const payload = path.join(dir, "create-order.json");
  const manifest = path.join(dir, FIXTURE_MANIFEST_NAME);
  fs.writeFileSync(payload, '{"old":true}\n');
  fs.writeFileSync(manifest, "version: 1\n");
  const orig = fixtureExportIO.replaceFile;
  let calls = 0;
  fixtureExportIO.replaceFile = (temp, dest) => {
    calls += 1;
    if (calls === 2) throw new Error("simulated replace failure");
    return orig(temp, dest);
  };
  try {
    assert.throws(() =>
      writeFixtureExport({
        dir,
        files: [
          { relativePath: "create-order.json", content: '{"new":true}\n' },
          { relativePath: FIXTURE_MANIFEST_NAME, content: "version: 2\n" },
        ],
      }),
    );
  } finally {
    fixtureExportIO.replaceFile = orig;
  }
  assert.equal(fs.readFileSync(payload, "utf8"), '{"old":true}\n');
  assert.equal(fs.readFileSync(manifest, "utf8"), "version: 1\n");
  const leftovers = fs.readdirSync(dir).filter((n) => n.includes("owlpost-tmp") || n.includes("owlpost-bak"));
  assert.deepEqual(leftovers, []);
});

test("protoPathsProvideRpc is true when the RPC is under a relative proto path", () => {
  const dir = tempDir();
  const protoDir = path.join(dir, "proto");
  writeTree(protoDir, {
    "orders.proto": `syntax = "proto3";
package orders.v1;
service OrderService {
  rpc CreateOrder (CreateOrderRequest) returns (Order);
}
`,
  });
  const fixtures = path.join(dir, "fixtures");
  fs.mkdirSync(fixtures);
  fs.writeFileSync(
    path.join(fixtures, FIXTURE_MANIFEST_NAME),
    `version: 1
protoPaths:
  - ../proto
fixtures:
  - payload: create-order.json
    rpc: orders.v1.OrderService/CreateOrder
`,
  );
  const info = inspectFixtureDirectory({
    dir: fixtures,
    rpc: "orders.v1.OrderService/CreateOrder",
    payload: "create-order.json",
  });
  assert.equal(info.protoPathsProvideRpc, true);

  const missing = inspectFixtureDirectory({
    dir: fixtures,
    rpc: "orders.v1.OrderService/GetOrder",
    payload: "get-order.json",
  });
  assert.equal(missing.protoPathsProvideRpc, false);
});

console.log("fixture-export tests passed");
