import { describe, expect, it } from 'vitest';
import {
  VAR_REGEX,
  extractVariableNames,
  findMalformedPlaceholderSpans,
  findVariableSpans,
  maskVariablesForJsonValidation,
  maskVariablesForJsonValidationWithMap,
  substituteVariables,
} from './variables';

describe('variables helpers', () => {
  it('finds variable spans and names', () => {
    const text = 'https://{{host}}/v1/{{path.id}}';
    const spans = findVariableSpans(text);
    expect(spans).toHaveLength(2);
    expect(spans[0]?.name).toBe('host');
    expect(spans[1]?.name).toBe('path.id');
    expect(extractVariableNames(text)).toEqual(['host', 'path.id']);
  });

  it('does not mutate shared VAR_REGEX lastIndex across calls', () => {
    VAR_REGEX.lastIndex = 99;
    expect(findVariableSpans('{{a}}')).toEqual([{ from: 0, to: 5, name: 'a' }]);
    expect(findVariableSpans('{{b}} {{c}}')).toHaveLength(2);
    expect(VAR_REGEX.lastIndex).toBe(99);
  });

  it('findVariableSpans preserves original placeholder text spacing', () => {
    const text = 'https://{{ host }}/{{path.id}}';
    const spans = findVariableSpans(text);
    expect(spans).toHaveLength(2);
    expect(text.slice(spans[0]!.from, spans[0]!.to)).toBe('{{ host }}');
    expect(text.slice(spans[1]!.from, spans[1]!.to)).toBe('{{path.id}}');
  });

  it('masks placeholders for JSON validation', () => {
    expect(maskVariablesForJsonValidation('{{x}}')).toBe('"__var__"');
    expect(maskVariablesForJsonValidation('[1, {{id}}, 3]')).toBe('[1, "__var__", 3]');
    expect(maskVariablesForJsonValidation('{"a":"{{name}}"}')).toBe('{"a":"__var__"}');
    expect(maskVariablesForJsonValidation('{ {{id}}: "value" }')).toBe('{ "__var__": "value" }');
  });

  it('returns source mapping for masked content', () => {
    const { masked, indexMap } = maskVariablesForJsonValidationWithMap('{ {{id}}: "x" }');
    expect(masked).toContain('"__var__"');
    expect(indexMap.length).toBe(masked.length);
  });

  it('reports malformed placeholders', () => {
    const malformed = findMalformedPlaceholderSpans('x={{bad!}} y={{name} z=}}');
    expect(malformed.length).toBeGreaterThan(0);
    expect(malformed[0]?.message).toMatch(/Invalid variable name|Stray/i);
  });
});

describe('substituteVariables', () => {
  it('replaces known keys with whitespace-tolerant placeholders', () => {
    expect(substituteVariables('https://{{ host }}/{{path}}', { host: 'api.example', path: 'v1' }))
      .toBe('https://api.example/v1');
  });

  it('leaves unknown placeholders intact', () => {
    expect(substituteVariables('{{known}}-{{missing}}', { known: 'x' })).toBe('x-{{missing}}');
  });

  it('treats nullish values as empty string', () => {
    expect(substituteVariables('a{{k}}b', { k: undefined as unknown as string })).toBe('ab');
  });

  it('returns non-stringish input coerced via String for empty', () => {
    expect(substituteVariables('', {})).toBe('');
  });
});
