import type { BodyField, MessageField, MessageSchemaMeta } from '../../lib/types';

export type JsonSkinPrimitiveType = 'string' | 'number' | 'bool' | 'enum' | 'bytes' | 'unknown';

export type JsonSkinNode =
  | {
      kind: 'field';
      key: string;
      path: string;
      depth: number;
      field: MessageField;
      primitiveType: JsonSkinPrimitiveType;
    }
  | {
      kind: 'object';
      key: string;
      path: string;
      depth: number;
      selfField?: MessageField;
      children: JsonSkinNode[];
    }
  | {
      kind: 'array';
      key: string;
      path: string;
      depth: number;
      selfField: MessageField;
      element:
        | { kind: 'scalar'; primitiveType: JsonSkinPrimitiveType; field: MessageField }
        | { kind: 'object'; children: JsonSkinNode[]; field: MessageField };
    };

export type JsonSkinLine =
  | { kind: 'rootOpen'; id: string; depth: number }
  | { kind: 'rootClose'; id: string; depth: number }
  | { kind: 'objectOpen'; id: string; depth: number; path: string; key: string; typeHint?: string; oneof?: boolean }
  | { kind: 'objectClose'; id: string; depth: number; path: string }
  | { kind: 'arrayOpen'; id: string; depth: number; path: string; key: string; typeHint?: string; oneof?: boolean }
  | { kind: 'arrayClose'; id: string; depth: number; path: string }
  | {
      kind: 'field';
      id: string;
      depth: number;
      path: string;
      key: string;
      primitiveType: JsonSkinPrimitiveType;
      typeHint?: string;
      oneof?: boolean;
    }
  | {
      kind: 'arrayItemScalar';
      id: string;
      depth: number;
      basePath: string;
      index: number;
      path: string;
      primitiveType: JsonSkinPrimitiveType;
      typeHint?: string;
    }
  | {
      kind: 'arrayItemObjectOpen';
      id: string;
      depth: number;
      basePath: string;
      index: number;
      path: string;
    }
  | {
      kind: 'arrayItemObjectClose';
      id: string;
      depth: number;
      basePath: string;
      index: number;
      path: string;
    }
  | {
      kind: 'addArrayItem';
      id: string;
      depth: number;
      basePath: string;
      isMap?: boolean;
      mapValueKind?: 'scalar' | 'object';
      mapKeyType?: string;
    }
  | {
      kind: 'oneofSelector';
      id: string;
      depth: number;
      groupId: string; // `${parentPath}::${oneofName}`
      parentPath: string;
      oneofName: string;
      options: Array<{ key: string; path: string }>;
      selectedKey: string;
      collapsed: boolean;
    };

const INT_TYPES = new Set([
  'INT32',
  'INT64',
  'UINT32',
  'UINT64',
  'SINT32',
  'SINT64',
  'FIXED32',
  'FIXED64',
  'SFIXED32',
  'SFIXED64',
  'TYPE_INT32',
  'TYPE_INT64',
  'TYPE_UINT32',
  'TYPE_UINT64',
  'TYPE_SINT32',
  'TYPE_SINT64',
  'TYPE_FIXED32',
  'TYPE_FIXED64',
  'TYPE_SFIXED32',
  'TYPE_SFIXED64',
]);

const FLOAT_TYPES = new Set(['FLOAT', 'DOUBLE', 'TYPE_FLOAT', 'TYPE_DOUBLE']);

export function getPrimitiveType(field: MessageField): JsonSkinPrimitiveType {
  if ((field as any).enum) return 'enum';
  const t = String(field.type || '').toUpperCase();
  if (t === 'BOOL' || t === 'TYPE_BOOL') return 'bool';
  if (INT_TYPES.has(t) || FLOAT_TYPES.has(t)) return 'number';
  if (t === 'BYTES' || t === 'TYPE_BYTES') return 'bytes';
  if (t === 'STRING' || t === 'TYPE_STRING') return 'string';
  return 'unknown';
}

export function typeHintForField(field: MessageField): string {
  const protoType = String(field.type || '').toLowerCase();
  const numericHint = () => {
    if (protoType.startsWith('type_')) return protoType.slice('type_'.length);
    return protoType || 'number';
  };

  if (field.repeated) {
    if (field.message && field.messageType) return `${shortTypeName(field.messageType)}[]`;
    if ((field as any).enum) return `${(field as any).enumName || 'enum'}[]`;
    const prim = getPrimitiveType(field);
    if (prim === 'number') return `${numericHint()}[]`;
    if (prim === 'bool') return 'bool[]';
    if (prim === 'bytes') return 'bytes[]';
    if (prim === 'string') return 'string[]';
    return '[]';
  }

  if (field.message && field.messageType) return shortTypeName(field.messageType);
  if ((field as any).enum) return (field as any).enumName || 'enum';
  const prim = getPrimitiveType(field);
  if (prim === 'number') return numericHint();
  if (prim === 'bool') return 'bool';
  if (prim === 'bytes') return 'bytes';
  if (prim === 'string') return 'string';
  return field.type || 'unknown';
}

export function shortTypeName(fq: string): string {
  const parts = String(fq || '').split('.');
  return parts[parts.length - 1] || fq || '';
}

export function getBodyValueMap(body: BodyField[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of body || []) {
    if (!b?.path) continue;
    out[b.path] = typeof b.value === 'string' ? b.value : JSON.stringify(b.value);
  }
  return out;
}

function stableBodyMap(body: BodyField[]): Record<string, string> {
  const m: Record<string, string> = {};
  for (const b of body || []) {
    if (!b?.path) continue;
    m[b.path] = JSON.stringify(b.value ?? '');
  }
  return m;
}

export function bodySemanticallyEqual(a: BodyField[], b: BodyField[]): boolean {
  const am = stableBodyMap(a);
  const bm = stableBodyMap(b);
  const ak = Object.keys(am).sort();
  const bk = Object.keys(bm).sort();
  if (ak.length !== bk.length) return false;
  for (let i = 0; i < ak.length; i++) {
    if (ak[i] !== bk[i]) return false;
    if (am[ak[i]] !== bm[ak[i]]) return false;
  }
  return true;
}

export function migrateLegacyRepeatedJsonArrays(fields: MessageField[], body: BodyField[]): BodyField[] {
  // Legacy format: path == repeated field base path, value is a JSON array string, e.g. tags: '["a","b"]'
  const repeatedBasePaths = new Set(
    (fields || [])
      .filter((f) => !!f && !!(f.path || f.name) && !!f.repeated)
      .map((f) => (f.path || f.name || '').trim())
      .filter(Boolean),
  );

  const byPath: Record<string, BodyField> = {};
  for (const bf of body || []) {
    if (bf?.path) byPath[bf.path] = bf;
  }

  let changed = false;
  const next: BodyField[] = [];
  for (const bf of body || []) {
    const p = bf?.path || '';
    if (!p || !repeatedBasePaths.has(p)) {
      next.push(bf);
      continue;
    }

    // If already using bracket notation, keep as-is.
    const hasBracketChildren = Object.keys(byPath).some((k) => k.startsWith(`${p}[`));
    if (hasBracketChildren) {
      next.push(bf);
      continue;
    }

    const v = bf.value;
    let arr: unknown[] | null = null;
    
    // Handle case where value is already an array (from backend JSON serialization)
    if (Array.isArray(v)) {
      arr = v;
    } else if (typeof v === 'string') {
      // Handle legacy format: value is a JSON array string, e.g. '["a","b"]'
      const trimmed = v.trim();
      if (!trimmed.startsWith('[')) {
        next.push(bf);
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!Array.isArray(parsed)) {
          next.push(bf);
          continue;
        }
        arr = parsed;
      } catch {
        next.push(bf);
        continue;
      }
    } else {
      // Not an array or string, skip migration
      next.push(bf);
      continue;
    }
    
    // Drop the legacy base field and expand to indexed paths.
    changed = true;
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const itemStr = typeof item === 'string' ? item : JSON.stringify(item);
      next.push({ path: `${p}[${i}]`, value: itemStr });
    }
  }

  return changed ? next : body;
}

export function getArrayIndicesFromBody(body: BodyField[], basePath: string): number[] {
  const indices = new Set<number>();
  const prefix = `${basePath}[`;
  for (const b of body || []) {
    const p = b?.path || '';
    if (!p.startsWith(prefix)) continue;
    const m = p.slice(prefix.length).match(/^(\d+)\](\.|$)/);
    if (!m) continue;
    const idx = Number(m[1]);
    if (!Number.isNaN(idx)) indices.add(idx);
  }
  return Array.from(indices).sort((a, b) => a - b);
}

export function withBodyValue(body: BodyField[], path: string, value: string): BodyField[] {
  const idx = (body || []).findIndex((b) => b?.path === path);
  if (idx === -1) return [...(body || []), { path, value }];
  const next = [...body];
  next[idx] = { ...next[idx], value };
  return next;
}

export function removeBodyPrefix(body: BodyField[], prefix: string): BodyField[] {
  const out: BodyField[] = [];
  for (const b of body || []) {
    const p = b?.path || '';
    if (p === prefix) continue;
    if (p.startsWith(prefix + '.')) continue;
    out.push(b);
  }
  return out;
}

function parseIndexedPath(basePath: string, path: string): { index: number; rest: string } | null {
  const pref = `${basePath}[`;
  if (!path.startsWith(pref)) return null;
  const m = path.slice(pref.length).match(/^(\d+)\](.*)$/);
  if (!m) return null;
  const index = Number(m[1]);
  if (Number.isNaN(index)) return null;
  const rest = m[2] || '';
  return { index, rest };
}

function replaceIndex(basePath: string, newIndex: number, rest: string): string {
  return `${basePath}[${newIndex}]${rest}`;
}

export function removeArrayIndexAndReindex(body: BodyField[], basePath: string, indexToRemove: number): BodyField[] {
  const items: { b: BodyField; idx: number; rest: string }[] = [];
  for (const b of body || []) {
    const parsed = b?.path ? parseIndexedPath(basePath, b.path) : null;
    if (!parsed) {
      items.push({ b, idx: -1, rest: '' });
      continue;
    }
    items.push({ b, idx: parsed.index, rest: parsed.rest });
  }

  const out: BodyField[] = [];
  for (const it of items) {
    if (it.idx === -1) {
      out.push(it.b);
      continue;
    }
    if (it.idx === indexToRemove) continue; // drop
    if (it.idx > indexToRemove) {
      out.push({
        ...it.b,
        path: replaceIndex(basePath, it.idx - 1, it.rest),
      });
      continue;
    }
    out.push(it.b);
  }
  return out;
}

type RawTreeNode = {
  name: string;
  fullPath: string;
  children: Map<string, RawTreeNode>;
  // Ordering hint (best-effort) based on min protobuf field number in this subtree
  order: number;
  // If this node corresponds to an actual protobuf field (container or leaf), pin order to that field number
  pinnedOrder?: number;
  // leaf field (if path refers to a primitive/enum/bytes)
  leafField?: MessageField;
  // field metadata that exactly matches this node's full path (useful for repeated/message containers)
  selfField?: MessageField;
};

function ensureChild(node: RawTreeNode, part: string, fullPath: string): RawTreeNode {
  const existing = node.children.get(part);
  if (existing) return existing;
  const created: RawTreeNode = { name: part, fullPath, children: new Map(), order: Number.POSITIVE_INFINITY };
  node.children.set(part, created);
  return created;
}

export function buildSchemaTree(
  fields: MessageField[],
  schemaCache?: Map<string, MessageSchemaMeta>,
): RawTreeNode {
  const root: RawTreeNode = { name: 'root', fullPath: '', children: new Map(), order: Number.POSITIVE_INFINITY };
  for (const f of fields || []) {
    const rawPath = (f.path || f.name || '').trim();
    if (!rawPath) continue;
    const parts = rawPath.split('.').filter(Boolean);
    let cursor = root;
    let acc = '';
    const orderHint = Number.isFinite(f.number) && f.number > 0 ? f.number : Number.POSITIVE_INFINITY;
    const visited: RawTreeNode[] = [root];
    for (const part of parts) {
      acc = acc ? `${acc}.${part}` : part;
      cursor = ensureChild(cursor, part, acc);
      visited.push(cursor);
    }
    // Propagate min order up the chain so object groups keep proto order
    for (const n of visited) {
      // If this node corresponds to a real protobuf field (pinnedOrder), do NOT let descendants reorder it.
      if (n.pinnedOrder != null) continue;
      if (orderHint < n.order) n.order = orderHint;
    }
    // Store leaf vs self metadata based on whether this field is a message container.
    // Note: backend includes nested fields as dot-path leaves; container fields may or may not appear.
    if (cursor.fullPath === rawPath) {
      // Well-known types that should be expanded (like Timestamp with seconds/nanos) are handled
      // by the backend providing nested fields, so we treat them like regular message fields
      if (f.repeated || f.message) {
        cursor.selfField = f;
      } else {
        cursor.leafField = f;
      }
      // Pin the order of this node to its own field number (prevents nested fields from pulling it earlier).
      if (orderHint !== Number.POSITIVE_INFINITY) {
        cursor.pinnedOrder = orderHint;
        cursor.order = orderHint;
      }
    }
  }
  
  // After building the tree from fields, enrich message-type nodes with no children from schema (so nested structure shows for gRPC when backend returns only top-level fields)
  if (schemaCache) {
    const enrichNode = (node: RawTreeNode) => {
      // Repeated message type array with no children: add element structure from schema
      if (node.selfField?.repeated && node.selfField?.message && node.selfField?.messageType && node.children.size === 0) {
        const nestedSchema = schemaCache.get(node.selfField.messageType);
        if (nestedSchema?.fields) {
          for (const nestedField of nestedSchema.fields) {
            const nestedPath = `${node.fullPath}.${nestedField.name}`;
            const nestedNode = ensureChild(node, nestedField.name, nestedPath);
            const messageField: MessageField = {
              path: nestedPath,
              name: nestedField.name,
              number: nestedField.number,
              type: nestedField.kind,
              repeated: nestedField.cardinality === 'repeated',
              optional: nestedField.cardinality === 'optional',
              message: nestedField.kind === 'message' || !!nestedField.messageFqmn,
              messageType: nestedField.messageFqmn,
              enum: nestedField.kind === 'enum' || !!nestedField.enum,
              enumName: nestedField.enum?.name,
            };
            if (nestedField.cardinality === 'repeated' || nestedField.kind === 'message' || nestedField.messageFqmn) {
              nestedNode.selfField = messageField;
            } else {
              nestedNode.leafField = messageField;
            }
            nestedNode.order = nestedField.number;
            nestedNode.pinnedOrder = nestedField.number;
          }
        }
      }
      // Non-repeated message type field with no children (e.g. payment_method): add nested fields from schema so gRPC body matches HTTP
      if (
        node.selfField &&
        !node.selfField.repeated &&
        (node.selfField.message || node.selfField.messageType) &&
        node.children.size === 0
      ) {
        const messageType = node.selfField.messageType;
        if (messageType) {
          const nestedSchema = schemaCache.get(messageType);
          if (nestedSchema?.fields && nestedSchema.fields.length > 0) {
            for (const nestedField of nestedSchema.fields) {
              const nestedPath = `${node.fullPath}.${nestedField.name}`;
              const nestedNode = ensureChild(node, nestedField.name, nestedPath);
              const messageField: MessageField = {
                path: nestedPath,
                name: nestedField.name,
                number: nestedField.number,
                type: nestedField.kind,
                repeated: nestedField.cardinality === 'repeated',
                optional: nestedField.cardinality === 'optional',
                message: nestedField.kind === 'message' || !!nestedField.messageFqmn,
                messageType: nestedField.messageFqmn,
                enum: nestedField.kind === 'enum' || !!nestedField.enum,
                enumName: nestedField.enum?.name,
              };
              if (nestedField.cardinality === 'repeated' || nestedField.kind === 'message' || nestedField.messageFqmn) {
                nestedNode.selfField = messageField;
              } else {
                nestedNode.leafField = messageField;
              }
              nestedNode.order = nestedField.number;
              nestedNode.pinnedOrder = nestedField.number;
            }
          }
        }
      }
      // Recursively enrich children
      for (const child of node.children.values()) {
        enrichNode(child);
      }
    };
    enrichNode(root);
  }
  
  return root;
}

function rawToJsonSkinNode(node: RawTreeNode, depth: number): JsonSkinNode {
  const self = node.selfField;
  const leaf = node.leafField;
  const children = Array.from(node.children.values())
    .sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name))
    .map((ch) => rawToJsonSkinNode(ch, depth + 1));

  // Detect map types: protobuf maps are represented as repeated message entries with "key" and "value" children
  // Check if this looks like a map entry type (has exactly "key" and "value" children)
  const isMapEntryType = children.length === 2 && 
    children.some(ch => ch.key === 'key') && 
    children.some(ch => ch.key === 'value');
  
  // If this is a repeated field that looks like a map entry type, treat it as a map (object), not an array
  if (self?.repeated && isMapEntryType) {
    // This is a map type - render as object, not array
    return {
      kind: 'object',
      key: node.name,
      path: node.fullPath,
      depth,
      selfField: self,
      children,
    };
  }

  if (self?.repeated) {
    const prim = getPrimitiveType(self);
    const isMessageArray = !!self.message || !!self.messageType || children.length > 0;
    return {
      kind: 'array',
      key: node.name,
      path: node.fullPath,
      depth,
      selfField: self,
      element: isMessageArray
        ? { kind: 'object', children, field: self }
        : { kind: 'scalar', primitiveType: prim, field: self },
    };
  }

  if (children.length > 0) {
    return {
      kind: 'object',
      key: node.name,
      path: node.fullPath,
      depth,
      selfField: self,
      children,
    };
  }

  if (leaf) {
    return {
      kind: 'field',
      key: node.name,
      path: node.fullPath,
      depth,
      field: leaf,
      primitiveType: getPrimitiveType(leaf),
    };
  }

  // Message-type field with no children (e.g. empty nested message): render as object so UI shows nested type, not string.
  if (self && (self.message || self.messageType) && !self.repeated) {
    return {
      kind: 'object',
      key: node.name,
      path: node.fullPath,
      depth,
      selfField: self,
      children: [],
    };
  }

  // Best-effort: treat unknown terminal nodes as string fields (shouldn't happen, but avoids blank renders).
  const fallbackField: MessageField = {
    name: node.name,
    number: 0,
    type: 'string',
    repeated: false,
    optional: true,
    message: false,
  };
  return {
    kind: 'field',
    key: node.name,
    path: node.fullPath,
    depth,
    field: fallbackField,
    primitiveType: 'string',
  };
}

export function buildJsonSkinNodes(
  fields: MessageField[],
  schemaCache?: Map<string, MessageSchemaMeta>,
): JsonSkinNode[] {
  const tree = buildSchemaTree(fields, schemaCache);
  return Array.from(tree.children.values())
    .sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name))
    .map((ch) => rawToJsonSkinNode(ch, 0));
}

type BuildLinesArgs = {
  nodes: JsonSkinNode[];
  body: BodyField[];
  collapsedPaths: Set<string>;
  searchQuery: string;
  filledOnly: boolean;
  showTypes: boolean;
  oneofSelections: Record<string, string | undefined>;
};

function isNonEmptyValue(v: unknown): boolean {
  if (v == null) return false;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.trim().length > 0 && s.trim() !== '""';
}

function shouldIncludeForSearch(path: string, key: string, value: string, q: string): boolean {
  if (!q) return true;
  const qq = q.toLowerCase();
  return (
    key.toLowerCase().includes(qq) ||
    path.toLowerCase().includes(qq) ||
    value.toLowerCase().includes(qq)
  );
}

function hasAnyFilledDescendant(node: JsonSkinNode, valueMap: Record<string, string>, basePrefix?: string): boolean {
  if (node.kind === 'field') {
    const v = valueMap[node.path] ?? '';
    return isNonEmptyValue(v);
  }
  if (node.kind === 'array') {
    const idxs = getArrayIndicesFromBody(
      Object.keys(valueMap).map((p) => ({ path: p, value: valueMap[p] })),
      node.path,
    );
    if (idxs.length === 0) return false;
    if (node.element.kind === 'scalar') {
      return idxs.some((i) => isNonEmptyValue(valueMap[`${node.path}[${i}]`] ?? ''));
    }
    // message arrays: any descendant under any index
    return idxs.some((i) => {
      const prefix = `${node.path}[${i}].`;
      return Object.keys(valueMap).some((p) => p.startsWith(prefix) && isNonEmptyValue(valueMap[p]));
    });
  }
  // object
  return node.children.some((ch) => hasAnyFilledDescendant(ch, valueMap, basePrefix));
}

function hasAnySearchMatch(node: JsonSkinNode, valueMap: Record<string, string>, q: string): boolean {
  if (!q) return true;
  if (node.kind === 'field') {
    const v = valueMap[node.path] ?? '';
    return shouldIncludeForSearch(node.path, node.key, v, q);
  }
  if (node.kind === 'array') {
    if (shouldIncludeForSearch(node.path, node.key, '', q)) return true;
    const idxs = getArrayIndicesFromBody(
      Object.keys(valueMap).map((p) => ({ path: p, value: valueMap[p] })),
      node.path,
    );
    if (node.element.kind === 'scalar') {
      return idxs.some((i) => shouldIncludeForSearch(`${node.path}[${i}]`, `[${i}]`, valueMap[`${node.path}[${i}]`] ?? '', q));
    }
    // message arrays
    return idxs.some((i) => {
      const itemPath = `${node.path}[${i}]`;
      const prefix = `${itemPath}.`;
      const schemaMatch =
        node.element.kind === 'object'
          ? node.element.children.some((ch: JsonSkinNode) =>
              hasAnySearchMatch(virtualizeForArrayIndex(ch, node.path, i, node.depth), valueMap, q),
            )
          : false;
      const extraMatch = Object.keys(valueMap).some(
        (p) => p.startsWith(prefix) && shouldIncludeForSearch(p, p, valueMap[p] ?? '', q),
      );
      return shouldIncludeForSearch(itemPath, `[${i}]`, '', q) || schemaMatch || extraMatch;
    });
  }
  // object
  if (shouldIncludeForSearch(node.path, node.key, '', q)) return true;
  return node.children.some((ch) => hasAnySearchMatch(ch, valueMap, q));
}

function replaceBasePrefix(path: string, basePath: string, index: number): string {
  const dotPrefix = `${basePath}.`;
  if (path === basePath) return `${basePath}[${index}]`;
  if (path.startsWith(dotPrefix)) {
    return `${basePath}[${index}].${path.slice(dotPrefix.length)}`;
  }
  return path;
}

function virtualizeForArrayIndex(node: JsonSkinNode, basePath: string, index: number, arrayDepth: number): JsonSkinNode {
  const depthOffset = (arrayDepth + 1) - 0; // item line is arrayDepth+1, children build from there
  if (node.kind === 'field') {
    return {
      ...node,
      path: replaceBasePrefix(node.path, basePath, index),
      depth: depthOffset + node.depth,
    };
  }
  if (node.kind === 'array') {
    return {
      ...node,
      path: replaceBasePrefix(node.path, basePath, index),
      depth: depthOffset + node.depth,
      // selfField is unchanged; element schema stays the same.
    };
  }
  return {
    ...node,
    path: replaceBasePrefix(node.path, basePath, index),
    depth: depthOffset + node.depth,
    children: node.children.map((ch) => virtualizeForArrayIndex(ch, basePath, index, arrayDepth)),
  };
}

function buildLinesForNode(
  node: JsonSkinNode,
  valueMap: Record<string, string>,
  args: BuildLinesArgs,
  out: JsonSkinLine[],
): void {
  const { collapsedPaths, searchQuery, filledOnly, showTypes } = args;

  if (filledOnly && !hasAnyFilledDescendant(node, valueMap)) return;
  if (searchQuery && !hasAnySearchMatch(node, valueMap, searchQuery)) return;

  if (node.kind === 'field') {
    const v = valueMap[node.path] ?? '';
    if (filledOnly && !isNonEmptyValue(v)) return;
    if (searchQuery && !shouldIncludeForSearch(node.path, node.key, v, searchQuery)) return;
    out.push({
      kind: 'field',
      id: `f:${node.path}`,
      depth: node.depth,
      path: node.path,
      key: node.key,
      primitiveType: node.primitiveType,
      typeHint: showTypes ? typeHintForField(node.field) : undefined,
      oneof: !!(node.field as any).oneof,
    });
    return;
  }

  if (node.kind === 'object') {
    const isCollapsed = collapsedPaths.has(node.path);
    const typeHint = showTypes && node.selfField ? typeHintForField(node.selfField) : undefined;
    
    // Detect if this is a map type: has exactly two children named "key" and "value"
    const isMapType = node.children.length === 2 && 
      node.children.some(ch => ch.key === 'key') && 
      node.children.some(ch => ch.key === 'value');
    
    out.push({
      kind: 'objectOpen',
      id: `o+:${node.path}`,
      depth: node.depth,
      path: node.path,
      key: node.key,
      typeHint,
      oneof: !!(node.selfField as any)?.oneof,
    });
    if (!isCollapsed) {
      // For map types, extract actual map keys from valueMap and render them
      if (isMapType) {
        const mapPrefix = node.path + '.';
        const mapKeys = new Set<string>();
        // Extract map keys from valueMap paths like "user.metadata.plan" -> "plan"
        for (const path in valueMap) {
          if (path.startsWith(mapPrefix)) {
            const rest = path.slice(mapPrefix.length);
            const firstDot = rest.indexOf('.');
            if (firstDot > 0) {
              // This is a nested field under a map key (e.g., "user.address_book.home.street")
              const mapKey = rest.slice(0, firstDot);
              mapKeys.add(mapKey);
            } else if (firstDot === -1 && rest) {
              // This is a direct map value (e.g., "user.metadata.plan")
              mapKeys.add(rest);
            }
          }
        }
        
        // Get the value type from the "value" child
        const valueChild = node.children.find(ch => ch.key === 'value');
        const valueType = valueChild?.kind === 'field' ? valueChild.primitiveType : 
                         valueChild?.kind === 'object' ? 'message' : 'string';
        
        // Render each map entry
        const sortedKeys = Array.from(mapKeys).sort();
        for (const mapKey of sortedKeys) {
          const mapKeyPath = `${node.path}.${mapKey}`;
          // Check if this is a message value type (like address_book.home)
          if (valueChild?.kind === 'object' && valueChild.children.length > 0) {
            const mapKeyCollapsed = collapsedPaths.has(mapKeyPath);
            // Render as nested object
            out.push({
              kind: 'objectOpen',
              id: `o+:${mapKeyPath}`,
              depth: node.depth + 1,
              path: mapKeyPath,
              key: mapKey,
              typeHint: showTypes && valueChild.selfField ? typeHintForField(valueChild.selfField) : undefined,
            });
            if (!mapKeyCollapsed) {
              // Render nested fields only when this map key object is not collapsed
              for (const nestedChild of valueChild.children) {
                const nestedPath = `${mapKeyPath}.${nestedChild.key}`;
                const virtualNested: JsonSkinNode = {
                  ...nestedChild,
                  path: nestedPath,
                  depth: node.depth + 2,
                };
                buildLinesForNode(virtualNested, valueMap, args, out);
              }
            }
            out.push({
              kind: 'objectClose',
              id: `o-:${mapKeyPath}`,
              depth: node.depth + 1,
              path: mapKeyPath,
            });
          } else {
            // Render as simple field
            const mapValuePath = mapKeyPath;
            const v = valueMap[mapValuePath] ?? '';
            if (filledOnly && !isNonEmptyValue(v)) continue;
            if (searchQuery && !shouldIncludeForSearch(mapValuePath, mapKey, v, searchQuery)) continue;
            out.push({
              kind: 'field',
              id: `f:${mapValuePath}`,
              depth: node.depth + 1,
              path: mapValuePath,
              key: mapKey,
              primitiveType: valueType as JsonSkinPrimitiveType,
              typeHint: showTypes && valueChild?.kind === 'field' ? typeHintForField(valueChild.field) : undefined,
            });
          }
        }
        // Add "+ Add item" button for maps
        if (!filledOnly && !searchQuery) {
          const keyChild = node.children.find(ch => ch.key === 'key');
          const keyPrimType = keyChild?.kind === 'field' ? keyChild.field.type : 'string';
          out.push({
            kind: 'addArrayItem',
            id: `add:${node.path}`,
            depth: node.depth + 1,
            basePath: node.path,
            isMap: true,
            mapValueKind: valueChild?.kind === 'object' ? 'object' : 'scalar',
            mapKeyType: keyPrimType,
          });
        }
        out.push({ kind: 'objectClose', id: `o-:${node.path}`, depth: node.depth, path: node.path });
        return;
      }
      
      // oneof handling at this object scope (group direct children by oneofName)
      const groups = new Map<string, JsonSkinNode[]>();
      for (const ch of node.children) {
        const oneofName =
          ch.kind === 'field'
            ? (ch.field.oneofName as string | undefined)
            : ch.kind === 'array'
              ? (ch.selfField.oneofName as string | undefined)
              : (ch.selfField?.oneofName as string | undefined);
        if (!oneofName) continue;
        if (!groups.has(oneofName)) groups.set(oneofName, []);
        groups.get(oneofName)!.push(ch);
      }

      const handledGroups = new Set<string>();
      for (const ch of node.children) {
        const oneofName =
          ch.kind === 'field'
            ? (ch.field.oneofName as string | undefined)
            : ch.kind === 'array'
              ? (ch.selfField.oneofName as string | undefined)
              : (ch.selfField?.oneofName as string | undefined);

        if (!oneofName) {
          buildLinesForNode(ch, valueMap, args, out);
          continue;
        }

        if (handledGroups.has(oneofName)) continue;
        handledGroups.add(oneofName);

        const members = (groups.get(oneofName) || []).slice();
        // Preserve existing order (node.children already proto-ordered), but ensure stable order within group
        // by sorting by depth+key as fallback
        members.sort((a, b) => (a.depth - b.depth) || a.key.localeCompare(b.key));

        const groupId = `${node.path}::${oneofName}`;
        const explicit = args.oneofSelections[groupId];
        const inferred =
          members.find((m) => hasAnyFilledDescendant(m, valueMap))?.key || members[0]?.key || '';
        const selectedKey = explicit || inferred;
        const selected = members.find((m) => m.key === selectedKey) || members[0];
        if (!selected) continue;

        const oneofPath = `${node.path}.__oneof__.${oneofName}`;
        const oneofCollapsed = collapsedPaths.has(oneofPath);
        out.push({
          kind: 'oneofSelector',
          id: `oneof:${groupId}`,
          depth: selected.depth,
          groupId,
          parentPath: node.path,
          oneofName,
          options: members.map((m) => ({ key: m.key, path: m.path })),
          selectedKey: selected.key,
          collapsed: oneofCollapsed,
        });

        if (!oneofCollapsed) {
          // Render the selected member as visually nested under the selector (purple guides),
          // without changing stored paths.
          buildLinesForNode(bumpDepth(selected, 1, true), valueMap, args, out);
        }
      }
      out.push({ kind: 'objectClose', id: `o-:${node.path}`, depth: node.depth, path: node.path });
    }
    return;
  }

  // array
  const isCollapsed = collapsedPaths.has(node.path);
  const typeHint = showTypes ? typeHintForField(node.selfField) : undefined;
  out.push({
    kind: 'arrayOpen',
    id: `a+:${node.path}`,
    depth: node.depth,
    path: node.path,
    key: node.key,
    typeHint,
    oneof: !!(node.selfField as any)?.oneof,
  });

  if (!isCollapsed) {
    const idxs = getArrayIndicesFromBody(args.body, node.path);
    if (node.element.kind === 'scalar') {
      for (const i of idxs) {
        const itemPath = `${node.path}[${i}]`;
        const vv = valueMap[itemPath] ?? '';
        if (filledOnly && !isNonEmptyValue(vv)) continue;
        if (searchQuery && !shouldIncludeForSearch(itemPath, `[${i}]`, vv, searchQuery)) continue;
        const itemField: MessageField = { ...node.element.field, repeated: false };
        const itemTypeHint = showTypes ? typeHintForField(itemField) : undefined;
        out.push({
          kind: 'arrayItemScalar',
          id: `ai:${itemPath}`,
          depth: node.depth + 1,
          basePath: node.path,
          index: i,
          path: itemPath,
          primitiveType: node.element.primitiveType,
          typeHint: itemTypeHint,
        });
      }
      if (!filledOnly && !searchQuery) {
        out.push({ kind: 'addArrayItem', id: `add:${node.path}`, depth: node.depth + 1, basePath: node.path });
      }
      out.push({ kind: 'arrayClose', id: `a-:${node.path}`, depth: node.depth, path: node.path });
      return;
    }

    // message array: render each existing index as an object
    for (const i of idxs) {
      const itemBase = `${node.path}[${i}]`;
      out.push({
        kind: 'arrayItemObjectOpen',
        id: `aio+:${itemBase}`,
        depth: node.depth + 1,
        basePath: node.path,
        index: i,
        path: itemBase,
      });
      // Children render under `${basePath}[i].*` and get deeper indentation.
      if (node.element.kind === 'object') {
        const virtualChildren = node.element.children.map((ch) => virtualizeForArrayIndex(ch, node.path, i, node.depth));
        virtualChildren.forEach((ch) => buildLinesForNode(ch, valueMap, args, out));
      }
      out.push({
        kind: 'arrayItemObjectClose',
        id: `aio-:${itemBase}`,
        depth: node.depth + 1,
        basePath: node.path,
        index: i,
        path: itemBase,
      });
    }
    if (!filledOnly && !searchQuery) {
      out.push({ kind: 'addArrayItem', id: `add:${node.path}`, depth: node.depth + 1, basePath: node.path });
    }
    out.push({ kind: 'arrayClose', id: `a-:${node.path}`, depth: node.depth, path: node.path });
  }
}

export function buildJsonSkinLines(args: BuildLinesArgs): JsonSkinLine[] {
  const valueMap = getBodyValueMap(args.body);
  const lines: JsonSkinLine[] = [{ kind: 'rootOpen', id: 'root:{', depth: 0 }];
  for (const n of args.nodes) buildLinesForNode(n, valueMap, args, lines);
  lines.push({ kind: 'rootClose', id: 'root:}', depth: 0 });
  return lines;
}

function bumpDepth(node: JsonSkinNode, delta: number, forceOneof: boolean): JsonSkinNode {
  if (node.kind === 'field') {
    const field = forceOneof ? ({ ...node.field, oneof: true } as MessageField) : node.field;
    return { ...node, depth: node.depth + delta, field };
  }
  if (node.kind === 'array') {
    const selfField = forceOneof ? ({ ...node.selfField, oneof: true } as MessageField) : node.selfField;
    return {
      ...node,
      depth: node.depth + delta,
      selfField,
      element:
        node.element.kind === 'scalar'
          ? {
              ...node.element,
              field: forceOneof ? ({ ...node.element.field, oneof: true } as MessageField) : node.element.field,
            }
          : {
              ...node.element,
              field: forceOneof ? ({ ...node.element.field, oneof: true } as MessageField) : node.element.field,
              children: node.element.children.map((ch) => bumpDepth(ch, delta, forceOneof)),
            },
    };
  }
  const selfField = node.selfField
    ? (forceOneof ? ({ ...node.selfField, oneof: true } as MessageField) : node.selfField)
    : undefined;
  return { ...node, depth: node.depth + delta, selfField, children: node.children.map((ch) => bumpDepth(ch, delta, forceOneof)) };
}


