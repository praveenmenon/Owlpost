/**
 * Minimal YAML subset used for Owlpost v2 files.
 * Emits block YAML with JSON-quoted strings; parses that output plus plain
 * YAML written by the Go writer (maps, lists, scalars, flow JSON, and the
 * block scalars yaml.v3 emits for multiline strings).
 */

export function emitYaml(value: unknown): string {
  return emitBlock(value, 0) + "\n";
}

function emitBlock(value: unknown, indent: number): string {
  const pad = "  ".repeat(indent);
  if (value === null || value === undefined) return `${pad}null`;
  if (typeof value === "string") return `${pad}${JSON.stringify(value)}`;
  if (typeof value === "number" || typeof value === "boolean") return `${pad}${String(value)}`;
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value
      .map((item) => {
        if (item !== null && typeof item === "object") {
          const inner = emitBlock(item, indent + 1);
          const lines = inner.split("\n");
          lines[0] = `${pad}- ${lines[0].slice((indent + 1) * 2)}`;
          return lines.join("\n");
        }
        return `${pad}- ${scalarText(item)}`;
      })
      .join("\n");
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return `${pad}{}`;
    return entries
      .map(([key, v]) => {
        if (v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0) {
          return `${pad}${key}:\n${emitBlock(v, indent + 1)}`;
        }
        if (Array.isArray(v) && v.length > 0 && typeof v[0] === "object" && v[0] !== null) {
          return `${pad}${key}:\n${emitBlock(v, indent + 1)}`;
        }
        if (Array.isArray(v) && v.length > 0) {
          return `${pad}${key}:\n${v.map((i) => `${pad}  - ${scalarText(i)}`).join("\n")}`;
        }
        return `${pad}${key}: ${scalarText(v)}`;
      })
      .join("\n");
  }
  return `${pad}${scalarText(value)}`;
}

function scalarText(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

export function parseYaml(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed);
    } catch {
      /* fall through */
    }
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.trimStart().startsWith("#"));
  const [value] = parseBlock(lines, 0, 0);
  return value;
}

function indentOf(line: string): number {
  const m = line.match(/^ */);
  return m ? m[0].length : 0;
}

function parseBlock(lines: string[], start: number, indent: number): [unknown, number] {
  let i = start;
  if (i >= lines.length) return [null, i];
  const first = lines[i].slice(indent);
  if (first.startsWith("- ") || first.trim() === "-") {
    const arr: unknown[] = [];
    while (i < lines.length && indentOf(lines[i]) === indent && lines[i].slice(indent).startsWith("-")) {
      const rest = lines[i].slice(indent + 1).trim();
      if (rest === "") {
        const [v, ni] = parseBlock(lines, i + 1, indent + 2);
        arr.push(v);
        i = ni;
      } else if (isKeyValue(rest)) {
        // Inline map start: rewrite as a block line at indent+2.
        lines[i] = " ".repeat(indent + 2) + rest;
        const [v, ni] = parseBlock(lines, i, indent + 2);
        arr.push(v);
        i = ni;
      } else if (parseBlockScalarHeader(rest)) {
        const [text, ni] = consumeBlockScalar(lines, i + 1, indent, parseBlockScalarHeader(rest)!);
        arr.push(text);
        i = ni;
      } else {
        arr.push(parseScalar(rest));
        i++;
      }
    }
    return [arr, i];
  }
  const obj: Record<string, unknown> = {};
  while (i < lines.length && indentOf(lines[i]) === indent && !lines[i].slice(indent).startsWith("-")) {
    const content = lines[i].slice(indent);
    const kv = splitKeyValue(content);
    if (!kv) {
      i++;
      continue;
    }
    const [key, rest] = kv;
    const blockScalar = parseBlockScalarHeader(rest);
    if (blockScalar) {
      const [text, ni] = consumeBlockScalar(lines, i + 1, indent, blockScalar);
      obj[key] = text;
      i = ni;
    } else if (rest !== "") {
      obj[key] = parseScalar(rest);
      i++;
    } else if (i + 1 < lines.length && indentOf(lines[i + 1]) > indent) {
      const [v, ni] = parseBlock(lines, i + 1, indentOf(lines[i + 1]));
      obj[key] = v;
      i = ni;
    } else if (i + 1 < lines.length && indentOf(lines[i + 1]) === indent && lines[i + 1].slice(indent).startsWith("-")) {
      const [v, ni] = parseBlock(lines, i + 1, indent);
      obj[key] = v;
      i = ni;
    } else {
      obj[key] = null;
      i++;
    }
  }
  return [obj, i];
}

/**
 * Go's yaml.v3 writes multiline strings as block scalars (`key: |` /
 * `key: |-`) with the body indented under the key. Handle literal `|` and
 * folded `>` with clip/strip/keep chomping so those files parse instead
 * of truncating at the marker. (Blank lines inside a block are already
 * dropped by parseYaml's line filter, so keep-chomping collapses to a
 * single trailing newline — acceptable for the JSON bodies stored here.)
 */
interface BlockScalarHeader {
  folded: boolean;
  chomping: "clip" | "strip" | "keep";
}

function parseBlockScalarHeader(rest: string): BlockScalarHeader | null {
  const m = rest.trim().match(/^([|>])([+-]?)(?:[1-9])?\s*(?:#.*)?$/);
  if (!m) return null;
  return {
    folded: m[1] === ">",
    chomping: m[2] === "-" ? "strip" : m[2] === "+" ? "keep" : "clip",
  };
}

function consumeBlockScalar(
  lines: string[],
  start: number,
  parentIndent: number,
  header: BlockScalarHeader,
): [string, number] {
  const body: string[] = [];
  let i = start;
  let bodyIndent = -1;
  while (i < lines.length && indentOf(lines[i]) > parentIndent) {
    if (bodyIndent < 0) bodyIndent = indentOf(lines[i]);
    body.push(lines[i].slice(bodyIndent));
    i++;
  }
  let text = header.folded ? body.join(" ") : body.join("\n");
  if (header.chomping !== "strip" && body.length > 0) text += "\n";
  return [text, i];
}

function isKeyValue(s: string): boolean {
  return splitKeyValue(s) !== null;
}

function splitKeyValue(s: string): [string, string] | null {
  const m = s.match(/^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/);
  if (!m) return null;
  return [m[1], m[2] ?? ""];
}

function parseScalar(s: string): unknown {
  const t = s.trim();
  if (t === "null" || t === "~") return null;
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "[]") return [];
  if (t === "{}") return {};
  if (/^-?\d+$/.test(t)) return Number(t);
  if (/^-?\d*\.\d+$/.test(t)) return Number(t);
  if ((t.startsWith('"') && t.endsWith('"')) || t.startsWith("{") || t.startsWith("[")) {
    try {
      return JSON.parse(t);
    } catch {
      /* keep as string */
    }
  }
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}
