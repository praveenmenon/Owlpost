import type { BodyField, EnumValueMeta, FieldSchemaMeta, MessageField, MessageSchemaMeta } from './types';

export type RandomFn = () => number;

type RealisticBodyOptions = {
  rng?: RandomFn;
  currentBody?: BodyField[];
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
const BOOL_TYPES = new Set(['BOOL', 'TYPE_BOOL']);
const STRING_TYPES = new Set(['STRING', 'TYPE_STRING']);
const BYTES_TYPES = new Set(['BYTES', 'TYPE_BYTES']);

const nowIso = () => new Date().toISOString();

const randInt = (rng: RandomFn, min: number, max: number): number => {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return Math.floor(rng() * (hi - lo + 1)) + lo;
};

const pick = <T>(values: T[], rng: RandomFn): T => values[randInt(rng, 0, values.length - 1)];

const normalizeKind = (kind?: string): string => String(kind || '').replace(/^type_/i, '').toUpperCase();

const getPathHint = (path: string): string => {
  const last = path.split('.').pop() || path;
  return last.replace(/\[\d+\]/g, '').toLowerCase();
};

const sampleStringForPath = (path: string, rng: RandomFn): string => {
  const hint = getPathHint(path);
  if (hint.includes('email')) return `test.user${randInt(rng, 1, 99)}@example.com`;
  if (hint.includes('phone') || hint.includes('mobile')) return '+14155550123';
  if (hint.includes('url') || hint.includes('uri')) return 'https://api.example.com/resource';
  if (hint.includes('name')) return pick(['Sample Name', 'Test User', 'Demo Account'], rng);
  if (hint.includes('city')) return pick(['San Francisco', 'Austin', 'Seattle'], rng);
  if (hint.includes('country')) return pick(['US', 'CA', 'IN'], rng);
  if (hint.includes('id') || hint.endsWith('uuid')) return `id_${randInt(rng, 1000, 9999)}`;
  if (hint.includes('token')) return `tok_${randInt(rng, 100000, 999999)}`;
  if (hint.includes('status')) return pick(['active', 'pending', 'completed'], rng);
  return pick(['sample-text', 'test-value', 'hello-world'], rng);
};

const sampleNumberLike = (kind: string, rng: RandomFn): string => {
  if (FLOAT_TYPES.has(kind)) return (rng() * 100).toFixed(2);
  if (kind.startsWith('U') || kind.includes('UINT') || kind.includes('FIXED')) {
    return String(randInt(rng, 1, 10000));
  }
  return String(randInt(rng, -10000, 10000));
};

const sampleTemporalNumberForPath = (path: string, rng: RandomFn): string | null => {
  const key = getPathHint(path);
  const currentYear = new Date().getUTCFullYear();
  const currentEpochSeconds = Math.floor(Date.now() / 1000);

  if (key === 'year' || key.endsWith('year')) return String(randInt(rng, currentYear, currentYear + 10));
  if (key === 'month' || key.endsWith('month')) return String(randInt(rng, 1, 12));
  if (key === 'day' || key.endsWith('day')) return String(randInt(rng, 1, 28));
  if (key === 'hour' || key.endsWith('hour')) return String(randInt(rng, 0, 23));
  if (key === 'minute' || key === 'minutes' || key.endsWith('minute') || key.endsWith('minutes')) return String(randInt(rng, 0, 59));
  if (key === 'second' || key === 'seconds' || key.endsWith('second') || key.endsWith('seconds')) {
    // Keep timestamp-like seconds positive and close to "now" for realistic samples.
    return String(currentEpochSeconds + randInt(rng, 0, 86_400));
  }
  if (key === 'millis' || key === 'milliseconds' || key.endsWith('millis') || key.endsWith('milliseconds')) return String(randInt(rng, 0, 999));
  if (key === 'nanos' || key === 'nanoseconds' || key.endsWith('nanos') || key.endsWith('nanoseconds')) {
    return String(randInt(rng, 0, 999_999_999));
  }
  return null;
};

const getEnumNames = (enumValues?: string[] | EnumValueMeta[], enumNames?: string[]): string[] => {
  if (Array.isArray(enumValues) && enumValues.length > 0) {
    if (typeof enumValues[0] === 'string') return enumValues as string[];
    return (enumValues as EnumValueMeta[]).map((v) => v.name).filter(Boolean);
  }
  if (Array.isArray(enumNames) && enumNames.length > 0) return enumNames;
  return [];
};

const sampleWktValue = (wktType: string, path: string, rng: RandomFn): string => {
  switch (wktType) {
    case 'google.protobuf.Timestamp':
      return nowIso();
    case 'google.protobuf.Duration':
      return `${randInt(rng, 1, 120)}s`;
    case 'google.protobuf.FieldMask':
      return 'display_name,email';
    case 'google.protobuf.StringValue':
      return sampleStringForPath(path, rng);
    case 'google.protobuf.BoolValue':
      return rng() > 0.5 ? 'true' : 'false';
    case 'google.protobuf.Int32Value':
    case 'google.protobuf.Int64Value':
    case 'google.protobuf.UInt32Value':
    case 'google.protobuf.UInt64Value':
      return sampleNumberLike(normalizeKind(wktType.split('.').pop()), rng);
    case 'google.protobuf.FloatValue':
      return sampleNumberLike('FLOAT', rng);
    case 'google.protobuf.DoubleValue':
      return sampleNumberLike('DOUBLE', rng);
    case 'google.protobuf.BytesValue':
      return 'c2FtcGxlLWJ5dGVz';
    case 'google.protobuf.Struct':
      return '{"env":"test","enabled":true}';
    case 'google.protobuf.ListValue':
      return '["sample",1,true]';
    case 'google.protobuf.Value':
      return '"sample-value"';
    case 'google.protobuf.Any':
      return '{"@type":"type.googleapis.com/google.protobuf.StringValue","value":"sample"}';
    case 'google.protobuf.Empty':
      return '{}';
    default:
      return '{}';
  }
};

export const isTimestampField = (field: MessageField): boolean =>
  !!(field.message && field.messageType && field.messageType.includes('google.protobuf.Timestamp'));

export const getDefaultValueForField = (field: MessageField): string => {
  if (field.repeated) return '[]';
  if ((field as { enum?: boolean }).enum) {
    const opts = getEnumNames(field.enumValues, field.enumValuesNames);
    return opts[0] || '';
  }

  const t = normalizeKind(field.type);
  if (STRING_TYPES.has(t)) return '';
  if (INT_TYPES.has(t)) return '0';
  if (FLOAT_TYPES.has(t)) return '0.0';
  if (BOOL_TYPES.has(t)) return 'false';
  if (BYTES_TYPES.has(t)) return '';
  return field.message ? '{}' : '';
};

export const filterFieldsForMinimalBody = (fields: MessageField[]): MessageField[] => {
  const oneofPrefixes = new Set<string>();
  fields.forEach((f) => {
    if ((f as { oneof?: boolean }).oneof && f.message && (f.path || f.name)) {
      oneofPrefixes.add((f.path || f.name)!);
    }
  });

  return fields
    .filter((f) => !isTimestampField(f))
    .filter((f) => {
      if ((f as { oneof?: boolean }).oneof) return false;
      const p = (f.path || f.name) || '';
      for (const pref of oneofPrefixes) {
        if (p.startsWith(pref + '.')) return false;
      }
      return true;
    });
};

export const generateMinimalBody = (fields: MessageField[]): BodyField[] =>
  filterFieldsForMinimalBody(fields).map((f) => ({
    path: f.path || f.name,
    value: getDefaultValueForField(f),
  }));

const sampleFieldValue = (
  field: MessageField,
  path: string,
  rng: RandomFn,
  enumFallback?: string[],
): string => {
  if ((field as { enum?: boolean }).enum) {
    const options = getEnumNames(field.enumValues, field.enumValuesNames);
    const merged = options.length > 0 ? options : enumFallback || [];
    return merged.length > 0 ? pick(merged, rng) : 'UNSPECIFIED';
  }

  const type = normalizeKind(field.type);
  const temporalNumber = sampleTemporalNumberForPath(path, rng);
  if (temporalNumber != null && (INT_TYPES.has(type) || FLOAT_TYPES.has(type))) {
    return temporalNumber;
  }
  if (STRING_TYPES.has(type)) return sampleStringForPath(path, rng);
  if (INT_TYPES.has(type) || FLOAT_TYPES.has(type)) return sampleNumberLike(type, rng);
  if (BOOL_TYPES.has(type)) return rng() > 0.5 ? 'true' : 'false';
  if (BYTES_TYPES.has(type)) return 'c2FtcGxlLWJ5dGVz';

  if (field.message && field.messageType?.startsWith('google.protobuf.')) {
    return sampleWktValue(field.messageType, path, rng);
  }

  return field.message ? '{}' : sampleStringForPath(path, rng);
};

const buildSchemaFieldByPath = (
  schema: MessageSchemaMeta | undefined,
  schemaCache: Map<string, MessageSchemaMeta>,
): Map<string, FieldSchemaMeta> => {
  const map = new Map<string, FieldSchemaMeta>();

  const walk = (s: MessageSchemaMeta | undefined, prefix: string) => {
    if (!s) return;
    for (const field of s.fields || []) {
      const seg = schemaPathSegment(field);
      if (!seg) continue;
      const path = prefix ? `${prefix}.${seg}` : seg;
      map.set(path, field);

      const nested = field.messageFqmn ? schemaCache.get(field.messageFqmn) : undefined;
      if (field.cardinality !== 'map' && nested) {
        walk(nested, path);
      }
    }
  };

  walk(schema, '');
  return map;
};

const chooseOneofField = (
  prefix: string,
  fields: FieldSchemaMeta[],
  currentBodyMap: Map<string, string>,
  rng: RandomFn,
): FieldSchemaMeta => {
  for (const candidate of fields) {
    const seg = schemaPathSegment(candidate);
    const candidatePath = prefix ? `${prefix}.${seg}` : seg;
    for (const existingPath of currentBodyMap.keys()) {
      if (existingPath === candidatePath || existingPath.startsWith(`${candidatePath}.`) || existingPath.startsWith(`${candidatePath}[`)) {
        return candidate;
      }
    }
  }

  const sorted = [...fields].sort((a, b) => (a.number || 0) - (b.number || 0));
  return sorted.length > 0 ? sorted[0] : pick(fields, rng);
};

const sampleMapKey = (kind: string, rng: RandomFn): string => {
  const t = normalizeKind(kind);
  if (t === 'BOOL') return rng() > 0.5 ? 'true' : 'false';
  if (INT_TYPES.has(t)) return String(randInt(rng, 1, 999));
  return 'key_1';
};

const sampleValueBySchemaKind = (
  kind: string,
  path: string,
  rng: RandomFn,
  enumValues?: EnumValueMeta[],
): string => {
  const t = normalizeKind(kind);
  const temporalNumber = sampleTemporalNumberForPath(path, rng);
  if (temporalNumber != null && (INT_TYPES.has(t) || FLOAT_TYPES.has(t))) return temporalNumber;
  if (enumValues && enumValues.length > 0) {
    const nonDeprecated = enumValues.filter((v) => !v.deprecated);
    const source = nonDeprecated.length > 0 ? nonDeprecated : enumValues;
    return pick(source.map((v) => v.name), rng);
  }
  if (STRING_TYPES.has(t)) return sampleStringForPath(path, rng);
  if (INT_TYPES.has(t) || FLOAT_TYPES.has(t)) return sampleNumberLike(t, rng);
  if (BOOL_TYPES.has(t)) return rng() > 0.5 ? 'true' : 'false';
  if (BYTES_TYPES.has(t)) return 'c2FtcGxlLWJ5dGVz';
  return sampleStringForPath(path, rng);
};

/** Proto field name segments — matches backend comprehensive `path` and JsonSkin editor keys. */
const schemaPathSegment = (field: FieldSchemaMeta): string => (field.name || field.jsonName || '').trim();

const makeBodyMap = (body: BodyField[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const field of body || []) {
    if (!field?.path) continue;
    map.set(field.path, String(field.value ?? ''));
  }
  return map;
};

const buildRealisticFromSchema = (
  schema: MessageSchemaMeta,
  schemaCache: Map<string, MessageSchemaMeta>,
  currentBody: Map<string, string>,
  rng: RandomFn,
): BodyField[] => {
  const out: BodyField[] = [];

  const emit = (path: string, value: string) => {
    out.push({ path, value });
  };

  const walk = (s: MessageSchemaMeta, prefix: string, ancestors: Set<string>) => {
    const oneofGroups = new Map<number, FieldSchemaMeta[]>();
    for (const field of s.fields || []) {
      if (typeof field.oneofIndex === 'number') {
        const list = oneofGroups.get(field.oneofIndex) || [];
        list.push(field);
        oneofGroups.set(field.oneofIndex, list);
      }
    }

    const chosenOneofs = new Map<number, FieldSchemaMeta>();
    for (const [index, members] of oneofGroups) {
      if (members.length === 0) continue;
      chosenOneofs.set(index, chooseOneofField(prefix, members, currentBody, rng));
    }

    for (const field of s.fields || []) {
      if (typeof field.oneofIndex === 'number') {
        const chosen = chosenOneofs.get(field.oneofIndex);
        if (chosen && chosen.name !== field.name) continue;
      }

      const seg = schemaPathSegment(field);
      if (!seg) continue;
      const path = prefix ? `${prefix}.${seg}` : seg;
      const kind = normalizeKind(field.kind);
      const nestedSchema = field.messageFqmn ? schemaCache.get(field.messageFqmn) : undefined;
      const wktType = field.wkt?.type || field.messageFqmn;

      if (field.cardinality === 'map') {
        const key = sampleMapKey(field.map?.keyKind || 'string', rng);
        const mapPath = `${path}.${key}`;

        if (field.map?.valueFqmn) {
          const mapValueSchema = schemaCache.get(field.map.valueFqmn);
          if (mapValueSchema) {
            emit(mapPath, '{}');
            if (!ancestors.has(mapValueSchema.fqmn)) {
              const nextAncestors = new Set(ancestors);
              nextAncestors.add(mapValueSchema.fqmn);
              walk(mapValueSchema, mapPath, nextAncestors);
            }
          } else {
            emit(mapPath, '{}');
          }
          continue;
        }

        emit(mapPath, sampleValueBySchemaKind(field.map?.valueKind || 'string', mapPath, rng));
        continue;
      }

      if (field.cardinality === 'repeated') {
        const arrayPath = `${path}[0]`;
        if (kind === 'MESSAGE' || nestedSchema) {
          if (wktType?.startsWith('google.protobuf.')) {
            emit(arrayPath, sampleWktValue(wktType, arrayPath, rng));
          } else if (nestedSchema) {
            emit(arrayPath, '{}');
            if (!ancestors.has(nestedSchema.fqmn)) {
              const nextAncestors = new Set(ancestors);
              nextAncestors.add(nestedSchema.fqmn);
              walk(nestedSchema, arrayPath, nextAncestors);
            }
          } else {
            emit(arrayPath, '{}');
          }
          continue;
        }

        emit(arrayPath, sampleValueBySchemaKind(kind, arrayPath, rng, field.enum?.values));
        continue;
      }

      if (kind === 'MESSAGE' || nestedSchema) {
        if (wktType?.startsWith('google.protobuf.')) {
          emit(path, sampleWktValue(wktType, path, rng));
        } else if (nestedSchema) {
          emit(path, '{}');
          if (!ancestors.has(nestedSchema.fqmn)) {
            const nextAncestors = new Set(ancestors);
            nextAncestors.add(nestedSchema.fqmn);
            walk(nestedSchema, path, nextAncestors);
          }
        } else {
          emit(path, '{}');
        }
        continue;
      }

      emit(path, sampleValueBySchemaKind(kind, path, rng, field.enum?.values));
    }
  };

  walk(schema, '', new Set([schema.fqmn]));
  return out;
};

const buildRealisticFromFields = (
  fields: MessageField[],
  schemaFieldByPath: Map<string, FieldSchemaMeta>,
  rng: RandomFn,
): BodyField[] => {
  const out: BodyField[] = [];
  for (const field of filterFieldsForMinimalBody(fields)) {
    const basePath = field.path || field.name;
    const path = field.repeated ? `${basePath}[0]` : basePath;
    const schemaField = schemaFieldByPath.get(basePath);
    const enumFallback = schemaField?.enum?.values?.map((v) => v.name);

    if (field.message && !field.messageType?.startsWith('google.protobuf.')) {
      out.push({ path, value: '{}' });
      continue;
    }

    out.push({ path, value: sampleFieldValue(field, path, rng, enumFallback) });
  }
  return out;
};

export const buildRealisticSampleBody = (
  fields: MessageField[],
  schema?: MessageSchemaMeta,
  schemaCache?: Map<string, MessageSchemaMeta>,
  options?: RealisticBodyOptions,
): BodyField[] => {
  const rng = options?.rng || Math.random;
  const cache = schemaCache || new Map<string, MessageSchemaMeta>();
  const currentBody = makeBodyMap(options?.currentBody || []);

  if (schema) {
    const mergedCache = new Map(cache);
    mergedCache.set(schema.fqmn, schema);
    return buildRealisticFromSchema(schema, mergedCache, currentBody, rng);
  }

  const schemaFieldByPath = buildSchemaFieldByPath(schema, cache);
  return buildRealisticFromFields(fields, schemaFieldByPath, rng);
};

export const clearBodyValues = (): BodyField[] => [];
