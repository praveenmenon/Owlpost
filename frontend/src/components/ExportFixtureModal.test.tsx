import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogProvider } from './ConfirmDialogProvider';
import { ExportFixtureModal } from './ExportFixtureModal';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const convertGuestFixture = vi.fn();

vi.mock('../lib/useScrollLock', () => ({
  useScrollLock: () => undefined,
}));

vi.mock('../lib/guestSidecar', async () => {
  const actual = await vi.importActual<typeof import('../lib/guestSidecar')>('../lib/guestSidecar');
  return {
    ...actual,
    convertGuestFixture: (...args: unknown[]) => convertGuestFixture(...args),
  };
});

describe('ExportFixtureModal', () => {
  let container: HTMLDivElement;
  let root: Root;
  let pickFixtureDirectory: ReturnType<typeof vi.fn>;
  let inspectFixtureDirectory: ReturnType<typeof vi.fn>;
  let writeFixtureExport: ReturnType<typeof vi.fn>;
  let resolveFixtureProtoPaths: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    convertGuestFixture.mockReset();
    convertGuestFixture.mockResolvedValue({
      json: '{\n  "password": "hunter2",\n  "id": "user-1"\n}\n',
      manifestText: 'version: 1\n',
    });

    pickFixtureDirectory = vi.fn(async () => ({ canceled: true }));
    inspectFixtureDirectory = vi.fn();
    writeFixtureExport = vi.fn();
    resolveFixtureProtoPaths = vi.fn(async () => ({ protoPaths: ['../proto'] }));

    (window as unknown as { dh: Record<string, unknown> }).dh = {
      platform: 'desktop',
      pickFixtureDirectory,
      inspectFixtureDirectory,
      writeFixtureExport,
      resolveFixtureProtoPaths,
      openProtoFolder: vi.fn(),
      openExternal: vi.fn(),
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

  async function renderModal() {
    await act(async () => {
      root.render(
        <ConfirmDialogProvider>
          <ExportFixtureModal
            open
            onClose={() => undefined}
            collectionId="col-1"
            rpc="orders.v1.OrderService/CreateOrder"
            methodName="CreateOrder"
            requestName="Create order"
            fields={[{ path: 'password', value: 'hunter2' }, { path: 'id', value: 'user-1' }]}
            headers={[{ key: 'Authorization', value: 'Bearer canary-secret-token' }]}
            protoRoots={['/repo/proto']}
            environment={null}
          />
        </ConfirmDialogProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
  }

  it('converts the unresolved editor state and never sends the request URL', async () => {
    await renderModal();
    expect(convertGuestFixture).toHaveBeenCalledTimes(1);
    const body = convertGuestFixture.mock.calls[0][1] as Record<string, unknown>;
    expect(body.rpc).toBe('orders.v1.OrderService/CreateOrder');
    expect(body.fields).toEqual([
      { path: 'password', value: 'hunter2' },
      { path: 'id', value: 'user-1' },
    ]);
    expect(body).not.toHaveProperty('url');
    expect(JSON.stringify(body)).not.toMatch(/https?:\/\//);
  });

  it('shows a redacted preview, keepable name-only body fields, and a CLI download link', async () => {
    await renderModal();
    expect(container.textContent).toContain('Export fixture');
    expect(container.textContent).toContain('The request URL is never exported');
    expect(container.textContent).toContain('"password": "{{PASSWORD}}"');
    expect(container.textContent).not.toContain('canary-secret-token');
    expect(container.textContent).toContain('Keep');
    expect(container.textContent).toContain('download the standalone CLI');
    expect(container.querySelector('[data-testid="export-fixture-btn"]')).toBeTruthy();
  });

  it('keeps Export enabled after a manifest parse error so another folder can be chosen', async () => {
    inspectFixtureDirectory.mockResolvedValue({
      dir: '/tmp/fx',
      hasManifest: true,
      parseError: 'owlpost.yaml is not a mapping',
      manifestText: 'not-yaml',
      metadata: {},
      protoPaths: [],
      payloads: [],
      payloadExists: false,
      protoPathsProvideRpc: null,
    });
    pickFixtureDirectory.mockResolvedValue({ canceled: false, dir: '/tmp/fx' });
    await renderModal();
    const btn = container.querySelector('[data-testid="export-fixture-btn"]') as HTMLButtonElement;
    await act(async () => {
      btn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Could not read owlpost.yaml');
    const again = container.querySelector('[data-testid="export-fixture-btn"]') as HTMLButtonElement;
    expect(again).toBeTruthy();
    expect(again.disabled).toBe(false);
    expect(writeFixtureExport).not.toHaveBeenCalled();
  });

  it('does not write files when the directory picker is canceled', async () => {
    await renderModal();
    const btn = container.querySelector('[data-testid="export-fixture-btn"]') as HTMLButtonElement;
    await act(async () => {
      btn.click();
      await Promise.resolve();
    });
    expect(writeFixtureExport).not.toHaveBeenCalled();
    expect(inspectFixtureDirectory).not.toHaveBeenCalled();
  });
});
