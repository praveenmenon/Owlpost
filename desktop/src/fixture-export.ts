/**
 * Fixture export: pick a directory, inspect an existing owlpost.yaml, and
 * write only inside that directory. Does not log request content.
 */
import fs from "node:fs";
import path from "node:path";
import { parseYaml } from "./yaml-lite.js";

export const FIXTURE_MANIFEST_NAME = "owlpost.yaml";
export const MAX_MANIFEST_BYTES = 1 << 20;
export const MAX_PAYLOAD_BYTES = 4 << 20;
const MAX_PROTO_FILES = 5000;

export type InspectFixtureDirectoryInput = {
  dir?: unknown;
  rpc?: unknown;
  payload?: unknown;
};

export type InspectFixtureDirectoryResult = {
  dir: string;
  hasManifest: boolean;
  manifestText: string;
  metadata: Record<string, string>;
  protoPaths: string[];
  payloads: string[];
  payloadExists: boolean;
  protoPathsProvideRpc: boolean | null;
  parseError?: string;
};

export type ResolveFixtureProtoPathsInput = {
  fixtureDir?: unknown;
  protoFolders?: unknown;
};

export type WriteFixtureExportInput = {
  dir?: unknown;
  files?: unknown;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function realDirectory(dir: string): string {
  const abs = path.resolve(dir);
  if (!fs.existsSync(abs)) {
    throw new Error("fixture directory does not exist");
  }
  const real = fs.realpathSync(abs);
  const st = fs.statSync(real);
  if (!st.isDirectory()) {
    throw new Error("fixture path is not a directory");
  }
  return real;
}

export function isInsideDir(dir: string, target: string): boolean {
  const rel = path.relative(dir, target);
  if (!rel) return true;
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function assertInsideDir(dir: string, target: string): void {
  const dest = path.resolve(target);
  const parent = path.dirname(dest);
  if (!isInsideDir(dir, dest) && !isInsideDir(dir, parent) && path.resolve(parent) !== dir) {
    throw new Error("path is outside the fixture directory");
  }
  if (fs.existsSync(dest)) {
    const real = fs.realpathSync(dest);
    if (!isInsideDir(dir, real)) {
      throw new Error("path is outside the fixture directory");
    }
  }
}

export function cleanExportRelativePath(rel: string): string {
  const s = asString(rel).replace(/\\/g, "/");
  if (!s || s.includes("\0") || s.startsWith("/") || s.includes("..")) {
    throw new Error("invalid export path");
  }
  const cleaned = path.posix.normalize(s);
  if (cleaned.startsWith("..") || path.posix.isAbsolute(cleaned)) {
    throw new Error("export path is outside the fixture directory");
  }
  if (cleaned !== FIXTURE_MANIFEST_NAME && !cleaned.endsWith(".json")) {
    throw new Error("only owlpost.yaml and JSON payloads can be written");
  }
  return cleaned;
}

export function findGitRoot(start: string): string | null {
  let cur = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(cur, ".git"))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

export function relativeProtoPath(fixtureDir: string, protoDir: string): string {
  const from = fs.realpathSync(path.resolve(fixtureDir));
  const to = fs.realpathSync(path.resolve(protoDir));
  let rel = path.relative(from, to);
  if (!rel) rel = ".";
  rel = rel.split(path.sep).join("/");
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    throw new Error("Proto folder is not on the same drive as the fixture directory");
  }
  if (rel.includes("\\")) {
    throw new Error("proto path must use forward slashes");
  }
  return rel;
}

export function protoFoldersInSameRepo(fixtureDir: string, protoFolders: string[]): string[] {
  const root = findGitRoot(fixtureDir);
  if (!root) return [];
  const realRoot = path.resolve(root);
  const out: string[] = [];
  for (const folder of protoFolders) {
    const abs = path.resolve(folder);
    if (!fs.existsSync(abs)) continue;
    const folderRoot = findGitRoot(abs);
    if (!folderRoot) continue;
    if (path.resolve(folderRoot) === realRoot) out.push(abs);
  }
  return out;
}

export function resolveFixtureProtoPaths(input: ResolveFixtureProtoPathsInput): {
  protoPaths: string[];
} {
  const fixtureDir = asString(input.fixtureDir);
  if (!fixtureDir) throw new Error("fixture directory is required");
  const folders = Array.isArray(input.protoFolders)
    ? input.protoFolders.map((p) => asString(p)).filter(Boolean)
    : [];
  const protoPaths = folders.map((folder) => relativeProtoPath(fixtureDir, folder));
  return { protoPaths };
}

export type InspectedManifest = {
  metadata: Record<string, string>;
  protoPaths: string[];
  payloads: string[];
};

export function inspectManifestText(text: string): InspectedManifest {
  const parsed = parseYaml(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("owlpost.yaml is not a mapping");
  }
  const obj = parsed as Record<string, unknown>;
  const metadata: Record<string, string> = {};
  if (obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)) {
    for (const [k, v] of Object.entries(obj.metadata as Record<string, unknown>)) {
      metadata[k] = String(v ?? "");
    }
  }
  const protoPaths: string[] = [];
  if (Array.isArray(obj.protoPaths)) {
    for (const p of obj.protoPaths) protoPaths.push(String(p));
  }
  const payloads: string[] = [];
  if (Array.isArray(obj.fixtures)) {
    for (const f of obj.fixtures) {
      if (f && typeof f === "object" && "payload" in (f as object)) {
        payloads.push(String((f as { payload: unknown }).payload));
      }
    }
  }
  return { metadata, protoPaths, payloads };
}

function stripProtoComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

export function protoTextProvidesRpc(text: string, rpc: string): boolean {
  const name = rpc.trim().replace(/^\/+/, "");
  const slash = name.lastIndexOf("/");
  if (slash < 0) return false;
  const serviceFull = name.slice(0, slash);
  const method = name.slice(slash + 1);
  if (!serviceFull || !method) return false;
  const lastDot = serviceFull.lastIndexOf(".");
  const pkg = lastDot >= 0 ? serviceFull.slice(0, lastDot) : "";
  const service = lastDot >= 0 ? serviceFull.slice(lastDot + 1) : serviceFull;
  const body = stripProtoComments(text);
  if (pkg && !new RegExp(`(^|\\s)package\\s+${escapeRegExp(pkg)}\\s*;`).test(body)) {
    return false;
  }
  if (!new RegExp(`\\bservice\\s+${escapeRegExp(service)}\\b`).test(body)) return false;
  return new RegExp(`\\brpc\\s+${escapeRegExp(method)}\\b`).test(body);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function skipWalkName(name: string): boolean {
  return name.startsWith(".") || name === "node_modules" || name === "vendor";
}

export function protoPathsProvideRpc(fixtureDir: string, protoPaths: string[], rpc: string): boolean {
  if (!rpc.trim() || protoPaths.length === 0) return false;
  const realDir = realDirectory(fixtureDir);
  let files = 0;
  const visit = (abs: string): boolean => {
    if (files >= MAX_PROTO_FILES) return false;
    let st: fs.Stats;
    try {
      st = fs.statSync(abs);
    } catch {
      return false;
    }
    if (st.isFile()) {
      if (!abs.endsWith(".proto")) return false;
      files += 1;
      try {
        const text = fs.readFileSync(abs, "utf8");
        if (Buffer.byteLength(text, "utf8") > MAX_PAYLOAD_BYTES) return false;
        return protoTextProvidesRpc(text, rpc);
      } catch {
        return false;
      }
    }
    if (!st.isDirectory()) return false;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const ent of entries) {
      if (skipWalkName(ent.name)) continue;
      if (visit(path.join(abs, ent.name))) return true;
      if (files >= MAX_PROTO_FILES) return false;
    }
    return false;
  };

  for (const rel of protoPaths) {
    const p = asString(rel).replace(/\\/g, "/");
    if (!p || p.includes("\0") || path.isAbsolute(p) || path.win32.isAbsolute(p)) continue;
    const abs = path.resolve(realDir, p.split("/").join(path.sep));
    if (visit(abs)) return true;
  }
  return false;
}

function payloadExistsInDir(realDir: string, payload: string, listed: string[]): boolean {
  const name = asString(payload).replace(/\\/g, "/");
  if (!name) return false;
  if (listed.includes(name)) return true;
  try {
    const cleaned = cleanExportRelativePath(name);
    const dest = path.join(realDir, cleaned);
    if (!fs.existsSync(dest)) return false;
    const real = fs.realpathSync(dest);
    return isInsideDir(realDir, real);
  } catch {
    return listed.includes(name);
  }
}

function readCapped(filePath: string, max: number): string {
  const st = fs.statSync(filePath);
  if (st.isDirectory()) throw new Error(`${path.basename(filePath)} is a directory`);
  if (st.size > max) throw new Error(`file exceeds the ${max} byte limit`);
  const data = fs.readFileSync(filePath);
  if (data.length > max) throw new Error(`file exceeds the ${max} byte limit`);
  return data.toString("utf8");
}

export function inspectFixtureDirectory(
  input: InspectFixtureDirectoryInput,
): InspectFixtureDirectoryResult {
  const dir = asString(input.dir);
  if (!dir) throw new Error("fixture directory is required");
  const realDir = realDirectory(dir);
  const manifestPath = path.join(realDir, FIXTURE_MANIFEST_NAME);
  const rpc = asString(input.rpc);
  const payload = asString(input.payload);

  const empty: InspectFixtureDirectoryResult = {
    dir: realDir,
    hasManifest: false,
    manifestText: "",
    metadata: {},
    protoPaths: [],
    payloads: [],
    payloadExists: false,
    protoPathsProvideRpc: null,
  };

  if (!fs.existsSync(manifestPath)) {
    return {
      ...empty,
      payloadExists: payloadExistsInDir(realDir, payload, []),
    };
  }

  let manifestText: string;
  try {
    manifestText = readCapped(manifestPath, MAX_MANIFEST_BYTES);
  } catch (err) {
    return {
      ...empty,
      hasManifest: true,
      parseError: err instanceof Error ? err.message : String(err),
    };
  }

  try {
    const inspected = inspectManifestText(manifestText);
    return {
      dir: realDir,
      hasManifest: true,
      manifestText,
      metadata: inspected.metadata,
      protoPaths: inspected.protoPaths,
      payloads: inspected.payloads,
      payloadExists: payloadExistsInDir(realDir, payload, inspected.payloads),
      protoPathsProvideRpc: rpc ? protoPathsProvideRpc(realDir, inspected.protoPaths, rpc) : null,
    };
  } catch (err) {
    return {
      ...empty,
      hasManifest: true,
      manifestText,
      parseError: err instanceof Error ? err.message : String(err),
      payloadExists: payloadExistsInDir(realDir, payload, []),
    };
  }
}

export function writeFixtureExport(input: WriteFixtureExportInput): {
  ok: true;
  dir: string;
  written: string[];
} {
  const dir = asString(input.dir);
  if (!dir) throw new Error("fixture directory is required");
  if (!Array.isArray(input.files) || input.files.length === 0) {
    throw new Error("no files to write");
  }
  if (input.files.length > 8) throw new Error("too many files");

  const realDir = realDirectory(dir);
  const planned: { dest: string; temp: string; content: string }[] = [];
  for (const file of input.files) {
    if (!file || typeof file !== "object") throw new Error("invalid file entry");
    const rec = file as { relativePath?: unknown; content?: unknown };
    const rel = cleanExportRelativePath(asString(rec.relativePath));
    if (typeof rec.content !== "string") throw new Error("invalid file content");
    const max = rel === FIXTURE_MANIFEST_NAME ? MAX_MANIFEST_BYTES : MAX_PAYLOAD_BYTES;
    if (Buffer.byteLength(rec.content, "utf8") > max) {
      throw new Error(`${rel} exceeds the ${max} byte limit`);
    }
    const dest = path.join(realDir, ...rel.split("/"));
    assertInsideDir(realDir, dest);
    const temp = `${dest}.owlpost-tmp-${process.pid}`;
    assertInsideDir(realDir, temp);
    planned.push({ dest, temp, content: rec.content });
  }

  const temps: string[] = [];
  try {
    for (const item of planned) {
      fs.writeFileSync(item.temp, item.content, { encoding: "utf8", flag: "wx" });
      temps.push(item.temp);
    }
    const written: string[] = [];
    for (const item of planned) {
      try {
        fs.renameSync(item.temp, item.dest);
      } catch {
        fs.copyFileSync(item.temp, item.dest);
        fs.unlinkSync(item.temp);
      }
      written.push(item.dest);
    }
    return { ok: true, dir: realDir, written };
  } catch (err) {
    for (const temp of temps) {
      try {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
      } catch {
        // ignore cleanup
      }
    }
    throw err;
  }
}

