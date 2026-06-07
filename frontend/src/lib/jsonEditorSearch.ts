import { EditorSelection, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  SearchQuery,
  setSearchQuery,
  openSearchPanel,
  closeSearchPanel,
  searchPanelOpen,
  findNext,
  findPrevious,
  getSearchQuery,
} from '@codemirror/search';

export function buildSearchQuery(text: string): SearchQuery {
  return new SearchQuery({
    search: text,
    caseSensitive: false,
    literal: false,
    regexp: false,
  });
}

export function countSearchMatches(state: EditorState, query: SearchQuery): number {
  if (!query.valid || !query.search.trim()) return 0;
  let count = 0;
  const cursor = query.getCursor(state, 0, state.doc.length);
  for (;;) {
    const next = cursor.next();
    if (next.done) break;
    count++;
  }
  return count;
}

export function currentSearchMatchIndex(state: EditorState, query: SearchQuery): number {
  if (!query.valid || !query.search.trim()) return -1;
  const sel = state.selection.main;
  let index = 0;
  const cursor = query.getCursor(state, 0, state.doc.length);
  for (;;) {
    const next = cursor.next();
    if (next.done) return -1;
    if (next.value.from === sel.from && next.value.to === sel.to) return index;
    index++;
  }
}

export function refreshSearchMatchStats(view: EditorView): { matchCount: number; currentMatchIndex: number } {
  const query = getSearchQuery(view.state);
  const matchCount = countSearchMatches(view.state, query);
  const currentMatchIndex = matchCount > 0 ? currentSearchMatchIndex(view.state, query) : -1;
  return { matchCount, currentMatchIndex };
}

export function applyJsonEditorSearch(view: EditorView, queryText: string, jumpToFirst = false): void {
  const query = buildSearchQuery(queryText);
  const trimmed = queryText.trim();

  if (trimmed) {
    if (!searchPanelOpen(view.state)) {
      openSearchPanel(view);
    }
    view.dispatch({ effects: setSearchQuery.of(query) });
    if (jumpToFirst) {
      jumpToFirstSearchMatch(view);
    }
  } else {
    view.dispatch({ effects: setSearchQuery.of(query) });
    closeSearchPanel(view);
  }
}

export function jumpToFirstSearchMatch(view: EditorView): void {
  const query = getSearchQuery(view.state);
  if (!query.valid || !query.search.trim()) return;
  const cursor = query.getCursor(view.state, 0, view.state.doc.length);
  const first = cursor.next();
  if (first.done) return;
  const { from, to } = first.value;
  view.dispatch({
    selection: EditorSelection.single(from, to),
    effects: EditorView.scrollIntoView(from, { y: 'center' }),
    userEvent: 'select.search',
  });
}

export { findNext, findPrevious, getSearchQuery };
