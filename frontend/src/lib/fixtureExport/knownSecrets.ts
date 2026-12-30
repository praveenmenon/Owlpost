import {
  isSecretKey,
  resolveEnvironmentMeta,
  type VariableSecretMeta,
} from '../secretVariables';

export type KnownSecret = {
  name: string;
  value: string;
};

export function knownSecretsFromWorkspace(
  environment: {
    variables?: Record<string, string>;
    secretKeys?: string[];
    variableMeta?: VariableSecretMeta;
  } | null | undefined,
  collectionVariables?: Record<string, string>,
): KnownSecret[] {
  const out: KnownSecret[] = [];
  const seen = new Set<string>();
  const meta = resolveEnvironmentMeta({
    variableMeta: environment?.variableMeta,
    secretKeys: environment?.secretKeys,
  });

  const add = (name: string, value: string, asSecret: boolean) => {
    const n = String(name || '').trim();
    const v = String(value ?? '');
    if (!n || !v || !asSecret) return;
    const key = `${n}\0${v}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name: n, value: v });
  };

  for (const [name, value] of Object.entries(environment?.variables || {})) {
    add(name, value, isSecretKey(name, meta));
  }
  for (const [name, value] of Object.entries(collectionVariables || {})) {
    add(name, value, isSecretKey(name));
  }
  return out;
}
