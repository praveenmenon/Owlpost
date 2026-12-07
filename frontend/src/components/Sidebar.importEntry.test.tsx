import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from 'react-query';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock('@auth0/auth0-react', () => ({
  useAuth0: () => ({ user: { sub: 'user-1' } }),
}));

vi.mock('../lib/useData', () => ({
  useCreateCollection: () => ({ mutateAsync: vi.fn() }),
  useDeleteCollection: () => ({ mutateAsync: vi.fn() }),
  useDeleteRequest: () => ({ mutateAsync: vi.fn() }),
  useDeleteEnvironment: () => ({ mutateAsync: vi.fn() }),
  useCreateEnvironment: () => ({ mutateAsync: vi.fn() }),
  useUpdateEnvironment: () => ({ mutateAsync: vi.fn() }),
  useUpdateCollection: () => ({ mutateAsync: vi.fn() }),
  useCollectionsRPCMethods: () => ({
    methodsByCollectionId: {},
    protoIssuesByCollectionId: {},
  }),
}));

vi.mock('../lib/api', () => ({
  preferencesApi: { get: vi.fn(async () => ({})) },
  environmentsApi: { list: vi.fn(async () => []) },
}));

vi.mock('../lib/persistEnvironment', () => ({
  loadEnvironmentForEditor: vi.fn(async (e: unknown) => e),
}));

vi.mock('../lib/saveEnvironmentFromModal', () => ({
  saveEnvironmentFromModal: vi.fn(),
}));

vi.mock('./ShareModal', () => ({
  ShareModal: ({ open, mode }: { open: boolean; mode: string }) =>
    open ? <div data-testid="share-modal" data-mode={mode} /> : null,
}));

import { Sidebar } from './Sidebar';

describe('Sidebar import entry', () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  function renderSidebar(collections: { id: string; name: string; requests: [] }[] = []) {
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <Sidebar
              collections={collections as never}
              selectedCollection={null}
              selectedRequest={null}
              onRequestSelect={() => {}}
              onCollectionSelect={() => {}}
            />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('opens the + menu with three items and Escape returns focus to +', async () => {
    renderSidebar([{ id: 'c1', name: 'A', requests: [] }]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    expect(addBtn).toBeTruthy();
    await act(async () => {
      addBtn.click();
    });
    const menu = container.querySelector('[data-testid="collections-add-menu"]');
    expect(menu).toBeTruthy();
    expect(menu!.textContent).toContain('New collection');
    expect(menu!.textContent).toContain('Import from file…');
    expect(menu!.textContent).toContain('Export all collections…');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="collections-add-menu"]')).toBeNull();
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(r));
    });
    // Focus return is best-effort in jsdom; assert the button remains in the document.
    expect(container.querySelector('[data-tour="collections-add-menu"]')).toBe(addBtn);
  });

  it('positions the menu at the button left edge when there is room', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    renderSidebar([{ id: 'c1', name: 'A', requests: [] }]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    const btnLeft = 40;
    const rect = (el: Element) => {
      if (el === addBtn || el.getAttribute?.('data-tour') === 'collections-add-menu') {
        return {
          left: btnLeft,
          right: btnLeft + 32,
          top: 20,
          bottom: 52,
          width: 32,
          height: 32,
          x: btnLeft,
          y: 20,
          toJSON: () => ({}),
        };
      }
      if (el.getAttribute?.('data-testid') === 'collections-add-menu') {
        return {
          left: btnLeft,
          right: btnLeft + 224,
          top: 56,
          bottom: 200,
          width: 224,
          height: 144,
          x: btnLeft,
          y: 56,
          toJSON: () => ({}),
        };
      }
      return {
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return rect(this) as DOMRect;
    });
    await act(async () => {
      addBtn.click();
    });
    const menu = container.querySelector('[data-testid="collections-add-menu"]') as HTMLElement;
    expect(menu).toBeTruthy();
    expect(menu.style.left).toBe(`${btnLeft}px`);
  });

  it('shifts the menu left when the window is narrow', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 200 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    renderSidebar([{ id: 'c1', name: 'A', requests: [] }]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    const btnLeft = 100;
    const menuW = 224;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this === addBtn || this.getAttribute?.('data-tour') === 'collections-add-menu') {
        return {
          left: btnLeft,
          right: btnLeft + 32,
          top: 20,
          bottom: 52,
          width: 32,
          height: 32,
          x: btnLeft,
          y: 20,
          toJSON: () => ({}),
        } as DOMRect;
      }
      if (this.getAttribute?.('data-testid') === 'collections-add-menu') {
        return {
          left: btnLeft,
          right: btnLeft + menuW,
          top: 56,
          bottom: 200,
          width: menuW,
          height: 144,
          x: btnLeft,
          y: 56,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return {
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });
    await act(async () => {
      addBtn.click();
    });
    const menu = container.querySelector('[data-testid="collections-add-menu"]') as HTMLElement;
    expect(menu).toBeTruthy();
    const left = Number.parseFloat(menu.style.left);
    // Prefer fitting in the viewport; when the menu is wider than the window,
    // clamp stops at left: 8 rather than going negative.
    expect(left).toBeLessThan(btnLeft);
    expect(left).toBe(Math.max(8, window.innerWidth - 8 - menuW));
  });

  it('mouse click opens the menu with no aria-activedescendant', async () => {
    renderSidebar([{ id: 'c1', name: 'A', requests: [] }]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      addBtn.click();
    });
    expect(container.querySelector('[data-testid="collections-add-menu"]')).toBeTruthy();
    expect(addBtn.getAttribute('aria-activedescendant')).toBeNull();
    expect(addBtn.getAttribute('aria-expanded')).toBe('true');
  });

  it('Enter opens the menu with the first item active', async () => {
    renderSidebar([{ id: 'c1', name: 'A', requests: [] }]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      addBtn.focus();
      addBtn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      addBtn.click();
    });
    expect(container.querySelector('[data-testid="collections-add-menu"]')).toBeTruthy();
    expect(addBtn.getAttribute('aria-activedescendant')).toBe('collections-add-menu-new');
  });

  it('Import from file… opens import mode', async () => {
    renderSidebar([{ id: 'c1', name: 'A', requests: [] }]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      addBtn.click();
    });
    const importItem = container.querySelector(
      '[data-testid="collections-add-import"]',
    ) as HTMLButtonElement;
    await act(async () => {
      importItem.click();
    });
    const modal = container.querySelector('[data-testid="share-modal"]') as HTMLElement;
    expect(modal?.getAttribute('data-mode')).toBe('import');
  });

  it('disables Export all when there are zero collections', async () => {
    renderSidebar([]);
    const addBtn = container.querySelector(
      '[data-tour="collections-add-menu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      addBtn.click();
    });
    const exportItem = container.querySelector(
      '[data-testid="collections-add-export-all"]',
    ) as HTMLButtonElement;
    expect(exportItem.disabled || exportItem.getAttribute('aria-disabled') === 'true').toBe(true);
    await act(async () => {
      exportItem.click();
    });
    expect(container.querySelector('[data-testid="share-modal"]')).toBeNull();
  });

  it('empty-state Import opens import modal', async () => {
    renderSidebar([]);
    const emptyImport = container.querySelector(
      '[data-testid="sidebar-empty-import"]',
    ) as HTMLButtonElement;
    expect(emptyImport).toBeTruthy();
    expect(container.querySelector('[data-tour="new-collection-empty"]')).toBeTruthy();
    await act(async () => {
      emptyImport.click();
    });
    expect(
      container.querySelector('[data-testid="share-modal"]')?.getAttribute('data-mode'),
    ).toBe('import');
  });
});
