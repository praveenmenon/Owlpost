import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { buildSampleCollection, CURRENT_SAMPLE_SEED_VERSION } from "./sample-collection-seed";
import { emitYaml, parseYaml } from "./yaml-lite";

export { buildSampleCollection, CURRENT_SAMPLE_SEED_VERSION };

export const DEMO_PROTO_FILENAME = "demo.proto";
export const SAMPLE_COLLECTION_FILENAME = "sample.json";
export const SAMPLE_COLLECTION_ID = "sample";

export interface LocalCollectionStats {
  httpRequestCount: number;
  rpcMethodCount: number;
  itemCount: number;
  protosReady: boolean;
}

export interface LocalImportedFrom {
  sourceId: string;
  exportedAt: string;
  trustedHosts?: string[];
}

export interface LocalCollectionFile {
  version: 1 | 2;
  id: string;
  slug?: string;
  name: string;
  description?: string;
  isSample?: boolean;
  demoEndpointPending?: boolean;
  sampleSeedVersion?: number;
  protoRoots: string[];
  variables?: Record<string, string>;
  requests: Array<Record<string, unknown>>;
  stats?: LocalCollectionStats;
  importedFrom?: LocalImportedFrom;
  bundledProtos?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceLayout {
  owlPostDir: string;
  userDataDir: string;
}

export interface GuestWorkspaceBootstrap {
  installId: string;
  owlPostDir: string;
  protos: Record<string, string>;
  collections: LocalCollectionFile[];
}

export type GuestProtoScope = "global" | "collection";

export function owlPostProtosDir(owlPostDir: string): string {
  return path.join(owlPostDir, "protos");
}

export function globalProtosDir(owlPostDir: string): string {
  return path.join(owlPostProtosDir(owlPostDir), "global");
}

export function owlPostCollectionsDir(owlPostDir: string): string {
  return path.join(owlPostDir, "collections");
}

export function collectionProtosDir(owlPostDir: string, collectionId: string): string {
  const safeId = sanitizeCollectionIdForPath(collectionId);
  return path.join(owlPostCollectionsDir(owlPostDir), safeId, "protos");
}

// ---- v2 layout: ~/OwlPost/.owlpost/ (docs/collection-format-v2.md) ----

export function owlPostV2Dir(owlPostDir: string): string {
  return path.join(owlPostDir, ".owlpost");
}

export function v2CollectionsDir(owlPostDir: string): string {
  return path.join(owlPostV2Dir(owlPostDir), "collections");
}

export function v2CollectionDir(owlPostDir: string, slug: string): string {
  return path.join(v2CollectionsDir(owlPostDir), slug);
}

export function v2GlobalProtosDir(owlPostDir: string): string {
  return path.join(owlPostV2Dir(owlPostDir), "protos", "global");
}

export function v2EnvironmentsDir(owlPostDir: string): string {
  return path.join(owlPostV2Dir(owlPostDir), "environments");
}

export function slugifyName(name: string): string {
  const s = String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "collection";
}

export function v2CollectionProtosDir(owlPostDir: string, slug: string): string {
  return path.join(v2CollectionDir(owlPostDir, slug), "protos");
}

export function installIdFilePath(userDataDir: string): string {
  return path.join(userDataDir, "install-id.json");
}

export function workspaceMigrationsFilePath(userDataDir: string): string {
  return path.join(userDataDir, "workspace-migrations.json");
}

export function secretsDirPath(userDataDir: string): string {
  return path.join(userDataDir, "secrets");
}

export function sanitizeCollectionIdForPath(collectionId: string): string {
  const id = String(collectionId || "").trim();
  if (!id) {
    throw new Error("collection id is required");
  }
  if (id.includes("\0") || id.includes("/") || id.includes("\\") || id === "." || id === "..") {
    throw new Error("invalid collection id for path");
  }
  return id;
}

export function getOrCreateInstallIdAt(userDataDir: string): string {
  const filePath = installIdFilePath(userDataDir);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as { installId?: string };
      if (parsed.installId && typeof parsed.installId === "string") {
        return parsed.installId;
      }
    }
  } catch {
    // fall through to create
  }
  const installId = randomUUID();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ installId, createdAt: new Date().toISOString() }, null, 2), "utf8");
  return installId;
}

export function ensureWorkspaceLayout(layout: WorkspaceLayout): void {
  fs.mkdirSync(globalProtosDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(v2GlobalProtosDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(owlPostCollectionsDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(v2CollectionsDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(v2EnvironmentsDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(secretsDirPath(layout.userDataDir), { recursive: true });
}

/** Resolve the sample's actual v2 folder (by stable id), not a hard-coded name slug. */
function sampleSlugAt(owlPostDir: string): string {
  return findV2SlugForCollection(owlPostDir, SAMPLE_COLLECTION_ID) || slugifyName("Sample Collection");
}

function shouldReseedSample(owlPostDir: string): boolean {
  if (fs.existsSync(path.join(owlPostV2Dir(owlPostDir), ".sample-deleted"))) return false;
  // Locate by stable id: a user-renamed v1 sample migrates into a different
  // directory than slugify("Sample Collection"), and checking only the
  // hard-coded path would falsely reseed and wipe customized requests.
  const slug = findV2SlugForCollection(owlPostDir, SAMPLE_COLLECTION_ID);
  if (slug) {
    try {
      const existing = parseYaml(
        fs.readFileSync(path.join(v2CollectionDir(owlPostDir, slug), "owlpost.yml"), "utf8"),
      ) as LocalCollectionFile;
      if (!existing.isSample) return false;
      return (existing.sampleSeedVersion ?? 1) < CURRENT_SAMPLE_SEED_VERSION;
    } catch {
      return true;
    }
  }
  return true;
}

export function seedSampleIfNeeded(layout: WorkspaceLayout, demoProtoContent: string): void {
  // Honor .sample-deleted before ensureDemoProto: otherwise every boot
  // recreates sample-collection/protos/demo.proto (no owlpost.yml), and a
  // later collection named "Sample Collection" inherits that leftover proto.
  if (fs.existsSync(path.join(owlPostV2Dir(layout.owlPostDir), ".sample-deleted"))) {
    return;
  }
  ensureDemoProto(layout, demoProtoContent);
  if (shouldReseedSample(layout.owlPostDir)) {
    const sample = buildSampleCollection() as unknown as LocalCollectionFile;
    sample.stats = buildLocalCollectionStats(sample);
    writeCollectionV2At(layout.owlPostDir, sample);
  }
}

export function demoProtoIsKnownStaleStock(content: string, currentTemplate: string): boolean {
  if (content.trim() === currentTemplate.trim()) {
    return false;
  }
  if (content.includes("GetUser(CreateUserRequest)")) {
    return true;
  }
  if (
    content.includes("package demo.v1") &&
    content.includes("service UserService") &&
    content.includes("message CreateUserRequest") &&
    !content.includes("message ErrorResponse")
  ) {
    return true;
  }
  return false;
}

/** Writes demo.proto under the sample collection proto dir (v2 tree). */
export function ensureDemoProto(layout: WorkspaceLayout, demoProtoContent: string): void {
  const protoPath = path.join(v2CollectionProtosDir(layout.owlPostDir, sampleSlugAt(layout.owlPostDir)), DEMO_PROTO_FILENAME);
  fs.mkdirSync(path.dirname(protoPath), { recursive: true });
  if (!fs.existsSync(protoPath)) {
    fs.writeFileSync(protoPath, demoProtoContent, "utf8");
    return;
  }
  try {
    const existing = fs.readFileSync(protoPath, "utf8");
    if (demoProtoIsKnownStaleStock(existing, demoProtoContent)) {
      fs.writeFileSync(protoPath, demoProtoContent, "utf8");
    }
  } catch {
    fs.writeFileSync(protoPath, demoProtoContent, "utf8");
  }
}

export function sanitizeProtoRelativePath(filename: string): string {
  const normalized = filename.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0")) {
    throw new Error("invalid proto path");
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) {
    throw new Error("proto path is required");
  }
  for (const part of parts) {
    if (part === ".." || part === ".") {
      throw new Error("proto path must not contain .. or . segments");
    }
  }
  const safe = parts.join("/");
  if (!safe.endsWith(".proto")) {
    throw new Error("proto files must end with .proto");
  }
  return safe;
}

function walkProtosAt(dir: string, prefix: string, protos: Record<string, string>): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const nextPrefix = prefix ? `${prefix}/${entry}` : entry;
      walkProtosAt(full, nextPrefix, protos);
      continue;
    }
    if (!entry.endsWith(".proto")) continue;
    const rel = prefix ? `${prefix}/${entry}` : entry;
    protos[rel.replace(/\\/g, "/")] = fs.readFileSync(full, "utf8");
  }
}

export interface GuestProtoListEntry {
  name: string;
  updatedAt?: string;
}

function listProtoEntriesAt(dir: string, prefix: string): GuestProtoListEntry[] {
  const entries: GuestProtoListEntry[] = [];
  if (!fs.existsSync(dir)) return entries;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const nextPrefix = prefix ? `${prefix}/${entry}` : entry;
      entries.push(...listProtoEntriesAt(full, nextPrefix));
      continue;
    }
    if (!entry.endsWith(".proto")) continue;
    const rel = (prefix ? `${prefix}/${entry}` : entry).replace(/\\/g, "/");
    entries.push({ name: rel, updatedAt: stat.mtime.toISOString() });
  }
  return entries;
}

export function listProtoEntriesInDir(dir: string): GuestProtoListEntry[] {
  return listProtoEntriesAt(dir, "");
}

/**
 * Collapse proto list entries that exist in both the legacy and v2
 * folders under the same relative path. The first occurrence wins, so
 * callers should pass the higher-precedence folder (v2) first — mirroring
 * how proto merging resolves the same overlap.
 */
export function dedupeProtoEntries(entries: GuestProtoListEntry[]): GuestProtoListEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => (seen.has(e.name) ? false : (seen.add(e.name), true)));
}

function writeProtosToDir(dir: string, files: Record<string, string>): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const [filename, content] of Object.entries(files)) {
    const safeRel = sanitizeProtoRelativePath(filename);
    const dest = path.join(dir, safeRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
}

export function readGlobalProtosAt(owlPostDir: string): Record<string, string> {
  const protos: Record<string, string> = {};
  walkProtosAt(globalProtosDir(owlPostDir), "", protos);
  walkProtosAt(v2GlobalProtosDir(owlPostDir), "", protos);
  return protos;
}

export function writeGlobalProtosAt(owlPostDir: string, files: Record<string, string>): Record<string, string> {
  writeProtosToDir(v2GlobalProtosDir(owlPostDir), files);
  return readGlobalProtosAt(owlPostDir);
}

export function readCollectionProtosAt(owlPostDir: string, collectionId: string): Record<string, string> {
  const protos: Record<string, string> = {};
  walkProtosAt(collectionProtosDir(owlPostDir, collectionId), "", protos);
  const slug = findV2SlugForCollection(owlPostDir, collectionId);
  if (slug) walkProtosAt(v2CollectionProtosDir(owlPostDir, slug), "", protos);
  return protos;
}

export function writeCollectionProtosAt(
  owlPostDir: string,
  collectionId: string,
  files: Record<string, string>,
): Record<string, string> {
  const slug = findV2SlugForCollection(owlPostDir, collectionId);
  writeProtosToDir(slug ? v2CollectionProtosDir(owlPostDir, slug) : collectionProtosDir(owlPostDir, collectionId), files);
  return readCollectionProtosAt(owlPostDir, collectionId);
}

/** @deprecated Legacy flat protos root; use mergeProtosForCollection instead. */
export function readProtosAt(owlPostDir: string): Record<string, string> {
  const protos: Record<string, string> = {};
  const legacyDir = owlPostProtosDir(owlPostDir);
  if (!fs.existsSync(legacyDir)) return protos;
  for (const entry of fs.readdirSync(legacyDir)) {
    const full = path.join(legacyDir, entry);
    if (!fs.statSync(full).isFile() || !entry.endsWith(".proto")) continue;
    protos[entry] = fs.readFileSync(full, "utf8");
  }
  return protos;
}

/** @deprecated Legacy flat write; use scoped write helpers. */
export function writeProtosAt(owlPostDir: string, files: Record<string, string>): void {
  const dir = owlPostProtosDir(owlPostDir);
  fs.mkdirSync(dir, { recursive: true });
  for (const [filename, content] of Object.entries(files)) {
    const safeRel = sanitizeProtoRelativePath(filename);
    const dest = path.join(dir, safeRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
}

export interface ProtoFileTier {
  scope: string;
  files: Record<string, string>;
}

export interface ShadowedProtoFile {
  name: string;
  scope: string;
  shadowedBy: string;
  winnerScope: string;
  reason: "path" | "basename";
}

function protoBasename(name: string): string {
  const parts = name.split("/");
  return parts[parts.length - 1] || name;
}

/**
 * Merge proto files from priority tiers (low -> high). A higher-tier file
 * shadows a lower-tier file that is the same logical file: same relative
 * path or same basename. Byte-identical files under different names are
 * NOT shadowed here: dropping one would break imports that name it, and
 * the compiler already deduplicates identical content while keeping
 * both names importable. Files within one tier
 * never shadow each other, so e.g. admin/types.proto and
 * billing/types.proto in one scope both survive.
 */
export function mergeProtoTiers(tiers: ProtoFileTier[]): {
  files: Record<string, string>;
  shadowed: ShadowedProtoFile[];
} {
  const kept: Record<string, string> = {};
  const winnerByPath = new Map<string, { name: string; scope: string }>();
  const winnerByBasename = new Map<string, { name: string; scope: string }>();
  const shadowed: ShadowedProtoFile[] = [];

  for (let i = tiers.length - 1; i >= 0; i--) {
    const tier = tiers[i];
    const survivors: Array<[string, string]> = [];
    for (const [name, content] of Object.entries(tier.files)) {
      const byPath = winnerByPath.get(name);
      const byBase = winnerByBasename.get(protoBasename(name));
      const winner = byPath || byBase;
      if (winner) {
        shadowed.push({
          name,
          scope: tier.scope,
          shadowedBy: winner.name,
          winnerScope: winner.scope,
          reason: byPath ? "path" : "basename",
        });
        continue;
      }
      survivors.push([name, content]);
    }
    // Register the whole tier only after filtering, so files in the same
    // tier cannot shadow each other.
    for (const [name, content] of survivors) {
      kept[name] = content;
      const winner = { name, scope: tier.scope };
      if (!winnerByPath.has(name)) winnerByPath.set(name, winner);
      const base = protoBasename(name);
      if (!winnerByBasename.has(base)) winnerByBasename.set(base, winner);
    }
  }

  const files: Record<string, string> = {};
  for (const name of Object.keys(kept).sort()) files[name] = kept[name];
  return { files, shadowed };
}

export function mergeProtosForCollection(owlPostDir: string, collectionId: string): Record<string, string> {
  const tiers: ProtoFileTier[] = [{ scope: "global", files: readGlobalProtosAt(owlPostDir) }];
  // protoRoots: folders compiled in place (absolute, or relative to home).
  // Later roots outrank earlier roots, and all roots outrank global.
  const col = readCollectionsAt(owlPostDir).find((c) => c.id === collectionId);
  for (const root of col?.protoRoots || []) {
    const abs = path.isAbsolute(root) ? root : path.join(owlPostDir, root);
    const fromRoot: Record<string, string> = {};
    walkProtosAt(abs, "", fromRoot);
    tiers.push({ scope: `protoRoot:${root}`, files: fromRoot });
  }
  tiers.push({ scope: "collection", files: readCollectionProtosAt(owlPostDir, collectionId) });
  const { files, shadowed } = mergeProtoTiers(tiers);
  for (const drop of shadowed) {
    console.info(
      `[protos] ${drop.scope} file ${drop.name} shadowed by ${drop.winnerScope} file ${drop.shadowedBy} (${drop.reason})`,
    );
  }
  return files;
}

export function countPlainHttpRequests(requests: Array<Record<string, unknown>>): number {
  let n = 0;
  for (const req of requests) {
    const grpc = req.grpcFullMethod ?? req.grpc_full_method;
    if (typeof grpc === "string" && grpc.trim()) continue;
    n += 1;
  }
  return n;
}

export function buildLocalCollectionStats(
  collection: Pick<LocalCollectionFile, "requests">,
  rpcMethodCount = 0,
  protosReady = true,
): LocalCollectionStats {
  const httpRequestCount = countPlainHttpRequests(collection.requests || []);
  return {
    httpRequestCount,
    rpcMethodCount,
    itemCount: httpRequestCount + rpcMethodCount,
    protosReady,
  };
}

export interface LocalEnvironmentFile {
  name: string;
  variables: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Record<string, { isSecret?: boolean }>;
}

function collectionSlug(col: Pick<LocalCollectionFile, "name" | "id"> & { slug?: string }): string {
  return col.slug || slugifyName(col.name || col.id);
}

function v2DirOwnerIdAt(owlPostDir: string, slug: string): string {
  try {
    const meta = parseYaml(
      fs.readFileSync(path.join(v2CollectionDir(owlPostDir, slug), "owlpost.yml"), "utf8"),
    ) as Record<string, unknown>;
    return typeof meta?.id === "string" ? meta.id : "";
  } catch {
    return "";
  }
}

/**
 * Pick the v2 folder for a collection without ever claiming a folder
 * owned by a different collection: an explicit slug or the folder
 * already owned by this id wins (so renames keep their folder), then
 * the name slug, then id-suffixed variants. Distinct collections whose
 * names slugify alike ("Billing API" / "Billing-API") get distinct
 * folders instead of overwriting each other.
 */
export function resolveCollectionSlugAt(
  owlPostDir: string,
  col: Pick<LocalCollectionFile, "name" | "id"> & { slug?: string },
): string {
  const usable = (slug: string): boolean => {
    if (!slug) return false;
    const owner = v2DirOwnerIdAt(owlPostDir, slug);
    return owner === "" || owner === col.id;
  };
  if (col.slug && usable(col.slug)) return col.slug;
  const owned = findV2SlugForCollection(owlPostDir, col.id);
  if (owned) return owned;
  const base = slugifyName(col.name || col.id);
  if (usable(base)) return base;
  const suffix = slugifyName(String(col.id || "").slice(0, 8));
  if (usable(`${base}-${suffix}`)) return `${base}-${suffix}`;
  for (let i = 2; ; i++) {
    if (usable(`${base}-${i}`)) return `${base}-${i}`;
  }
}

function v2Metadata(col: LocalCollectionFile): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    id: col.id,
    name: col.name,
    protoRoots: col.protoRoots || [],
  };
  if (col.description) meta.description = col.description;
  if (col.isSample) meta.isSample = true;
  if (col.demoEndpointPending !== undefined) meta.demoEndpointPending = col.demoEndpointPending;
  if (col.sampleSeedVersion !== undefined) meta.sampleSeedVersion = col.sampleSeedVersion;
  if (col.variables) meta.variables = col.variables;
  if (col.stats) meta.stats = col.stats;
  if (col.importedFrom) meta.importedFrom = col.importedFrom;
  if (col.bundledProtos?.length) meta.bundledProtos = col.bundledProtos;
  meta.createdAt = col.createdAt;
  meta.updatedAt = col.updatedAt;
  return meta;
}

function requestFileBase(req: Record<string, unknown>, used: Set<string>): string {
  const base = slugifyName(String(req.name || req.id || "request"));
  let candidate = base;
  if (used.has(candidate)) {
    const suffix = String(req.id || "").slice(0, 8);
    candidate = `${base}-${suffix}`;
    for (let i = 2; used.has(candidate); i++) {
      candidate = `${base}-${suffix}-${i}`;
    }
  }
  used.add(candidate);
  return candidate;
}

function metaCollectionId(meta: Record<string, unknown> | null | undefined): string {
  return typeof meta?.id === "string" ? meta.id.trim() : "";
}

/** Write a collection as a v2 folder tree; returns the stored shape. */
export function writeCollectionV2At(owlPostDir: string, col: LocalCollectionFile): LocalCollectionFile {
  // Mint an id if callers (e.g. a buggy import path) omit one — folder deletes
  // and proto writes both key off collection id.
  const id = String(col.id || "").trim() || randomUUID();
  const withId: LocalCollectionFile = { ...col, id };
  const slug = resolveCollectionSlugAt(owlPostDir, withId);
  const colDir = v2CollectionDir(owlPostDir, slug);
  const reqDir = path.join(colDir, "requests");
  fs.mkdirSync(reqDir, { recursive: true });
  fs.mkdirSync(path.join(colDir, "protos"), { recursive: true });
  const updated: LocalCollectionFile = {
    ...withId,
    version: 2,
    updatedAt: withId.updatedAt || new Date().toISOString(),
  };
  fs.writeFileSync(path.join(colDir, "owlpost.yml"), emitYaml(v2Metadata(updated)), "utf8");
  const used = new Set<string>();
  const want = new Set<string>();
  for (const req of updated.requests || []) {
    const base = requestFileBase(req, used);
    want.add(`${base}.yml`);
    const target = path.join(reqDir, `${base}.yml`);
    const content = emitYaml(req);
    // Metadata-only updates must not rewrite unchanged request files.
    if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== content) {
      fs.writeFileSync(target, content, "utf8");
    }
  }
  for (const entry of fs.readdirSync(reqDir)) {
    if (entry.endsWith(".yml") && !want.has(entry)) fs.unlinkSync(path.join(reqDir, entry));
  }
  ensureV2Gitignore(owlPostDir);
  return { ...updated, slug } as LocalCollectionFile;
}

export function ensureV2Gitignore(owlPostDir: string): void {
  const root = owlPostV2Dir(owlPostDir);
  fs.mkdirSync(root, { recursive: true });
  const p = path.join(root, ".gitignore");
  if (!fs.existsSync(p)) fs.writeFileSync(p, "*.local.yml\n", "utf8");
}

export function readV2CollectionsAt(owlPostDir: string): LocalCollectionFile[] {
  const out: LocalCollectionFile[] = [];
  const dir = v2CollectionsDir(owlPostDir);
  if (!fs.existsSync(dir)) return out;
  for (const slug of fs.readdirSync(dir)) {
    const colDir = path.join(dir, slug);
    if (!fs.statSync(colDir).isDirectory()) continue;
    try {
      const metaPath = path.join(colDir, "owlpost.yml");
      const meta = parseYaml(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>;
      // Self-heal collections written without an id (legacy buggy import).
      // Without this, the UI maps missing id → "undefined" and delete never finds the folder.
      let id = metaCollectionId(meta);
      if (!id) {
        id = randomUUID();
        meta.id = id;
        fs.writeFileSync(metaPath, emitYaml(meta), "utf8");
      }
      const requests: Array<Record<string, unknown>> = [];
      const reqDir = path.join(colDir, "requests");
      if (fs.existsSync(reqDir)) {
        for (const f of fs.readdirSync(reqDir).sort()) {
          if (!f.endsWith(".yml")) continue;
          requests.push(parseYaml(fs.readFileSync(path.join(reqDir, f), "utf8")) as Record<string, unknown>);
        }
      }
      out.push({
        ...(meta as unknown as LocalCollectionFile),
        id,
        version: 2,
        protoRoots: Array.isArray(meta.protoRoots) ? (meta.protoRoots as string[]) : [],
        requests,
        slug,
      } as LocalCollectionFile);
    } catch {
      // skip invalid
    }
  }
  return out;
}

/** Raw folder scan (no self-heal) so delete can still match id-less orphans. */
function listV2CollectionSlugsRaw(
  owlPostDir: string,
): Array<{ slug: string; id: string }> {
  const out: Array<{ slug: string; id: string }> = [];
  const dir = v2CollectionsDir(owlPostDir);
  if (!fs.existsSync(dir)) return out;
  for (const slug of fs.readdirSync(dir)) {
    const colDir = path.join(dir, slug);
    if (!fs.statSync(colDir).isDirectory()) continue;
    try {
      const meta = parseYaml(fs.readFileSync(path.join(colDir, "owlpost.yml"), "utf8")) as Record<string, unknown>;
      out.push({ slug, id: metaCollectionId(meta) });
    } catch {
      // skip invalid
    }
  }
  return out;
}

export function findV2SlugForCollection(owlPostDir: string, collectionId: string): string | null {
  const want = String(collectionId || "").trim();
  if (!want) return null;
  for (const row of listV2CollectionSlugsRaw(owlPostDir)) {
    if (row.id === want) return row.slug;
  }
  return null;
}

/** Per-request write: only that request's file changes. */
export function writeRequestV2At(owlPostDir: string, collectionId: string, req: Record<string, unknown>): void {
  const cols = readV2CollectionsAt(owlPostDir);
  const col = cols.find((c) => c.id === collectionId);
  if (!col) throw new Error("collection not found");
  const reqDir = path.join(v2CollectionDir(owlPostDir, collectionSlug(col)), "requests");
  fs.mkdirSync(reqDir, { recursive: true });
  deleteRequestFileForId(reqDir, String(req.id));
  // Allocate the filename against the requests that remain, so a
  // duplicate name disambiguates instead of overwriting a sibling.
  const used = new Set<string>(
    fs.readdirSync(reqDir).filter((f) => f.endsWith(".yml")).map((f) => f.slice(0, -4)),
  );
  fs.writeFileSync(path.join(reqDir, `${requestFileBase(req, used)}.yml`), emitYaml(req), "utf8");
}

function deleteRequestFileForId(reqDir: string, requestId: string): boolean {
  if (!fs.existsSync(reqDir)) return false;
  for (const f of fs.readdirSync(reqDir)) {
    if (!f.endsWith(".yml")) continue;
    try {
      const parsed = parseYaml(fs.readFileSync(path.join(reqDir, f), "utf8")) as Record<string, unknown>;
      if (parsed && parsed.id === requestId) {
        fs.unlinkSync(path.join(reqDir, f));
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

export function deleteRequestV2At(owlPostDir: string, collectionId: string, requestId: string): void {
  const slug = findV2SlugForCollection(owlPostDir, collectionId);
  if (!slug) throw new Error("collection not found");
  if (!deleteRequestFileForId(path.join(v2CollectionDir(owlPostDir, slug), "requests"), requestId)) {
    throw new Error("request not found");
  }
}

/** Delete a collection: v2 folder, leftover v1 blob, and legacy proto dir. */
export function deleteCollectionAt(owlPostDir: string, collectionId: string): void {
  // Sanitize before any path work: a raw `../target` would otherwise build
  // `collections/../target.json` (= `~/OwlPost/target.json`) and unlink it
  // before the later sanitizer rejected the id.
  const safeId = sanitizeCollectionIdForPath(collectionId);
  let slug = findV2SlugForCollection(owlPostDir, safeId);
  // Frontend used to map a missing disk id to String(undefined) === "undefined".
  // If exactly one id-less folder remains, treat that sentinel as targeting it.
  if (!slug && safeId === "undefined") {
    const orphans = listV2CollectionSlugsRaw(owlPostDir).filter((r) => !r.id);
    if (orphans.length === 1) slug = orphans[0].slug;
  }
  let found = false;
  if (slug) {
    fs.rmSync(v2CollectionDir(owlPostDir, slug), { recursive: true, force: true });
    found = true;
  }
  const blob = safeId === SAMPLE_COLLECTION_ID ? SAMPLE_COLLECTION_FILENAME : `${safeId}.json`;
  const blobPath = path.join(owlPostCollectionsDir(owlPostDir), blob);
  if (fs.existsSync(blobPath)) {
    fs.unlinkSync(blobPath);
    found = true;
  }
  const legacyProtos = path.join(owlPostCollectionsDir(owlPostDir), safeId);
  if (fs.existsSync(legacyProtos)) fs.rmSync(legacyProtos, { recursive: true, force: true });
  if (!found) throw new Error("collection not found");
  if (safeId === SAMPLE_COLLECTION_ID) {
    // Remember the deletion so the sample is not reseeded on next launch.
    fs.mkdirSync(owlPostV2Dir(owlPostDir), { recursive: true });
    fs.writeFileSync(path.join(owlPostV2Dir(owlPostDir), ".sample-deleted"), "1", "utf8");
  }
}

function copyTree(src: string, dst: string): void {
  if (!fs.existsSync(src)) return;
  for (const entry of fs.readdirSync(src)) {
    const s = path.join(src, entry);
    const d = path.join(dst, entry);
    if (fs.statSync(s).isDirectory()) copyTree(s, d);
    else {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
    }
  }
}

/** v1 → v2 migration. V1 files are left in place. */
export function convertV1ToV2At(owlPostDir: string): void {
  const dir = owlPostCollectionsDir(owlPostDir);
  if (!fs.existsSync(dir)) return;
  const have = new Set(readV2CollectionsAt(owlPostDir).map((c) => c.id));
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, entry), "utf8")) as LocalCollectionFile;
      if (parsed.version !== 1 || have.has(parsed.id)) continue;
      // Use the resolved slug writeCollectionV2At just claimed — colliding
      // names get distinct folders, and copying into the unsuffixed name
      // would dump both proto trees into the first collection's folder.
      const stored = writeCollectionV2At(owlPostDir, parsed);
      const slug = stored.slug || resolveCollectionSlugAt(owlPostDir, stored);
      copyTree(collectionProtosDir(owlPostDir, parsed.id), v2CollectionProtosDir(owlPostDir, slug));
      have.add(parsed.id);
    } catch {
      // leave this collection as v1
    }
  }
}

// ---- v2 environments (public + .local.yml secret split) ----

function envFileName(name: string): string {
  const safe = String(name || "").trim();
  // ".local" is reserved: public files are `{name}.yml` and secrets live in
  // `{name}.local.yml`, so a public env named "dev.local" would collide with
  // the secret companion of "dev".
  if (!safe || safe.includes("/") || safe.includes("\\") || safe.includes("..") || safe.endsWith(".local")) {
    throw new Error("invalid environment name");
  }
  return safe;
}

export function readEnvironmentsV2At(owlPostDir: string): LocalEnvironmentFile[] {
  const dir = v2EnvironmentsDir(owlPostDir);
  const out: LocalEnvironmentFile[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith(".yml") || f.endsWith(".local.yml")) continue;
    try {
      const pub = parseYaml(fs.readFileSync(path.join(dir, f), "utf8")) as LocalEnvironmentFile;
      const localPath = path.join(dir, f.replace(/\.yml$/, ".local.yml"));
      let variables: Record<string, string> = { ...(pub.variables || {}) };
      if (fs.existsSync(localPath)) {
        const local = parseYaml(fs.readFileSync(localPath, "utf8")) as LocalEnvironmentFile;
        variables = { ...variables, ...(local.variables || {}) };
      }
      out.push({ name: pub.name, variables, secretKeys: pub.secretKeys, variableMeta: pub.variableMeta });
    } catch {
      // skip
    }
  }
  return out;
}

export function writeEnvironmentV2At(owlPostDir: string, env: LocalEnvironmentFile): LocalEnvironmentFile {
  const dir = v2EnvironmentsDir(owlPostDir);
  fs.mkdirSync(dir, { recursive: true });
  const secretSet = new Set(env.secretKeys || []);
  // Also honour variableMeta.isSecret when secretKeys is absent.
  for (const [k, meta] of Object.entries(env.variableMeta || {})) {
    if (meta?.isSecret) secretSet.add(k);
  }
  const pubVars: Record<string, string> = {};
  const localVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(env.variables || {})) {
    (secretSet.has(k) ? localVars : pubVars)[k] = v;
  }
  const pub: LocalEnvironmentFile = { name: env.name, variables: pubVars, secretKeys: [...secretSet], variableMeta: env.variableMeta };
  fs.writeFileSync(path.join(dir, `${envFileName(env.name)}.yml`), emitYaml(pub), "utf8");
  const localPath = path.join(dir, `${envFileName(env.name)}.local.yml`);
  if (Object.keys(localVars).length > 0) {
    fs.writeFileSync(localPath, emitYaml({ name: env.name, variables: localVars }), { encoding: "utf8", mode: 0o600 });
    // writeFile mode only applies on creation; tighten existing files too.
    try {
      fs.chmodSync(localPath, 0o600);
    } catch {
      // chmod is unsupported on some platforms; the file stays in the private home dir.
    }
  } else if (fs.existsSync(localPath)) {
    // No secrets remain: a stale .local.yml would resurrect deleted
    // (or newly public) values on the next read.
    fs.unlinkSync(localPath);
  }
  ensureV2Gitignore(owlPostDir);
  return { ...env, secretKeys: [...secretSet] };
}

export function deleteEnvironmentV2At(owlPostDir: string, name: string): void {
  const dir = v2EnvironmentsDir(owlPostDir);
  for (const suffix of [".yml", ".local.yml"]) {
    const p = path.join(dir, `${envFileName(name)}${suffix}`);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

/** Extract "file not found: X" import targets from a proto compile error. */
export function missingProtoDependencies(message: string): string[] {
  const missing: string[] = [];
  const re = /file not found:\s*([^\s"']+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(message || ""))) !== null) {
    if (!missing.includes(m[1])) missing.push(m[1]);
  }
  return missing;
}

/** Turn a raw sidecar compile failure into a short human message. */
export function cleanProtoCompileError(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err ?? "");
  // Sidecar body is JSON: {"error":"payment.proto:11:8: file not found: common/common.proto"}
  const jsonStart = msg.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(msg.slice(jsonStart)) as { error?: string };
      if (parsed?.error) msg = parsed.error;
    } catch {
      // keep raw message
    }
  }
  return msg.replace(/^sidecar protos\/load failed:\s*HTTP \d+\s*/i, "").trim() || "Proto compile failed";
}

export interface ProtoLoadCacheEntry {
  collectionId: string;
  hash: string;
}

/**
 * The sidecar holds ONE registry at a time: loading collection B replaces
 * collection A. So a hash hit is only valid for the collection that was
 * loaded last — a per-collection cache would wrongly skip reloading A
 * after B was loaded, and the sidebar would read B's (or no) RPC methods.
 */
export function protoLoadCacheHit(
  cache: ProtoLoadCacheEntry | null,
  collectionId: string,
  hash: string,
): boolean {
  return cache !== null && cache.collectionId === collectionId && cache.hash === hash;
}

/** Hash of the compile set (protoRoots + copies + global); hash-on-send gate. */
export function protoTreeHashAt(owlPostDir: string, collectionId: string): string {
  const merged = mergeProtosForCollection(owlPostDir, collectionId);
  const hash = createHash("sha256");
  for (const name of Object.keys(merged).sort()) {
    hash.update(name);
    hash.update("\0");
    hash.update(merged[name]);
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function readCollectionsAt(owlPostDir: string): LocalCollectionFile[] {
  const collections: LocalCollectionFile[] = readV2CollectionsAt(owlPostDir);
  const seen = new Set(collections.map((c) => c.id));
  const dir = owlPostCollectionsDir(owlPostDir);
  if (!fs.existsSync(dir)) return collections;
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    const full = path.join(dir, entry);
    if (!fs.statSync(full).isFile()) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, "utf8")) as LocalCollectionFile;
      if (parsed.version === 1 && !seen.has(parsed.id)) collections.push(parsed);
    } catch {
      // skip invalid
    }
  }
  return collections;
}

function readWorkspaceMigrations(userDataDir: string): Record<string, boolean> {
  const filePath = workspaceMigrationsFilePath(userDataDir);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, boolean>;
      return parsed && typeof parsed === "object" ? parsed : {};
    }
  } catch {
    // ignore
  }
  return {};
}

function markWorkspaceMigration(userDataDir: string, key: string): void {
  const filePath = workspaceMigrationsFilePath(userDataDir);
  const current = readWorkspaceMigrations(userDataDir);
  current[key] = true;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(current, null, 2), "utf8");
}

/** One-time migration from flat ~/OwlPost/protos/*.proto to scoped layout. */
export function migrateLegacyFlatProtosIfNeeded(layout: WorkspaceLayout): void {
  const migrations = readWorkspaceMigrations(layout.userDataDir);
  if (migrations.protoScopeV1) {
    return;
  }

  const legacyDir = owlPostProtosDir(layout.owlPostDir);
  if (fs.existsSync(legacyDir)) {
    for (const entry of fs.readdirSync(legacyDir)) {
      const full = path.join(legacyDir, entry);
      if (!fs.statSync(full).isFile() || !entry.endsWith(".proto")) continue;

      if (entry === DEMO_PROTO_FILENAME) {
        const dest = path.join(collectionProtosDir(layout.owlPostDir, SAMPLE_COLLECTION_ID), DEMO_PROTO_FILENAME);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (!fs.existsSync(dest)) {
          fs.renameSync(full, dest);
        } else {
          fs.unlinkSync(full);
        }
        continue;
      }

      const globalDest = path.join(globalProtosDir(layout.owlPostDir), entry);
      fs.mkdirSync(path.dirname(globalDest), { recursive: true });
      if (!fs.existsSync(globalDest)) {
        fs.renameSync(full, globalDest);
      } else {
        fs.unlinkSync(full);
      }
    }
  }

  markWorkspaceMigration(layout.userDataDir, "protoScopeV1");
}

export function ensureGuestWorkspaceAt(layout: WorkspaceLayout, demoProtoContent: string): GuestWorkspaceBootstrap {
  ensureWorkspaceLayout(layout);
  migrateLegacyFlatProtosIfNeeded(layout);
  convertV1ToV2At(layout.owlPostDir);
  const installId = getOrCreateInstallIdAt(layout.userDataDir);
  seedSampleIfNeeded(layout, demoProtoContent);
  const collections = readCollectionsAt(layout.owlPostDir);
  return {
    installId,
    owlPostDir: layout.owlPostDir,
    protos: mergeProtosForCollection(layout.owlPostDir, SAMPLE_COLLECTION_ID),
    collections,
  };
}
