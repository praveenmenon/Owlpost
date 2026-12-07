import { strToU8, zipSync } from 'fflate';
import { stringify } from 'yaml';
import type { Collection, Environment } from '../types';
import { redactEnvironment, redactRequest, redactVariables } from './redact';
import { serializeCollectionMeta, serializeEnvironment, serializeRequest, slugifyName } from './serialize';
import {
  SHARE_MAX_COMPRESSED_BYTES,
  SHARE_MAX_ENTRIES,
  SHARE_MAX_ENTRY_BYTES,
  SHARE_MAX_UNCOMPRESSED_BYTES,
  type ProtoFolderHint,
  type ShareBundle,
  type ShareClear,
  type ShareCollection,
  type ShareEnvironment,
  type ShareManifest,
  type ShareWarning,
} from './types';

export type BuildBundleInput = {
  collections: Collection[];
  environments: Environment[];
  /** Environment names the user ticked */
  selectedEnvironmentNames: string[];
  scope: 'collection' | 'all';
  /** collectionId -> { relativePath: content } */
  collectionProtos: Record<string, Record<string, string>>;
  /** relativePath -> content for globals included in the zip */
  globalProtos: Record<string, string>;
  /** collectionId -> used global relative paths */
  usedGlobalsByCollection: Record<string, string[]>;
  protoFolderHintsByCollection?: Record<string, ProtoFolderHint[]>;
  keepKeys?: Set<string>;
  exportedAt?: string;
};

export function buildShareBundle(input: BuildBundleInput): ShareBundle {
  if (!input.collections.length) {
    throw new Error('Cannot export: no collections');
  }
  const exportedAt = input.exportedAt || new Date().toISOString();
  const clears: ShareClear[] = [];
  const warnings: ShareWarning[] = [];
  const usedSlug = new Set<string>();

  const collections: ShareCollection[] = input.collections.map((col) => {
    const slug = uniqueSlug(slugifyName(col.name), col.id, usedSlug);

    const varsR = redactVariables(
      col.variables,
      undefined,
      undefined,
      `collection:${col.name}`,
      { keepKeys: input.keepKeys },
    );
    clears.push(...varsR.clears);
    warnings.push(...varsR.warnings);
    for (const c of varsR.clears) {
      warnings.push({
        kind: 'collection-secret',
        message: `Collection variable "${c.key}" cleared. Fill this secret in an environment. Values typed into collection variables are saved in plain text.`,
      });
    }

    const requests = (col.requests || []).map((req) => {
      const serialized = serializeRequest(req);
      const r = redactRequest(serialized, { keepKeys: input.keepKeys });
      clears.push(...r.clears);
      warnings.push(...r.warnings);
      return r.value;
    });

    const meta = serializeCollectionMeta({
      collection: col,
      exportedAt,
      protoFolderHints: input.protoFolderHintsByCollection?.[col.id],
      variables: varsR.value.variables,
      secretKeys: varsR.value.secretKeys,
      variableMeta: varsR.value.variableMeta,
    });

    return {
      ...meta,
      requests,
      collectionProtos: input.collectionProtos[col.id] || {},
      usedGlobalProtoPaths: input.usedGlobalsByCollection[col.id] || [],
      slug,
    };
  });

  const selected = new Set(
    input.selectedEnvironmentNames.map((n) => n.trim().toLowerCase()),
  );
  const environments: ShareEnvironment[] = [];
  for (const env of input.environments) {
    if (!selected.has(env.name.trim().toLowerCase())) continue;
    const serialized = serializeEnvironment(env);
    const r = redactEnvironment(serialized, { keepKeys: input.keepKeys });
    clears.push(...r.clears);
    warnings.push(...r.warnings);
    environments.push(r.value);
  }

  // Only include globals that at least one collection uses
  const globalNeeded = new Set<string>();
  for (const paths of Object.values(input.usedGlobalsByCollection)) {
    for (const p of paths) globalNeeded.add(p);
  }
  const globalProtos: Record<string, string> = {};
  for (const path of globalNeeded) {
    if (input.globalProtos[path] !== undefined) {
      globalProtos[path] = input.globalProtos[path];
    }
  }

  const manifest: ShareManifest = {
    formatVersion: 1,
    exportedAt,
    scope: input.scope,
  };

  return { manifest, collections, environments, globalProtos, clears, warnings };
}

/** Build zip bytes from a ShareBundle. */
export function zipShareBundle(bundle: ShareBundle): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  files['manifest.yml'] = strToU8(
    stringify({
      formatVersion: bundle.manifest.formatVersion,
      exportedAt: bundle.manifest.exportedAt,
      scope: bundle.manifest.scope,
    }),
  );

  for (const col of bundle.collections) {
    const slug = col.slug || slugifyName(col.name);
    const meta: Record<string, unknown> = {
      name: col.name,
      sourceId: col.sourceId,
      exportedAt: col.exportedAt,
    };
    if (col.description) meta.description = col.description;
    if (col.variables && Object.keys(col.variables).length) meta.variables = col.variables;
    if (col.secretKeys?.length) meta.secretKeys = col.secretKeys;
    if (col.variableMeta && Object.keys(col.variableMeta).length) meta.variableMeta = col.variableMeta;
    if (col.protoFolderHints?.length) meta.protoFolderHints = col.protoFolderHints;
    if (col.usedGlobalProtoPaths) meta.usedGlobalProtoPaths = col.usedGlobalProtoPaths;
    files[`collections/${slug}/owlpost.yml`] = strToU8(stringify(meta));

    const usedReqNames = new Set<string>();
    for (const req of col.requests) {
      let base = slugifyName(req.name);
      if (usedReqNames.has(base)) {
        let i = 2;
        while (usedReqNames.has(`${base}-${i}`)) i += 1;
        base = `${base}-${i}`;
      }
      usedReqNames.add(base);
      files[`collections/${slug}/requests/${base}.yml`] = strToU8(stringify(req));
    }

    for (const [rel, content] of Object.entries(col.collectionProtos || {})) {
      const safe = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      files[`collections/${slug}/protos/${safe}`] = strToU8(content);
    }
  }

  for (const [rel, content] of Object.entries(bundle.globalProtos)) {
    const safe = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    files[`protos/global/${safe}`] = strToU8(content);
  }

  const usedEnvFiles = new Set<string>();
  for (const env of bundle.environments) {
    const payload: Record<string, unknown> = {
      name: env.name,
      variables: env.variables,
    };
    if (env.secretKeys?.length) payload.secretKeys = env.secretKeys;
    if (env.variableMeta && Object.keys(env.variableMeta).length) {
      payload.variableMeta = env.variableMeta;
    }
    const safeName = uniqueEnvFileName(env.name, usedEnvFiles);
    files[`environments/${safeName}.yml`] = strToU8(stringify(payload));
  }

  const names = Object.keys(files);
  if (names.length > SHARE_MAX_ENTRIES) {
    throw new Error(`Cannot share: export has ${names.length} files (max ${SHARE_MAX_ENTRIES}).`);
  }
  let total = 0;
  for (const name of names) {
    const size = files[name].byteLength;
    if (size > SHARE_MAX_ENTRY_BYTES) {
      throw new Error(`Cannot share: "${name}" is larger than ${SHARE_MAX_ENTRY_BYTES} bytes.`);
    }
    total += size;
  }
  if (total > SHARE_MAX_UNCOMPRESSED_BYTES) {
    throw new Error(`Cannot share: export is larger than ${SHARE_MAX_UNCOMPRESSED_BYTES} bytes.`);
  }

  const zipped = zipSync(files, { level: 6 });
  if (zipped.byteLength > SHARE_MAX_COMPRESSED_BYTES) {
    throw new Error(`Cannot share: export zip is larger than ${SHARE_MAX_COMPRESSED_BYTES} bytes.`);
  }
  return zipped;
}

function uniqueSlug(base: string, id: string, used: Set<string>): string {
  const root = base || 'collection';
  if (!used.has(root)) {
    used.add(root);
    return root;
  }
  const suffix = (id || 'id').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'id';
  let slug = `${root}-${suffix}`;
  let n = 2;
  while (used.has(slug)) {
    slug = `${root}-${suffix}-${n}`;
    n += 1;
  }
  used.add(slug);
  return slug;
}

function uniqueEnvFileName(name: string, used: Set<string>): string {
  const base = name.replace(/[\\/]/g, '_').replace(/\.ya?ml$/i, '') || 'environment';
  let file = base;
  let n = 2;
  while (used.has(file.toLowerCase())) {
    file = `${base}-${n}`;
    n += 1;
  }
  used.add(file.toLowerCase());
  return file;
}
