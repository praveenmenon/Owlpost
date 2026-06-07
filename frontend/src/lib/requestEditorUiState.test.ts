import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetPerRequestUiStateCacheForTests,
  loadPerRequestUiState,
  patchPerRequestUiState,
} from './requestEditorUiState';

const STORAGE_PREFIX = 'requestEditorCollapse:';

function storageKey(collectionId: string, requestId: string): string {
  return `${STORAGE_PREFIX}${collectionId}:${requestId}`;
}

describe('requestEditorUiState', () => {
  beforeEach(() => {
    __resetPerRequestUiStateCacheForTests();
    localStorage.clear();
  });

  it('uses cached state over later localStorage changes', () => {
    const collectionId = 'col-1';
    const requestId = 'req-1';
    localStorage.setItem(storageKey(collectionId, requestId), JSON.stringify({
      requestBodyCollapsed: false,
      responseCollapsed: true,
      configSectionCollapsed: false,
      activeLeftTab: 'headers',
      activeResponseTab: 'decoded',
    }));

    const first = loadPerRequestUiState(collectionId, requestId);
    expect(first.activeLeftTab).toBe('headers');

    localStorage.setItem(storageKey(collectionId, requestId), JSON.stringify({
      requestBodyCollapsed: false,
      responseCollapsed: true,
      configSectionCollapsed: false,
      activeLeftTab: 'body',
      activeResponseTab: 'rawProto',
    }));

    const second = loadPerRequestUiState(collectionId, requestId);
    expect(second.activeLeftTab).toBe('headers');
    expect(second.activeResponseTab).toBe('decoded');
  });

  it('patches tabs without dropping existing collapse fields', () => {
    const collectionId = 'col-2';
    const requestId = 'req-2';
    localStorage.setItem(storageKey(collectionId, requestId), JSON.stringify({
      requestBodyCollapsed: true,
      responseCollapsed: true,
      configSectionCollapsed: false,
      activeLeftTab: 'body',
      activeResponseTab: 'decoded',
    }));

    patchPerRequestUiState(collectionId, requestId, { activeResponseTab: 'rawProto' });

    const next = loadPerRequestUiState(collectionId, requestId);
    expect(next.requestBodyCollapsed).toBe(true);
    expect(next.responseCollapsed).toBe(true);
    expect(next.configSectionCollapsed).toBe(false);
    expect(next.activeLeftTab).toBe('body');
    expect(next.activeResponseTab).toBe('rawProto');
  });

  it('falls back to default tabs for invalid persisted values', () => {
    const collectionId = 'col-3';
    const requestId = 'req-3';
    localStorage.setItem(storageKey(collectionId, requestId), JSON.stringify({
      requestBodyCollapsed: true,
      responseCollapsed: false,
      configSectionCollapsed: true,
      activeLeftTab: 'unknown',
      activeResponseTab: 123,
    }));

    const state = loadPerRequestUiState(collectionId, requestId);
    expect(state.requestBodyCollapsed).toBe(true);
    expect(state.responseCollapsed).toBe(false);
    expect(state.configSectionCollapsed).toBe(true);
    expect(state.activeLeftTab).toBe('headers');
    expect(state.activeResponseTab).toBe('decoded');
  });
});
