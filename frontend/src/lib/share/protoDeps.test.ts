import { describe, expect, it } from 'vitest';
import { extractProtoImports, protoDeclaredNames, resolveUsedGlobals, seedGlobalsForSymbols } from './protoDeps';

describe('extractProtoImports', () => {
  it('parses import public and ignores comments', () => {
    const content = `
syntax = "proto3";
// import "skip.proto";
import public "a.proto";
import "b.proto";
/* import "c.proto"; */
`;
    expect(extractProtoImports(content)).toEqual(['a.proto', 'b.proto']);
  });
});

describe('seedGlobalsForSymbols', () => {
  it('includes a global service proto referenced only by a saved request', () => {
    const startingImports: Record<string, string[]> = {};
    const seeded = seedGlobalsForSymbols({
      symbols: ['pkg.Echo'],
      collectionFiles: {},
      globals: {
        'echo.proto': 'syntax = "proto3";\npackage pkg;\nservice Echo { rpc Ping (M) returns (M); }\nimport "common.proto";',
        'common.proto': 'syntax = "proto3";\nmessage M {}',
      },
      startingImports,
    });
    const resolved = resolveUsedGlobals({
      startingImports,
      providedPaths: new Set(),
      globals: {
        'echo.proto': 'syntax = "proto3";\npackage pkg;\nservice Echo { rpc Ping (M) returns (M); }\nimport "common.proto";',
        'common.proto': 'syntax = "proto3";\nmessage M {}',
      },
    });
    expect(seeded).toEqual(['echo.proto']);
    expect([...new Set([...resolved.usedPaths, ...seeded])].sort()).toEqual(['common.proto', 'echo.proto']);
  });

  it('seeds a nested type and ignores commented declarations', () => {
    expect(protoDeclaredNames(`
      syntax = "proto3";
      package pkg;
      // message Skipped { message Inner {} }
      message Outer {
        message Inner { string a = 1; }
      }
    `)).toEqual(expect.arrayContaining(['pkg.Outer', 'pkg.Outer.Inner']));
    expect(protoDeclaredNames('// message Outer { message Inner {} }')).not.toContain('Outer.Inner');

    const startingImports: Record<string, string[]> = {};
    const seeded = seedGlobalsForSymbols({
      symbols: ['pkg.Outer.Inner'],
      collectionFiles: {
        'local.proto': '// message Outer { message Inner {} }\npackage pkg;\n',
      },
      globals: {
        'nested.proto': 'syntax = "proto3";\npackage pkg;\nmessage Outer { message Inner { string a = 1; } }\n',
      },
      startingImports,
    });
    expect(seeded).toEqual(['nested.proto']);
  });
});

describe('resolveUsedGlobals', () => {
  it('follows transitive imports and stops cycles', () => {
    const globals = {
      'a.proto': 'import "b.proto";',
      'b.proto': 'import "a.proto";\nimport "c.proto";',
      'c.proto': 'message C {}',
      'unused.proto': 'message U {}',
    };
    const r = resolveUsedGlobals({
      startingImports: { 'col.proto': ['a.proto'] },
      providedPaths: new Set(['col.proto']),
      globals,
    });
    expect(r.usedPaths.sort()).toEqual(['a.proto', 'b.proto', 'c.proto']);
    expect(r.usedPaths).not.toContain('unused.proto');
  });

  it('does not pull a global when protoRoots provides the path', () => {
    const globals = { 'shared/types.proto': 'message T {}' };
    const r = resolveUsedGlobals({
      startingImports: { 'svc.proto': ['shared/types.proto'] },
      providedPaths: new Set(['svc.proto', 'shared/types.proto']),
      globals,
    });
    expect(r.usedPaths).toEqual([]);
  });

  it('keeps an exact global path when another file shares the basename', () => {
    const r = resolveUsedGlobals({
      startingImports: { 'svc.proto': ['common/types.proto'] },
      providedPaths: new Set(['svc.proto', 'custom/types.proto']),
      globals: { 'common/types.proto': 'message T {}' },
    });
    expect(r.usedPaths).toEqual(['common/types.proto']);
  });

  it('basename match only when unique', () => {
    const globals = {
      'one/money.proto': 'message M {}',
      'two/money.proto': 'message M2 {}',
      'unique/only.proto': 'message O {}',
    };
    const ambiguous = resolveUsedGlobals({
      startingImports: { 'c.proto': ['money.proto'] },
      providedPaths: new Set(['c.proto']),
      globals,
    });
    expect(ambiguous.usedPaths).toEqual([]);
    expect(ambiguous.missing).toContain('money.proto');

    const unique = resolveUsedGlobals({
      startingImports: { 'c.proto': ['only.proto'] },
      providedPaths: new Set(['c.proto']),
      globals,
    });
    expect(unique.usedPaths).toEqual(['unique/only.proto']);
    expect(unique.matchedByBasename).toContain('unique/only.proto');
  });
});
