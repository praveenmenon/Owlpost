/**
 * Unit tests for mcp-config (run after `npm run build` in desktop/).
 * Usage: node scripts/mcp-config.test.js
 */

const assert = require("node:assert/strict");
const path = require("node:path");

const { buildMcpSetup, buildMcpServerLaunch } = require("../out/mcp-config.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function clientById(clients, id) {
  const client = clients.find((c) => c.id === id);
  assert.ok(client, `expected client ${id}`);
  return client;
}

const SIDECAR = "/Applications/Owlpost.app/Contents/Resources/sidecar/owlpost-sidecar";
const DEFAULT_HOME = path.join(require("node:os").homedir(), "OwlPost");

console.log("mcp-config tests");

test("buildMcpClientSetups emits seven clients", () => {
  const result = buildMcpSetup({
    sidecarPath: SIDECAR,
    owlPostHome: DEFAULT_HOME,
    isPackaged: true,
  });

  assert.equal(result.sidecarAvailable, true);
  assert.equal(result.clients.length, 7);

  const ids = result.clients.map((c) => c.id);
  assert.deepEqual(ids, [
    "cursor",
    "claude_desktop",
    "vscode",
    "claude_code",
    "codex",
    "kiro",
    "copilot_cli",
  ]);
});

test("cursor and claude_desktop use mcpServers JSON with --mcp-stdio", () => {
  const result = buildMcpSetup({
    sidecarPath: SIDECAR,
    owlPostHome: DEFAULT_HOME,
    isPackaged: true,
  });

  for (const id of ["cursor", "claude_desktop", "kiro"]) {
    const client = clientById(result.clients, id);
    assert.equal(client.copyKind, "json");
    assert.equal(client.mergeObjectKey, "mcpServers");
    const parsed = JSON.parse(client.copyText);
    assert.equal(parsed.mcpServers.owlpost.command, SIDECAR);
    assert.deepEqual(parsed.mcpServers.owlpost.args, ["--mcp-stdio"]);
  }
});

test("vscode uses servers shape with type stdio", () => {
  const result = buildMcpSetup({
    sidecarPath: SIDECAR,
    owlPostHome: DEFAULT_HOME,
    isPackaged: true,
  });
  const vscode = clientById(result.clients, "vscode");
  assert.equal(vscode.mergeObjectKey, "servers");
  const parsed = JSON.parse(vscode.copyText);
  assert.ok(parsed.servers, "expected servers key");
  assert.equal(parsed.mcpServers, undefined);
  assert.equal(parsed.servers.owlpost.type, "stdio");
  assert.equal(parsed.servers.owlpost.command, SIDECAR);
  assert.deepEqual(parsed.servers.owlpost.args, ["--mcp-stdio"]);
});

test("copilot_cli includes type stdio and tools wildcard", () => {
  const result = buildMcpSetup({
    sidecarPath: SIDECAR,
    owlPostHome: DEFAULT_HOME,
    isPackaged: true,
  });
  const copilot = clientById(result.clients, "copilot_cli");
  const parsed = JSON.parse(copilot.copyText);
  assert.equal(parsed.mcpServers.owlpost.type, "stdio");
  assert.deepEqual(parsed.mcpServers.owlpost.tools, ["*"]);
});

test("shell clients include sidecar path and --mcp-stdio", () => {
  const result = buildMcpSetup({
    sidecarPath: SIDECAR,
    owlPostHome: DEFAULT_HOME,
    isPackaged: true,
  });
  const claudeCode = clientById(result.clients, "claude_code");
  const codex = clientById(result.clients, "codex");
  assert.equal(claudeCode.copyKind, "shell");
  assert.equal(claudeCode.mergeObjectKey, null);
  assert.match(claudeCode.copyText, /claude mcp add/);
  assert.match(claudeCode.copyText, /--mcp-stdio/);
  assert.match(claudeCode.copyText, /owlpost-sidecar/);

  assert.equal(codex.copyKind, "shell");
  assert.match(codex.copyText, /codex mcp add owlpost/);
  assert.match(codex.copyText, /--mcp-stdio/);
});

test("buildMcpServerLaunch ignores OWLPOST_HOME env for default desktop workspace", () => {
  const prev = process.env.OWLPOST_HOME;
  process.env.OWLPOST_HOME = "/custom/from-env";
  try {
    const launch = buildMcpServerLaunch("/tmp/owlpost-sidecar", DEFAULT_HOME);
    assert.equal(launch.env, undefined);
  } finally {
    if (prev === undefined) delete process.env.OWLPOST_HOME;
    else process.env.OWLPOST_HOME = prev;
  }
});

test("buildMcpSetup omits OWLPOST_HOME env for default workspace", () => {
  const launch = buildMcpServerLaunch("/tmp/owlpost-sidecar", DEFAULT_HOME);
  assert.equal(launch.env, undefined);
});

test("buildMcpSetup includes OWLPOST_HOME when workspace is non-default", () => {
  const customHome = "/custom/owl-workspace";
  const result = buildMcpSetup({
    sidecarPath: "/tmp/owlpost-sidecar",
    owlPostHome: customHome,
    isPackaged: false,
  });
  const cursor = clientById(result.clients, "cursor");
  const parsed = JSON.parse(cursor.copyText);
  assert.deepEqual(parsed.mcpServers.owlpost.env, { OWLPOST_HOME: customHome });
});

test("buildMcpSetup returns error when sidecar path is null", () => {
  const result = buildMcpSetup({
    sidecarPath: null,
    owlPostHome: DEFAULT_HOME,
    isPackaged: false,
  });
  assert.equal(result.sidecarAvailable, false);
  assert.equal(result.clients.length, 7);
  assert.equal(result.clients[0].copyText, "");
  assert.match(result.errorMessage || "", /make build-sidecar/i);
});

test("buildMcpSetup packaged error mentions reinstall", () => {
  const result = buildMcpSetup({
    sidecarPath: null,
    owlPostHome: DEFAULT_HOME,
    isPackaged: true,
  });
  assert.match(result.errorMessage || "", /reinstall/i);
});

if (process.platform === "win32") {
  test("claude_code shell uses cmd /c on Windows", () => {
    const result = buildMcpSetup({
      sidecarPath: "C:\\Program Files\\Owlpost\\owlpost-sidecar.exe",
      owlPostHome: DEFAULT_HOME,
      isPackaged: true,
    });
    const claudeCode = clientById(result.clients, "claude_code");
    assert.match(claudeCode.copyText, /cmd \/c/);
  });
}

console.log("all mcp-config tests passed");
