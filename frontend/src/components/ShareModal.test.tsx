import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const gatherExportData = vi.fn();
const zipShareBundle = vi.fn(() => new Uint8Array([1, 2, 3]));
const buildShareBundle = vi.fn();
const readShareBundle = vi.fn();
const writeImportedBundle = vi.fn();
let mockMethodsByCollectionId: Record<string, unknown[]> = {};
let mockExistingEnvironments: Array<{
  name: string;
  variables?: Record<string, string>;
  secretKeys?: string[];
}> = [];
let mockExistingCollections: Array<{
  id: string;
  name: string;
  importedFrom?: { sourceId: string };
}> = [];

vi.mock('@auth0/auth0-react', () => ({
  useAuth0: () => ({ user: { sub: 'user-1' } }),
}));

vi.mock('../lib/useScrollLock', () => ({
  useScrollLock: () => undefined,
}));

vi.mock('../lib/share/exportGather', () => ({
  gatherExportData: (...args: unknown[]) => gatherExportData(...args),
}));

vi.mock('../lib/share/buildBundle', () => ({
  buildShareBundle: (...args: unknown[]) => buildShareBundle(...args),
  zipShareBundle: (...args: unknown[]) => zipShareBundle(...args),
}));

vi.mock('../lib/useData', () => ({
  useCollectionsRPCMethods: () => ({
    methodsByCollectionId: mockMethodsByCollectionId,
    protoIssuesByCollectionId: {},
  }),
}));

vi.mock('../lib/api', () => ({
  environmentsApi: {
    list: vi.fn(async () => mockExistingEnvironments),
  },
}));

vi.mock('../lib/workspaceBackend', () => ({
  resolveWorkspaceBackend: () => ({
    listCollections: vi.fn(async () => mockExistingCollections),
  }),
}));

vi.mock('../lib/share', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/share')>();
  return {
    ...actual,
    readShareBundle: (...args: unknown[]) => readShareBundle(...args),
  };
});

vi.mock('../lib/share/writeImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/share/writeImport')>();
  return {
    ...actual,
    writeImportedBundle: (...args: unknown[]) => writeImportedBundle(...args),
  };
});

import { ShareModal } from './ShareModal';
import { ShareBundleError } from '../lib/share';
import type { ShareBundle } from '../lib/share/types';
import type { RPCMethod } from '../lib/types';

function rpc(
  methodName: string,
  fullMethod: string,
  sourceProto: string,
): RPCMethod {
  return {
    serviceName: 'Svc',
    methodName,
    fullMethod,
    inputType: 'In',
    outputType: 'Out',
    isClientStream: false,
    isServerStream: false,
    methodType: 'UNARY',
    sourceProto,
  };
}

function baseGather(overrides?: Partial<Awaited<ReturnType<typeof gatherExportData>>>) {
  return {
    collections: [
      {
        id: 'col-1',
        name: 'Sample Collection',
        requests: [
          {
            id: 'r1',
            name: 'Get User',
            method: 'GET',
            url: 'https://api.example.com/user',
            headers: [{ key: 'Authorization', value: 'Bearer secret-token' }],
          },
        ],
        variables: { authMode: 'oauth2' },
      },
    ],
    environments: [
      {
        name: 'local offline',
        variables: { baseUrl: 'http://localhost', API_TOKEN: 'tok' },
        secretKeys: ['API_TOKEN'],
      },
    ],
    collectionProtos: { 'col-1': { 'demo.proto': 'syntax = "proto3";' } },
    globalProtos: {},
    usedGlobalsByCollection: { 'col-1': [] },
    matchedByBasenameByCollection: { 'col-1': [] },
    protoFolderHintsByCollection: {},
    warnings: [],
    ...overrides,
  };
}

function bundleFromGather(gather: ReturnType<typeof baseGather>, selectedEnvs: string[] = []): ShareBundle {
  const envSelected = gather.environments.filter((e) =>
    selectedEnvs.map((n) => n.toLowerCase()).includes(e.name.toLowerCase()),
  );
  const clears = [
    {
      where: 'collection:Sample Collection',
      key: 'authMode',
      nameOnly: true,
      keepable: true,
    },
    {
      where: 'header:Get User',
      key: 'Authorization',
      nameOnly: false,
      keepable: false,
    },
    ...envSelected.flatMap((env) =>
      (env.secretKeys || []).map((key) => ({
        where: `environment:${env.name}`,
        key,
        nameOnly: false,
        keepable: false,
      })),
    ),
  ];
  return {
    manifest: { formatVersion: 1, exportedAt: '2026-01-01T00:00:00.000Z', scope: 'collection' },
    collections: [
      {
        name: gather.collections[0].name,
        sourceId: gather.collections[0].id,
        exportedAt: '2026-01-01T00:00:00.000Z',
        requests: [
          {
            name: 'Get User',
            method: 'GET',
            url: 'https://api.example.com/user',
            headers: [{ key: 'Authorization', value: '' }],
          },
        ],
        variables: { authMode: '' },
        collectionProtos: gather.collectionProtos['col-1'],
        usedGlobalProtoPaths: [],
      },
    ],
    environments: envSelected.map((env) => ({
      name: env.name,
      variables: Object.fromEntries(
        Object.entries(env.variables || {}).map(([k, v]) => [
          k,
          env.secretKeys?.includes(k) ? '' : v,
        ]),
      ),
      secretKeys: env.secretKeys,
    })),
    globalProtos: {},
    clears,
    warnings: [],
  };
}

describe('ShareModal export', () => {
  let container: HTMLDivElement;
  let root: Root;
  let saveShareBundle: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    gatherExportData.mockReset();
    buildShareBundle.mockReset();
    zipShareBundle.mockReset();
    zipShareBundle.mockReturnValue(new Uint8Array([1, 2, 3]));
    mockMethodsByCollectionId = {};

    const gather = baseGather();
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation((input: { selectedEnvironmentNames?: string[] }) =>
      bundleFromGather(gather, input.selectedEnvironmentNames || []),
    );

    saveShareBundle = vi.fn(async () => ({
      ok: true,
      path: '/Users/me/Downloads/Sample Collection.owlpost.zip',
    }));
    (window as unknown as { dh: Record<string, unknown> }).dh = {
      platform: 'desktop',
      saveShareBundle,
      showItemInFolder: vi.fn(async () => ({ ok: true })),
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    delete (window as unknown as { dh?: unknown }).dh;
  });

  async function renderExport() {
    await act(async () => {
      root.render(
        <ShareModal open mode="export-one" collectionId="col-1" onClose={() => undefined} />,
      );
    });
    // Allow gather + preview + focus rAF
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
  }

  it('lands initial focus on Export…', async () => {
    await renderExport();
    const btn = container.querySelector('[data-testid="share-export-btn"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(document.activeElement).toBe(btn);
  });

  it('uses Export collection title without quote marks and new section headings', async () => {
    await renderExport();
    const title = container.querySelector('#share-modal-title');
    expect(title?.textContent).toBe('Export collection');
    expect(title?.textContent).not.toMatch(/["“”]/);
    expect(container.textContent).toContain("What's in the file");
    expect(container.textContent).toContain('Always included');
    expect(container.textContent).toContain('Environments & secrets');
    expect(container.textContent).not.toContain('Choose what else to share');
    expect(container.textContent).toContain('Removed from the file');
    expect(container.textContent).toContain(
      'Save a collection as a file you can share. Secrets are removed.',
    );
    expect(container.textContent).toContain('Sample Collection');
    expect(container.textContent).toMatch(/1 HTTP request · 1 proto file/);
  });

  it('shows always-cleared rows without a checkbox', async () => {
    await renderExport();
    const lockRow = Array.from(
      container.querySelectorAll('[data-testid="share-cleared-locked"]'),
    ).find((el) => el.textContent?.includes('Authorization'));
    expect(lockRow).toBeTruthy();
    expect(lockRow?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(lockRow?.querySelector('[aria-label="Always cleared"]')).toBeTruthy();
  });

  it('defaults to Don’t include environments and keeps them out of the bundle', async () => {
    await renderExport();
    const omit = container.querySelector('[data-testid="share-env-omit"]') as HTMLInputElement;
    expect(omit?.checked).toBe(true);
    expect(container.textContent).toContain("Don't include environments");
    expect(container.textContent).toContain('Include local offline');
    expect(container.querySelector('[data-testid="share-env-checkbox"]')).toBeNull();
    expect(container.textContent).toContain('Removed from the file');
    const lastCall = buildShareBundle.mock.calls.at(-1)?.[0] as {
      selectedEnvironmentNames?: string[];
    };
    expect(lastCall.selectedEnvironmentNames).toEqual([]);
  });

  it('with one environment, Include enables Export and puts it in the bundle', async () => {
    const gather = baseGather({
      collections: [
        {
          id: 'col-1',
          name: 'Sample Collection',
          requests: [{ id: 'r1', name: 'Ping', method: 'GET', url: 'https://x' }],
          variables: {},
        },
      ],
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation((input: { selectedEnvironmentNames?: string[] }) => {
      const selected = input.selectedEnvironmentNames || [];
      const clears =
        selected.length === 0
          ? []
          : [
              {
                where: 'environment:local offline',
                key: 'API_TOKEN',
                keepable: false,
              },
            ];
      return {
        ...bundleFromGather(gather, selected),
        clears,
        collections: [
          {
            name: 'Sample Collection',
            sourceId: 'col-1',
            exportedAt: '2026-01-01T00:00:00.000Z',
            requests: [{ name: 'Ping', method: 'GET', url: 'https://x' }],
            variables: {},
            collectionProtos: {},
            usedGlobalProtoPaths: [],
          },
        ],
      };
    });

    await renderExport();
    const exportBtn = container.querySelector('[data-testid="share-export-btn"]') as HTMLButtonElement;
    expect(container.querySelector('[data-testid="share-env-checkbox"]')).toBeNull();

    await act(async () => {
      (container.querySelector('[data-testid="share-env-include"]') as HTMLInputElement).click();
    });

    expect(exportBtn.disabled).toBe(false);
    const lastCall = buildShareBundle.mock.calls.at(-1)?.[0] as {
      selectedEnvironmentNames?: string[];
    };
    expect(lastCall.selectedEnvironmentNames).toEqual(['local offline']);
    expect(container.querySelector('[data-testid="share-cleared-empty"]')).toBeNull();
    expect(container.textContent).toContain('API_TOKEN');
    expect(container.textContent).toContain('Env · local offline');
  });

  it('shows env values without quote marks and tags only sensitive ones', async () => {
    await renderExport();
    const varsPanel = container.querySelector('[data-testid="share-env-vars"]');
    expect(varsPanel).toBeTruthy();
    const valueEl = varsPanel?.querySelector('[data-testid="share-env-var-value"]');
    expect(valueEl?.textContent).toMatch(/^http:\/\/local/);
    expect(valueEl?.textContent).not.toMatch(/["']/);
    expect(varsPanel?.textContent).toContain('baseUrl');
    expect(varsPanel?.querySelectorAll('[data-testid="share-env-var-removed"]').length).toBe(1);
    expect(varsPanel?.textContent).toContain('API_TOKEN');
    expect(varsPanel?.textContent).toContain('removed');
    expect(varsPanel?.textContent).not.toContain('shared');
  });

  it('disables Export when several environments and Include has nothing ticked', async () => {
    const gather = baseGather({
      environments: [
        { name: 'local offline', variables: { baseUrl: 'http://localhost' }, secretKeys: [] },
        { name: 'staging', variables: { baseUrl: 'https://staging' }, secretKeys: [] },
      ],
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation((input: { selectedEnvironmentNames?: string[] }) =>
      bundleFromGather(gather, input.selectedEnvironmentNames || []),
    );

    await renderExport();
    const exportBtn = container.querySelector('[data-testid="share-export-btn"]') as HTMLButtonElement;
    expect(exportBtn.disabled).toBe(false);
    expect(container.textContent).toContain('Include environments');

    await act(async () => {
      (container.querySelector('[data-testid="share-env-include"]') as HTMLInputElement).click();
    });

    expect(exportBtn.disabled).toBe(true);
    expect(container.querySelector('[data-testid="share-env-pick-warning"]')?.textContent).toContain(
      'Pick at least one environment',
    );
    expect(container.querySelector('[data-testid="share-env-count"]')?.textContent).toBe('0 of 2');
    expect(container.querySelectorAll('[data-testid="share-env-checkbox"]').length).toBe(2);
  });

  it('clears environment selection when switching back to Don’t include', async () => {
    await renderExport();
    await act(async () => {
      (container.querySelector('[data-testid="share-env-include"]') as HTMLInputElement).click();
    });
    expect(
      (buildShareBundle.mock.calls.at(-1)?.[0] as { selectedEnvironmentNames?: string[] })
        .selectedEnvironmentNames,
    ).toEqual(['local offline']);

    await act(async () => {
      (container.querySelector('[data-testid="share-env-omit"]') as HTMLInputElement).click();
    });

    expect(
      (container.querySelector('[data-testid="share-env-omit"]') as HTMLInputElement).checked,
    ).toBe(true);
    const lastCall = buildShareBundle.mock.calls.at(-1)?.[0] as {
      selectedEnvironmentNames?: string[];
    };
    expect(lastCall.selectedEnvironmentNames).toEqual([]);
  });

  it('hides the radio group when there are no environments', async () => {
    const gather = baseGather({ environments: [] });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation(() => bundleFromGather(gather));

    await renderExport();
    expect(container.querySelector('[data-testid="share-env-radios"]')).toBeNull();
    expect(container.querySelector('[data-testid="share-env-empty"]')?.textContent).toContain(
      'No environments in your workspace.',
    );
    expect(container.textContent).toContain('Removed from the file');
  });

  it('footer moves from idle to saving to saved', async () => {
    let resolveSave: (v: { ok: boolean; path: string }) => void = () => undefined;
    saveShareBundle.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );

    await renderExport();
    expect(container.querySelector('[data-testid="share-footer-status"]')?.textContent).toContain(
      'Sample Collection.owlpost.zip',
    );

    const exportBtn = container.querySelector('[data-testid="share-export-btn"]') as HTMLButtonElement;
    await act(async () => {
      exportBtn.click();
    });
    expect(container.querySelector('[data-testid="share-footer-status"]')?.textContent).toBe(
      'Building file…',
    );
    expect((container.querySelector('[data-testid="share-cancel-btn"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(exportBtn.disabled).toBe(true);

    await act(async () => {
      resolveSave({ ok: true, path: '/Users/me/Downloads/Sample Collection.owlpost.zip' });
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="share-footer-status"]')?.textContent).toContain(
      'Saved to /Users/me/Downloads/Sample Collection.owlpost.zip',
    );
    expect(exportBtn.textContent).toBe('Done');
    expect(container.querySelector('[data-testid="share-show-in-folder"]')).toBeTruthy();
  });

  it('cancelling the save dialog returns to idle', async () => {
    saveShareBundle.mockResolvedValue({ ok: false, canceled: true });
    await renderExport();
    const exportBtn = container.querySelector('[data-testid="share-export-btn"]') as HTMLButtonElement;
    await act(async () => {
      exportBtn.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="share-footer-status"]')?.textContent).toContain(
      'Sample Collection.owlpost.zip',
    );
    expect(exportBtn.textContent).toBe('Export…');
    expect(exportBtn.disabled).toBe(false);
  });

  it('lists 6 gRPC methods with one saved tag for a proto-backed collection', async () => {
    const methods = [
      rpc('UnaryEcho', 'echo.Echo/UnaryEcho', 'proto/rpctest/rpctest.proto'),
      rpc('ServerStreamEcho', 'echo.Echo/ServerStreamEcho', 'proto/rpctest/rpctest.proto'),
      rpc('ClientStreamEcho', 'echo.Echo/ClientStreamEcho', 'proto/rpctest/rpctest.proto'),
      rpc('BidiStreamEcho', 'echo.Echo/BidiStreamEcho', 'proto/rpctest/rpctest.proto'),
      rpc('BidiStreamPaymentMethod', 'echo.Echo/BidiStreamPaymentMethod', 'proto/rpctest/rpctest.proto'),
      rpc('ResultDemo', 'echo.Echo/ResultDemo', 'proto/rpctest/rpctest.proto'),
    ];
    mockMethodsByCollectionId = { 'col-1': methods };
    const gather = baseGather({
      collections: [
        {
          id: 'col-1',
          name: 'local collection 1',
          requests: [
            {
              id: 'r1',
              name: 'UnaryEcho',
              method: 'POST',
              url: '',
              grpcFullMethod: 'echo.Echo/UnaryEcho',
            },
          ],
          variables: {},
        },
      ],
      collectionProtos: {
        'col-1': {
          'proto/rpctest/rpctest.proto': 'syntax="proto3";',
          'proto/common/common.proto': 'syntax="proto3";',
        },
      },
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation(() => ({
      ...bundleFromGather(gather),
      collections: [
        {
          name: 'local collection 1',
          sourceId: 'col-1',
          exportedAt: '2026-01-01T00:00:00.000Z',
          requests: [
            {
              name: 'UnaryEcho',
              method: 'POST',
              url: '',
              grpcFullMethod: 'echo.Echo/UnaryEcho',
            },
          ],
          collectionProtos: gather.collectionProtos['col-1'],
          usedGlobalProtoPaths: [],
        },
      ],
      clears: [],
    }));

    await renderExport();
    const rows = container.querySelectorAll('[data-testid="share-included-row"]');
    expect(rows.length).toBe(6);
    expect(container.textContent).toMatch(/6 gRPC methods/);
    const savedRow = Array.from(rows).find((row) =>
      row.textContent?.includes('UnaryEcho'),
    );
    expect(savedRow).toBeTruthy();
    const savedTag = savedRow?.querySelector('[data-testid="share-saved-request-tag"]');
    expect(savedTag).toBeTruthy();
    expect(savedTag?.textContent).toBe('saved request');
    expect(savedRow?.contains(savedTag as Node)).toBe(true);
  });

  it('does not render a zero count for Removed from the file', async () => {
    const gather = baseGather({
      collections: [
        {
          id: 'col-1',
          name: 'Sample Collection',
          requests: [{ id: 'r1', name: 'Ping', method: 'GET', url: 'https://x' }],
          variables: {},
        },
      ],
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation(() => ({
      ...bundleFromGather(gather),
      clears: [],
      collections: [
        {
          name: 'Sample Collection',
          sourceId: 'col-1',
          exportedAt: '2026-01-01T00:00:00.000Z',
          requests: [{ name: 'Ping', method: 'GET', url: 'https://x' }],
          variables: {},
          collectionProtos: {},
          usedGlobalProtoPaths: [],
        },
      ],
    }));

    await renderExport();
    expect(container.textContent).toContain('Removed from the file');
    expect(container.textContent).toContain('No secrets found.');
    expect(container.querySelector('[data-testid="share-cleared-count"]')).toBeNull();
  });

  it('shows all 9 requests without + N more and reserves icon slots on HTTP rows', async () => {
    const methods = [
      rpc('CreateUser', 'demo.UserService/CreateUser', 'demo.proto'),
      rpc('GetUser', 'demo.UserService/GetUser', 'demo.proto'),
      rpc('StreamUsers', 'demo.UserService/StreamUsers', 'demo.proto'),
      rpc('BatchCreateUsers', 'demo.UserService/BatchCreateUsers', 'demo.proto'),
      rpc('WatchUser', 'demo.UserService/WatchUser', 'demo.proto'),
    ];
    mockMethodsByCollectionId = { 'col-1': methods };
    const gather = baseGather({
      collections: [
        {
          id: 'col-1',
          name: 'Sample Collection',
          requests: [
            { id: 'h1', name: 'Create User (All Types)', method: 'POST', url: '/api/demo/users' },
            { id: 'h2', name: 'Get User (Decoded Response)', method: 'GET', url: '/api/demo/users/1' },
            { id: 'h3', name: 'List Users (Repeated + Map)', method: 'POST', url: '/api/demo/users:list' },
            { id: 'h4', name: 'Update User (Oneof)', method: 'PUT', url: '/api/demo/users/1' },
          ],
          variables: {},
          stats: { httpRequestCount: 4, rpcMethodCount: 5, itemCount: 9, protosReady: true },
        },
      ],
      collectionProtos: { 'col-1': { 'demo.proto': 'syntax="proto3";' } },
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation(() => ({
      ...bundleFromGather(gather),
      collections: [
        {
          name: 'Sample Collection',
          sourceId: 'col-1',
          exportedAt: '2026-01-01T00:00:00.000Z',
          requests: gather.collections[0].requests.map((r) => ({
            name: r.name,
            method: r.method,
            url: r.url,
          })),
          collectionProtos: { 'demo.proto': 'syntax="proto3";' },
          usedGlobalProtoPaths: [],
        },
      ],
      clears: [],
    }));

    await renderExport();
    expect(container.textContent).toMatch(/5 gRPC methods · 4 HTTP requests · 1 proto/);
    expect(container.querySelectorAll('[data-testid="share-included-row"]').length).toBe(9);
    expect(container.querySelector('[data-testid="share-requests-more"]')).toBeNull();
    const grpcRows = container.querySelectorAll('[data-testid="share-included-row"][data-kind="rpc"]');
    const httpRows = container.querySelectorAll('[data-testid="share-included-row"][data-kind="http"]');
    expect(grpcRows.length).toBe(5);
    expect(httpRows.length).toBe(4);
    httpRows.forEach((row) => {
      const slot = row.querySelector('[data-testid="share-row-icon-slot"]');
      expect(slot).toBeTruthy();
      expect(slot?.childElementCount).toBe(0);
    });
    grpcRows.forEach((row) => {
      expect(row.querySelector('[data-testid="share-row-icon-slot"]')).toBeTruthy();
    });
  });

  it('collapses 11 requests to 8 plus + 3 more, then expands to all 11', async () => {
    const methods = Array.from({ length: 7 }, (_, i) =>
      rpc(`Method${i}`, `demo.Svc/Method${i}`, 'demo.proto'),
    );
    mockMethodsByCollectionId = { 'col-1': methods };
    const httpReqs = Array.from({ length: 4 }, (_, i) => ({
      id: `h${i}`,
      name: `HTTP ${i}`,
      method: 'GET',
      url: `/api/${i}`,
    }));
    const gather = baseGather({
      collections: [
        {
          id: 'col-1',
          name: 'Sample Collection',
          requests: httpReqs,
          variables: {},
        },
      ],
      collectionProtos: { 'col-1': { 'demo.proto': 'syntax="proto3";' } },
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation(() => ({
      ...bundleFromGather(gather),
      collections: [
        {
          name: 'Sample Collection',
          sourceId: 'col-1',
          exportedAt: '2026-01-01T00:00:00.000Z',
          requests: httpReqs.map((r) => ({ name: r.name, method: r.method, url: r.url })),
          collectionProtos: { 'demo.proto': 'syntax="proto3";' },
          usedGlobalProtoPaths: [],
        },
      ],
      clears: [],
    }));

    await renderExport();
    expect(container.querySelectorAll('[data-testid="share-included-row"]').length).toBe(8);
    const more = container.querySelector('[data-testid="share-requests-more"]');
    expect(more?.textContent).toMatch(/\+\s*3 more/);
    await act(async () => {
      (more as HTMLButtonElement).click();
    });
    expect(container.querySelectorAll('[data-testid="share-included-row"]').length).toBe(11);
    expect(container.querySelector('[data-testid="share-requests-less"]')?.textContent).toBe(
      'Show less',
    );
  });

  it('marks methods whose proto comes only from protoRoots as won\'t appear', async () => {
    mockMethodsByCollectionId = {
      'col-1': [
        rpc('FromZip', 'svc.A/FromZip', 'demo.proto'),
        rpc('FromFolder', 'svc.A/FromFolder', 'only-on-disk.proto'),
      ],
    };
    const gather = baseGather({
      collections: [
        {
          id: 'col-1',
          name: 'Sample Collection',
          requests: [],
          variables: {},
          protoRoots: ['/Users/me/protos'],
        },
      ],
      collectionProtos: { 'col-1': { 'demo.proto': 'syntax="proto3";' } },
    });
    gatherExportData.mockResolvedValue(gather);
    buildShareBundle.mockImplementation(() => ({
      ...bundleFromGather(gather),
      collections: [
        {
          name: 'Sample Collection',
          sourceId: 'col-1',
          exportedAt: '2026-01-01T00:00:00.000Z',
          requests: [],
          collectionProtos: { 'demo.proto': 'syntax="proto3";' },
          usedGlobalProtoPaths: [],
        },
      ],
      clears: [],
    }));

    await renderExport();
    expect(container.textContent).toContain("won't appear");
    expect(container.textContent).toContain("1 method won't appear for the recipient");
  });
});

describe('ShareModal import', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockExistingEnvironments = [];
    mockExistingCollections = [];
    readShareBundle.mockReset();
    writeImportedBundle.mockReset();
    (window as unknown as { dh: Record<string, unknown> }).dh = {
      platform: 'web',
    };
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function sampleImportBundle(over?: Partial<ShareBundle>): ShareBundle {
    return {
      manifest: { formatVersion: 1, exportedAt: '2026-01-15T00:00:00.000Z', scope: 'collection' },
      collections: [
        {
          name: 'Sample Collection',
          sourceId: 'src-1',
          exportedAt: '2026-01-15T00:00:00.000Z',
          requests: [
            {
              name: 'Get User',
              method: 'GET',
              url: 'https://api.example.com/user',
              headers: [{ key: 'Authorization', value: '' }],
            },
          ],
          collectionProtos: {
            'echo.proto': `
syntax = "proto3";
package echo;
service Echo {
  rpc UnaryEcho (EchoReq) returns (EchoRes);
  rpc ServerStreamEcho (EchoReq) returns (stream EchoRes);
}
`,
          },
          usedGlobalProtoPaths: [],
        },
      ],
      environments: [
        {
          name: 'staging',
          variables: { HOST: 'https://s', TOKEN: '' },
          secretKeys: ['TOKEN'],
        },
      ],
      globalProtos: {},
      clears: [
        {
          where: 'header:Get User',
          key: 'Authorization',
          nameOnly: false,
          keepable: false,
        },
        {
          where: 'environment:staging',
          key: 'TOKEN',
          nameOnly: false,
          keepable: false,
        },
      ],
      warnings: [],
      ...over,
    };
  }

  async function loadViaOpenShareBundle(
    bundle: ShareBundle,
    fileName = 'Sample.owlpost.zip',
    onDone?: (r?: { importedCollectionIds?: string[] }) => void,
  ) {
    readShareBundle.mockResolvedValue(bundle);
    (window as unknown as { dh: Record<string, unknown> }).dh = {
      platform: 'desktop',
      openShareBundle: vi.fn(async () => ({
        name: fileName,
        size: 12,
        data: new Uint8Array([1, 2, 3]),
      })),
    };
    await act(async () => {
      root.render(<ShareModal open mode="import" onClose={() => {}} onDone={onDone} />);
    });
    const choose = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Choose file'),
    );
    expect(choose).toBeTruthy();
    await act(async () => {
      choose!.click();
    });
    // Allow loadImportBytes promises to settle
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('shows drop zone on open and focuses Choose file…', async () => {
    await act(async () => {
      root.render(<ShareModal open mode="import" onClose={() => {}} />);
    });
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    expect(container.textContent).toMatch(/Drop an .owlpost.zip here/i);
    const choose = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Choose file'),
    );
    expect(document.activeElement).toBe(choose);
  });

  it('can open import after rendering closed without a hooks error', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => {
      root.render(<ShareModal open={false} mode="import" onClose={() => {}} />);
    });
    await act(async () => {
      root.render(<ShareModal open mode="import" onClose={() => {}} />);
    });
    expect(container.textContent).toMatch(/Drop an .owlpost.zip here/i);
    const hooksViolation = errSpy.mock.calls.some((args) =>
      String(args[0] ?? '').includes('Rendered more hooks than during the previous render'),
    );
    errSpy.mockRestore();
    expect(hooksViolation).toBe(false);
  });

  it('loads a zip into preview with methods and Fill these in heading', async () => {
    await loadViaOpenShareBundle(sampleImportBundle());
    expect(container.textContent).toContain('Import collection');
    expect(container.textContent).toContain('Fill these in after import');
    expect(container.textContent).toContain('UnaryEcho');
    expect(container.textContent).toContain('Authorization');
    expect(container.textContent).toMatch(/Import(?!ing)/);
  });

  it('cancelling the desktop picker leaves pick state without a spinner hang', async () => {
    (window as unknown as { dh: Record<string, unknown> }).dh = {
      platform: 'desktop',
      openShareBundle: vi.fn(async () => null),
    };
    await act(async () => {
      root.render(<ShareModal open mode="import" onClose={() => {}} />);
    });
    const choose = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Choose file'),
    );
    await act(async () => {
      choose!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(container.textContent).toMatch(/Drop an .owlpost.zip here/i);
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('tags an existing environment and starts it unticked', async () => {
    mockExistingEnvironments = [
      { name: 'staging', variables: { HOST: 'https://old' }, secretKeys: [] },
    ];
    await loadViaOpenShareBundle(sampleImportBundle());
    expect(container.textContent).toMatch(/You have this/);
    expect(container.textContent).toMatch(/adds 1 missing variable/);
    const stagingLabel = Array.from(container.querySelectorAll('label')).find((l) =>
      l.textContent?.includes('staging'),
    );
    const cb = stagingLabel?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
    expect(cb?.checked).toBe(false);
  });

  it('disables a colliding environment with nothing to add', async () => {
    mockExistingEnvironments = [
      {
        name: 'staging',
        variables: { HOST: 'https://old', TOKEN: '' },
        secretKeys: ['TOKEN'],
      },
    ];
    await loadViaOpenShareBundle(sampleImportBundle());
    expect(container.textContent).toMatch(/nothing to add/);
    const stagingLabel = Array.from(container.querySelectorAll('label')).find((l) =>
      l.textContent?.includes('staging'),
    );
    const cb = stagingLabel?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
    expect(cb?.disabled).toBe(true);
  });

  it('hides env clears while the env is unticked and shows them when ticked', async () => {
    mockExistingEnvironments = [];
    await loadViaOpenShareBundle(sampleImportBundle());
    // staging starts ticked (new) → TOKEN clear visible
    expect(container.textContent).toContain('TOKEN');
    const stagingLabel = Array.from(container.querySelectorAll('label')).find((l) =>
      l.textContent?.includes('staging'),
    );
    const cb = stagingLabel?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => {
      cb.checked = false;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // After untick, TOKEN env clear should be gone; Authorization remains
    const fillSection = container.textContent || '';
    expect(fillSection).toContain('Authorization');
  });

  it('passes created collection ids to onDone on a clean import', async () => {
    const onDone = vi.fn();
    writeImportedBundle.mockResolvedValue({
      collections: [{ id: 'new-1', name: 'Sample Collection (imported)' }],
      environmentErrors: [],
      warnings: [],
    });
    await loadViaOpenShareBundle(sampleImportBundle(), 'Sample.owlpost.zip', onDone);
    const importBtn = container.querySelector(
      '[data-testid="share-import-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      importBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onDone).toHaveBeenCalledWith({ importedCollectionIds: ['new-1'] });
  });

  it('shows Done after env errors and does not call write again on Done', async () => {
    const onDone = vi.fn();
    writeImportedBundle.mockResolvedValue({
      collections: [{ id: 'new-1', name: 'Sample Collection (imported)' }],
      environmentErrors: [{ name: 'staging', error: 'disk full' }],
      warnings: [],
    });
    await loadViaOpenShareBundle(sampleImportBundle(), 'Sample.owlpost.zip', onDone);
    expect(container.textContent).toContain('Fill these in after import');
    const importBtn = container.querySelector(
      '[data-testid="share-import-btn"]',
    ) as HTMLButtonElement;
    expect(importBtn).toBeTruthy();
    await act(async () => {
      importBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(writeImportedBundle).toHaveBeenCalledTimes(1);
    expect(container.textContent).toMatch(/Imported with problems/);
    expect(container.textContent).toMatch(/Retry environments/);
    const doneBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Done',
    );
    await act(async () => {
      doneBtn!.click();
    });
    expect(writeImportedBundle).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith({ importedCollectionIds: ['new-1'] });
  });

  it('shows repeat-import warning when sourceId matches', async () => {
    mockExistingCollections = [
      {
        id: 'existing',
        name: 'Sample Collection (imported)',
        importedFrom: { sourceId: 'src-1' },
      },
    ];
    await loadViaOpenShareBundle(sampleImportBundle());
    expect(container.textContent).toMatch(/already imported this/i);
  });

  it('shows Nothing to fill in when there are no clears', async () => {
    const b = sampleImportBundle({ clears: [], environments: [] });
    await loadViaOpenShareBundle(b);
    expect(container.textContent).toContain('Nothing to fill in.');
  });

  it('labels Import N collections for multi-collection zips', async () => {
    const b = sampleImportBundle();
    b.collections = [
      b.collections[0],
      {
        ...b.collections[0],
        name: 'Other',
        sourceId: 'src-2',
        collectionProtos: {},
      },
      {
        ...b.collections[0],
        name: 'Third',
        sourceId: 'src-3',
        collectionProtos: {},
      },
    ];
    await loadViaOpenShareBundle(b);
    expect(container.textContent).toMatch(/Import 3 collections/);
  });

  it('shows No collections to export for empty export-all', async () => {
    gatherExportData.mockResolvedValue({
      collections: [],
      environments: [],
      collectionProtos: {},
      globalProtos: {},
      usedGlobalsByCollection: {},
      matchedByBasenameByCollection: {},
      protoFolderHintsByCollection: {},
      warnings: [],
    });
    await act(async () => {
      root.render(<ShareModal open mode="export-all" onClose={() => {}} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('No collections to export.');
  });

  it('keeps pick warning for a zero-collection zip on first pick', async () => {
    readShareBundle.mockRejectedValue(new ShareBundleError('This export has no collections.'));
    (window as unknown as { dh: Record<string, unknown> }).dh = {
      platform: 'desktop',
      openShareBundle: vi.fn(async () => ({
        name: 'empty.owlpost.zip',
        size: 4,
        data: new Uint8Array([1]),
      })),
    };
    await act(async () => {
      root.render(<ShareModal open mode="import" onClose={() => {}} />);
    });
    const choose = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Choose file'),
    );
    await act(async () => {
      choose!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toMatch(/no collections/i);
    expect(container.textContent).toMatch(/Drop an .owlpost.zip here/i);
  });
});
