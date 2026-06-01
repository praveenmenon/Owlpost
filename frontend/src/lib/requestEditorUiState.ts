export type RequestEditorLeftTab = 'headers' | 'body';
export type ResponsePanelTab = 'decoded' | 'rawProto';

export interface PerRequestUiState {
  requestBodyCollapsed: boolean;
  responseCollapsed: boolean;
  configSectionCollapsed: boolean;
  activeLeftTab?: RequestEditorLeftTab;
  activeResponseTab?: ResponsePanelTab;
}

const STORAGE_PREFIX = 'requestEditorCollapse:';
const DEFAULT_STATE: Readonly<PerRequestUiState> = {
  requestBodyCollapsed: false,
  responseCollapsed: false,
  configSectionCollapsed: false,
  activeLeftTab: 'headers',
  activeResponseTab: 'decoded',
};

const uiStateCache = new Map<string, PerRequestUiState>();

function keyFor(collectionId: string, requestId: string): string {
  return `${collectionId}:${requestId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isLeftTab(value: unknown): value is RequestEditorLeftTab {
  return value === 'headers' || value === 'body';
}

function isResponseTab(value: unknown): value is ResponsePanelTab {
  return value === 'decoded' || value === 'rawProto';
}

function cloneState(state: PerRequestUiState): PerRequestUiState {
  return { ...state };
}

function normalizeState(value: unknown): PerRequestUiState | null {
  if (!isRecord(value)) return null;
  return {
    requestBodyCollapsed: typeof value.requestBodyCollapsed === 'boolean' ? value.requestBodyCollapsed : DEFAULT_STATE.requestBodyCollapsed,
    responseCollapsed: typeof value.responseCollapsed === 'boolean' ? value.responseCollapsed : DEFAULT_STATE.responseCollapsed,
    configSectionCollapsed: typeof value.configSectionCollapsed === 'boolean' ? value.configSectionCollapsed : DEFAULT_STATE.configSectionCollapsed,
    activeLeftTab: isLeftTab(value.activeLeftTab) ? value.activeLeftTab : DEFAULT_STATE.activeLeftTab,
    activeResponseTab: isResponseTab(value.activeResponseTab) ? value.activeResponseTab : DEFAULT_STATE.activeResponseTab,
  };
}

export function loadPerRequestUiState(collectionId: string | null | undefined, requestId: string | null | undefined): PerRequestUiState {
  if (!collectionId || !requestId) {
    return cloneState(DEFAULT_STATE);
  }
  const cacheKey = keyFor(collectionId, requestId);
  const cached = uiStateCache.get(cacheKey);
  if (cached) return cloneState(cached);

  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${cacheKey}`);
    if (raw) {
      const parsed = normalizeState(JSON.parse(raw));
      if (parsed) {
        uiStateCache.set(cacheKey, parsed);
        return cloneState(parsed);
      }
    }
  } catch {
    // Ignore storage read and parse failures.
  }

  const fallback = cloneState(DEFAULT_STATE);
  uiStateCache.set(cacheKey, fallback);
  return fallback;
}

export function patchPerRequestUiState(
  collectionId: string | null | undefined,
  requestId: string | null | undefined,
  patch: Partial<PerRequestUiState>,
): void {
  if (!collectionId || !requestId) return;
  const cacheKey = keyFor(collectionId, requestId);
  const current = loadPerRequestUiState(collectionId, requestId);
  const next: PerRequestUiState = {
    requestBodyCollapsed: typeof patch.requestBodyCollapsed === 'boolean' ? patch.requestBodyCollapsed : current.requestBodyCollapsed,
    responseCollapsed: typeof patch.responseCollapsed === 'boolean' ? patch.responseCollapsed : current.responseCollapsed,
    configSectionCollapsed: typeof patch.configSectionCollapsed === 'boolean' ? patch.configSectionCollapsed : current.configSectionCollapsed,
    activeLeftTab: isLeftTab(patch.activeLeftTab) ? patch.activeLeftTab : current.activeLeftTab,
    activeResponseTab: isResponseTab(patch.activeResponseTab) ? patch.activeResponseTab : current.activeResponseTab,
  };
  uiStateCache.set(cacheKey, next);
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${cacheKey}`, JSON.stringify(next));
  } catch {
    // Ignore storage write failures.
  }
}

export function __resetPerRequestUiStateCacheForTests(): void {
  uiStateCache.clear();
}
