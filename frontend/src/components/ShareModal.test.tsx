import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const gatherExportData = vi.fn();
const zipShareBundle = vi.fn(() => new Uint8Array([1, 2, 3]));
const buildShareBundle = vi.fn();
let mockMethodsByCollectionId: Record<string, unknown[]> = {};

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
    list: vi.fn(async () => []),
  },
}));

vi.mock('../lib/workspaceBackend', () => ({
  resolveWorkspaceBackend: () => ({
    listCollections: vi.fn(async () => []),
  }),
}));

import { ShareModal } from './ShareModal';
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
