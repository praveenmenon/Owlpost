import { Unzip, UnzipInflate, strFromU8 } from 'fflate';
import { parse } from 'yaml';
import { readCollectionFields, readEnvironmentFields, readRequestFields } from './serialize';
import { redactEnvironment, redactRequest, redactVariables } from './redact';
import type {
  ShareBundle,
  ShareClear,
  ShareCollection,
  ShareEnvironment,
  ShareManifest,
  ShareWarning,
} from './types';
import {
  SHARE_MAX_COMPRESSED_BYTES,
  SHARE_MAX_ENTRIES,
  SHARE_MAX_ENTRY_BYTES,
  SHARE_MAX_UNCOMPRESSED_BYTES,
} from './types';

export class ShareBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShareBundleError';
  }
}

const ALLOWED_EXT = /\.(yml|yaml|proto)$/i;

function isAllowedPath(name: string): boolean {
  const n = name.replace(/\\/g, '/');
  if (n === 'manifest.yml' || n === 'manifest.yaml') return true;
  if (/^collections\/[^/]+\/owlpost\.ya?ml$/i.test(n)) return true;
  if (/^collections\/[^/]+\/requests\/[^/]+\.ya?ml$/i.test(n)) return true;
  if (/^collections\/[^/]+\/protos\/.+\.proto$/i.test(n)) return true;
  if (/^protos\/global\/.+\.proto$/i.test(n)) return true;
  if (/^environments\/[^/]+\.ya?ml$/i.test(n) && !/\.local\.ya?ml$/i.test(n)) return true;
  return false;
}

export function isUnsafeZipPath(name: string): boolean {
  if (!name || name.includes('\0')) return true;
  if (name.includes('..')) return true;
  if (name.startsWith('/') || name.startsWith('\\')) return true;
  if (/^[a-zA-Z]:[\\/]/.test(name)) return true;
  if (name.includes('\\')) return true;
  return false;
}

/** CRC-32 (IEEE) of bytes. */
export function crc32(data: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
    }
  }
  return ~c >>> 0;
}

/**
 * Scan local file headers for name -> { crc, uncompressedSize }.
 * Skips entries with the data-descriptor flag (bit 3) where CRC is not in the header.
 */
export function parseLocalHeaderCrcs(
  zip: Uint8Array,
): Map<string, { crc: number; uncompressed: number }> {
  const out = new Map<string, { crc: number; uncompressed: number }>();
  let i = 0;
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  while (i + 30 <= zip.length) {
    const sig = view.getUint32(i, true);
    if (sig !== 0x04034b50) break;
    const flags = view.getUint16(i + 6, true);
    const crc = view.getUint32(i + 14, true);
    const comp = view.getUint32(i + 18, true);
    const uncomp = view.getUint32(i + 22, true);
    const nameLen = view.getUint16(i + 26, true);
    const extraLen = view.getUint16(i + 28, true);
    const nameStart = i + 30;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen > zip.length) break;
    const name = strFromU8(zip.subarray(nameStart, nameEnd));
    const hasDataDescriptor = (flags & 0x8) !== 0;
    if (!hasDataDescriptor) {
      out.set(name.replace(/\\/g, '/'), { crc, uncompressed: uncomp });
    }
    i = nameEnd + extraLen + comp;
    if (hasDataDescriptor) {
      // data descriptor is 12 or 16 bytes; try to resync on next local header / central dir
      // Best effort: search forward for next signature
      let found = false;
      for (let j = i; j + 4 <= zip.length; j++) {
        const s = view.getUint32(j, true);
        if (s === 0x04034b50 || s === 0x02014b50) {
          i = j;
          found = true;
          break;
        }
      }
      if (!found) break;
    }
  }
  return out;
}

function parseYamlSafe(text: string): unknown {
  return parse(text, {
    customTags: [],
    version: '1.2',
    maxAliasCount: 100,
  });
}

type Extracted = Map<string, Uint8Array>;

/**
 * Stream-decode a zip with real byte counting, path checks, and CRC verification.
 */
export async function extractShareZip(compressed: Uint8Array): Promise<Extracted> {
  if (compressed.byteLength > SHARE_MAX_COMPRESSED_BYTES) {
    throw new ShareBundleError(
      `Zip is too large (max ${SHARE_MAX_COMPRESSED_BYTES} bytes compressed)`,
    );
  }

  const headerCrcs = parseLocalHeaderCrcs(compressed);
  const files: Extracted = new Map();
  let totalUncompressed = 0;
  let entryCount = 0;
  let rejected: Error | null = null;

  await new Promise<void>((resolve, reject) => {
    const uz = new Unzip((file) => {
      if (rejected) return;
      try {
        entryCount += 1;
        if (entryCount > SHARE_MAX_ENTRIES) {
          rejected = new ShareBundleError(`Zip has too many entries (max ${SHARE_MAX_ENTRIES})`);
          file.terminate?.();
          reject(rejected);
          return;
        }
        const name = file.name.replace(/\\/g, '/');
        if (isUnsafeZipPath(name)) {
          rejected = new ShareBundleError(`Unsafe path in zip: ${file.name}`);
          file.terminate?.();
          reject(rejected);
          return;
        }
        const declared = file.originalSize ?? 0;
        if (declared > SHARE_MAX_ENTRY_BYTES) {
          rejected = new ShareBundleError(`Zip entry too large: ${name}`);
          file.terminate?.();
          reject(rejected);
          return;
        }
        if (totalUncompressed + declared > SHARE_MAX_UNCOMPRESSED_BYTES) {
          rejected = new ShareBundleError('Zip uncompressed size exceeds limit');
          file.terminate?.();
          reject(rejected);
          return;
        }

        if (name.endsWith('/')) {
          // directory entry
          return;
        }

        const chunks: Uint8Array[] = [];
        let realLen = 0;
        file.ondata = (err, chunk, final) => {
          if (rejected) return;
          if (err) {
            rejected = new ShareBundleError(`Failed to inflate ${name}: ${err.message || err}`);
            reject(rejected);
            return;
          }
          if (chunk && chunk.length) {
            realLen += chunk.length;
            if (realLen > SHARE_MAX_ENTRY_BYTES) {
              rejected = new ShareBundleError(`Zip entry inflated past limit: ${name}`);
              file.terminate?.();
              reject(rejected);
              return;
            }
            if (totalUncompressed + realLen > SHARE_MAX_UNCOMPRESSED_BYTES) {
              rejected = new ShareBundleError('Zip uncompressed size exceeds limit');
              file.terminate?.();
              reject(rejected);
              return;
            }
            chunks.push(chunk);
          }
          if (final) {
            const buf = new Uint8Array(realLen);
            let off = 0;
            for (const c of chunks) {
              buf.set(c, off);
              off += c.length;
            }
            if (file.originalSize != null && realLen !== file.originalSize) {
              rejected = new ShareBundleError(
                `Zip entry size mismatch for ${name}: declared ${file.originalSize}, got ${realLen}`,
              );
              reject(rejected);
              return;
            }
            const meta = headerCrcs.get(name);
            if (meta) {
              const actual = crc32(buf);
              if (actual !== meta.crc) {
                rejected = new ShareBundleError(`Zip entry CRC mismatch for ${name}`);
                reject(rejected);
                return;
              }
            }
            totalUncompressed += realLen;
            files.set(name, buf);
          }
        };
        file.start();
      } catch (e) {
        rejected = e instanceof Error ? e : new ShareBundleError(String(e));
        reject(rejected);
      }
    });
    uz.register(UnzipInflate);
    try {
      uz.push(compressed, true);
      // Unzip processes synchronously for in-memory buffers once final=true
      if (!rejected) resolve();
    } catch (e) {
      reject(e instanceof Error ? e : new ShareBundleError(String(e)));
    }
  });

  if (rejected) throw rejected;
  return files;
}

export async function readShareBundle(compressed: Uint8Array): Promise<ShareBundle> {
  const files = await extractShareZip(compressed);
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const ignored: string[] = [];

  let manifestRaw: unknown;
  const manifestBytes = files.get('manifest.yml') || files.get('manifest.yaml');
  if (!manifestBytes) {
    throw new ShareBundleError('manifest.yml is missing');
  }
  try {
    manifestRaw = parseYamlSafe(strFromU8(manifestBytes));
  } catch (e) {
    throw new ShareBundleError(`Invalid manifest.yml: ${e instanceof Error ? e.message : e}`);
  }
  if (!manifestRaw || typeof manifestRaw !== 'object') {
    throw new ShareBundleError('Invalid manifest.yml');
  }
  const m = manifestRaw as Record<string, unknown>;
  const formatVersion = Number(m.formatVersion);
  if (!Number.isFinite(formatVersion) || formatVersion < 1) {
    throw new ShareBundleError('Invalid formatVersion in manifest');
  }
  const major = Math.floor(formatVersion);
  if (major > 1) {
    throw new ShareBundleError(
      'This file was exported by a newer Owlpost. Update Owlpost to import it.',
    );
  }
  const manifest: ShareManifest = {
    formatVersion: major,
    exportedAt: String(m.exportedAt || ''),
    scope: m.scope === 'all' ? 'all' : 'collection',
  };

  const collectionsBySlug = new Map<
    string,
    {
      meta: ReturnType<typeof readCollectionFields>;
      requests: ShareCollection['requests'];
      collectionProtos: Record<string, string>;
    }
  >();
  const environments: ShareEnvironment[] = [];
  const globalProtos: Record<string, string> = {};

  for (const [path, bytes] of files) {
    if (!ALLOWED_EXT.test(path) || path.endsWith('.local.yml') || path.endsWith('.local.yaml')) {
      ignored.push(path);
      continue;
    }
    if (!isAllowedPath(path)) {
      ignored.push(path);
      continue;
    }
    if (path === 'manifest.yml' || path === 'manifest.yaml') continue;

    const text = strFromU8(bytes);

    const colMeta = path.match(/^collections\/([^/]+)\/owlpost\.ya?ml$/i);
    if (colMeta) {
      const slug = colMeta[1];
      const parsed = readCollectionFields(parseYamlSafe(text));
      if (!parsed) throw new ShareBundleError(`Invalid collection metadata: ${path}`);
      const entry = collectionsBySlug.get(slug) || {
        meta: parsed,
        requests: [],
        collectionProtos: {},
      };
      entry.meta = parsed;
      collectionsBySlug.set(slug, entry);
      continue;
    }

    const reqMatch = path.match(/^collections\/([^/]+)\/requests\/[^/]+\.ya?ml$/i);
    if (reqMatch) {
      const slug = reqMatch[1];
      const parsed = readRequestFields(parseYamlSafe(text));
      if (!parsed) throw new ShareBundleError(`Invalid request: ${path}`);
      const entry = collectionsBySlug.get(slug) || {
        meta: null,
        requests: [],
        collectionProtos: {},
      };
      entry.requests.push(parsed);
      collectionsBySlug.set(slug, entry);
      continue;
    }

    const protoMatch = path.match(/^collections\/([^/]+)\/protos\/(.+\.proto)$/i);
    if (protoMatch) {
      const slug = protoMatch[1];
      const rel = protoMatch[2];
      const entry = collectionsBySlug.get(slug) || {
        meta: null,
        requests: [],
        collectionProtos: {},
      };
      entry.collectionProtos[rel] = text;
      collectionsBySlug.set(slug, entry);
      continue;
    }

    const globalMatch = path.match(/^protos\/global\/(.+\.proto)$/i);
    if (globalMatch) {
      globalProtos[globalMatch[1]] = text;
      continue;
    }

    const envMatch = path.match(/^environments\/([^/]+)\.ya?ml$/i);
    if (envMatch) {
      const parsed = readEnvironmentFields(parseYamlSafe(text));
      if (!parsed) throw new ShareBundleError(`Invalid environment: ${path}`);
      environments.push(parsed);
    }
  }

  for (const path of ignored) {
    warnings.push({ kind: 'ignored-path', message: `Ignored unexpected path: ${path}` });
  }

  const collections: ShareCollection[] = [];
  for (const [slug, entry] of collectionsBySlug) {
    if (!entry.meta) {
      throw new ShareBundleError(`Collection folder "${slug}" is missing owlpost.yml`);
    }
    // Redact again on import
    const varsR = redactVariables(
      entry.meta.variables,
      entry.meta.secretKeys,
      entry.meta.variableMeta,
      `collection:${entry.meta.name}`,
    );
    clears.push(...varsR.clears);
    warnings.push(...varsR.warnings);

    const requests = entry.requests.map((req) => {
      const r = redactRequest(req);
      clears.push(...r.clears);
      warnings.push(...r.warnings);
      return r.value;
    });

    collections.push({
      name: entry.meta.name,
      description: entry.meta.description,
      variables: varsR.value.variables,
      secretKeys: varsR.value.secretKeys.length ? varsR.value.secretKeys : undefined,
      variableMeta: Object.keys(varsR.value.variableMeta).length ? varsR.value.variableMeta : undefined,
      sourceId: entry.meta.sourceId,
      exportedAt: entry.meta.exportedAt,
      protoFolderHints: entry.meta.protoFolderHints,
      requests,
      collectionProtos: entry.collectionProtos,
      usedGlobalProtoPaths: entry.meta.usedGlobalProtoPaths ?? Object.keys(globalProtos),
      slug,
    });
  }

  if (collections.length === 0) {
    throw new ShareBundleError('This export has no collections.');
  }

  const redactedEnvs: ShareEnvironment[] = environments.map((env) => {
    const r = redactEnvironment(env);
    clears.push(...r.clears);
    warnings.push(...r.warnings);
    return r.value;
  });

  return {
    manifest,
    collections,
    environments: redactedEnvs,
    globalProtos,
    clears,
    warnings,
  };
}
