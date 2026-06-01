import { describe, it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { search } from '@codemirror/search';
import {
  applyJsonEditorSearch,
  buildSearchQuery,
  countSearchMatches,
  currentSearchMatchIndex,
  refreshSearchMatchStats,
} from './jsonEditorSearch';

function createTestView(doc: string): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [search({ createPanel: () => ({ dom: document.createElement('div'), top: false }) })],
    }),
    parent,
  });
  return view;
}

describe('jsonEditorSearch', () => {
  it('counts matches case-insensitively', () => {
    const query = buildSearchQuery('dev');
    const state = EditorState.create({ doc: '{\n  "env": "dev"\n}' });
    expect(countSearchMatches(state, query)).toBe(1);
  });

  it('highlights matches when toolbar search is applied', () => {
    const view = createTestView('{\n  "env": "dev"\n}');
    applyJsonEditorSearch(view, 'dev', true);
    const stats = refreshSearchMatchStats(view);
    expect(stats.matchCount).toBe(1);
    expect(stats.currentMatchIndex).toBe(0);
    expect(currentSearchMatchIndex(view.state, buildSearchQuery('dev'))).toBe(0);
    view.destroy();
    view.dom.remove();
  });
});
