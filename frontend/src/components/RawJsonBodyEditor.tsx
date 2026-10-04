import React from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, AlertCircle, Search, ChevronUp, ChevronDown } from 'lucide-react';
import { formatJson, minifyJson, validateJsonString } from '../lib/jsonBody';
import { EditorView } from '@codemirror/view';
import { Compartment, EditorState } from '@codemirror/state';
import { createJsonCodeMirrorExtensions, jsonEditorDarkThemeExtensions } from '../lib/jsonCodeMirrorSetup';
import {
  applyJsonEditorSearch,
  findNext,
  findPrevious,
  refreshSearchMatchStats,
} from '../lib/jsonEditorSearch';
import { extractVariableNames } from '../lib/variables';
import { cn } from '../lib/cn';
import { RequestBodyToolbarButton } from './requestBody/RequestBodyToolbarButton';
import { useToolbarPortalTarget } from './requestBody/useToolbarPortalTarget';

const shortcutMod = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

interface RawJsonBodyEditorProps {
  value: string;
  onChange: (next: string) => void;
  variables?: Record<string, string>;
  toolbarPortalRef?: React.RefObject<HTMLElement | null>;
}

export const RawJsonBodyEditor: React.FC<RawJsonBodyEditorProps> = ({
  value,
  onChange,
  variables = {},
  toolbarPortalRef,
}) => {
  const [error, setError] = React.useState<string>('');
  const [searchQuery, setSearchQueryState] = React.useState('');
  const [searchExpanded, setSearchExpanded] = React.useState(false);
  const [matchCount, setMatchCount] = React.useState(0);
  const [currentMatchIndex, setCurrentMatchIndex] = React.useState(-1);
  const searchRef = React.useRef<HTMLInputElement | null>(null);
  const searchQueryRef = React.useRef(searchQuery);
  const validation = React.useMemo(
    () => validateJsonString(value, { allowVariables: true }),
    [value]
  );
  const variableNames = React.useMemo(() => Array.from(new Set(extractVariableNames(value))), [value]);
  const unknownVariables = React.useMemo(
    () => variableNames.filter((name) => !Object.prototype.hasOwnProperty.call(variables, name)),
    [variableNames, variables]
  );
  const editorRootRef = React.useRef<HTMLDivElement | null>(null);
  const viewRef = React.useRef<EditorView | null>(null);
  const latestOnChangeRef = React.useRef(onChange);
  const latestVariablesRef = React.useRef(variables);
  const latestErrorRef = React.useRef(error);
  const pendingValueRef = React.useRef(value);
  const emitRafRef = React.useRef<number | null>(null);
  const darkThemeCompartment = React.useRef(new Compartment());

  React.useEffect(() => {
    latestOnChangeRef.current = onChange;
  }, [onChange]);

  React.useEffect(() => {
    latestVariablesRef.current = variables;
  }, [variables]);

  React.useEffect(() => {
    latestErrorRef.current = error;
  }, [error]);

  React.useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  React.useEffect(() => {
    if (!editorRootRef.current || viewRef.current) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        darkThemeCompartment.current.of(jsonEditorDarkThemeExtensions()),
        ...createJsonCodeMirrorExtensions({
        validate: (text) => validateJsonString(text, { allowVariables: true }),
        getVariables: () => latestVariablesRef.current,
        onEditStart: () => {
          if (latestErrorRef.current) setError('');
        },
        onDocChange: (next) => {
          pendingValueRef.current = next;
          if (emitRafRef.current == null) {
            emitRafRef.current = requestAnimationFrame(() => {
              emitRafRef.current = null;
              latestOnChangeRef.current(pendingValueRef.current);
            });
          }
        },
        }),
        EditorView.updateListener.of((update) => {
          if (!searchQueryRef.current.trim()) return;
          if (update.docChanged || update.selectionSet) {
            const stats = refreshSearchMatchStats(update.view);
            setMatchCount(stats.matchCount);
            setCurrentMatchIndex(stats.currentMatchIndex);
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: editorRootRef.current,
    });
    viewRef.current = view;

    return () => {
      if (emitRafRef.current != null) {
        cancelAnimationFrame(emitRafRef.current);
        emitRafRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; parent value updates go through the sync effect below.
  }, []);

  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const syncDarkTheme = () => {
      view.dispatch({
        effects: darkThemeCompartment.current.reconfigure(jsonEditorDarkThemeExtensions()),
      });
    };
    syncDarkTheme();
    const observer = new MutationObserver(syncDarkTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    const skipStale = view.hasFocus && current.length > value.length && current.startsWith(value);
    if (skipStale) {
      // Ignore stale parent echoes while user is actively typing.
      return;
    }
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
    });
  }, [value]);

  const syncSearchMatchStats = React.useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    const stats = refreshSearchMatchStats(view);
    setMatchCount(stats.matchCount);
    setCurrentMatchIndex(stats.currentMatchIndex);
  }, []);

  const applyEditorSearch = React.useCallback((query: string, jumpToFirst = false) => {
    const view = viewRef.current;
    if (!view) return;
    applyJsonEditorSearch(view, query, jumpToFirst);
    syncSearchMatchStats();
  }, [syncSearchMatchStats]);

  React.useEffect(() => {
    applyEditorSearch(searchQuery, true);
  }, [searchQuery, applyEditorSearch]);

  const handleNextMatch = React.useCallback(() => {
    const view = viewRef.current;
    if (!view || matchCount === 0) return;
    findNext(view);
    syncSearchMatchStats();
  }, [matchCount, syncSearchMatchStats]);

  const handlePrevMatch = React.useCallback(() => {
    const view = viewRef.current;
    if (!view || matchCount === 0) return;
    findPrevious(view);
    syncSearchMatchStats();
  }, [matchCount, syncSearchMatchStats]);

  React.useEffect(() => {
    if (searchExpanded) {
      const t = window.setTimeout(() => searchRef.current?.focus(), 0);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [searchExpanded]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const cmd = navigator.platform.toLowerCase().includes('mac') ? e.metaKey : e.ctrlKey;
      if (!cmd || e.key.toLowerCase() !== 'f') return;
      const view = viewRef.current;
      const root = editorRootRef.current;
      if (!view?.hasFocus && !root?.contains(document.activeElement)) return;
      e.preventDefault();
      setSearchExpanded(true);
      window.setTimeout(() => searchRef.current?.focus(), 0);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleFormat = () => {
    try {
      onChange(formatJson(value));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleMinify = () => {
    try {
      onChange(minifyJson(value));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleValidate = () => {
    setError(validation.ok ? '' : validation.error);
  };

  const toolbarContent = (
    <div className="flex flex-1 min-w-0 items-center justify-end">
      <div className="flex items-center gap-1.5 pointer-events-auto flex-shrink-0">
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {searchExpanded && (
            <>
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQueryState(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setSearchQueryState('');
                    setSearchExpanded(false);
                    setMatchCount(0);
                    setCurrentMatchIndex(-1);
                    applyEditorSearch('');
                    viewRef.current?.focus();
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (e.shiftKey) handlePrevMatch();
                    else handleNextMatch();
                  }
                }}
                placeholder="Search request..."
                className="min-w-[120px] max-w-[220px] w-52 pl-2 pr-2 py-1.5 text-xs bg-card border border-border rounded-sm focus:outline-hidden focus:ring-2 focus:ring-accent/50 focus:border-accent"
                aria-label="Search request body"
              />
              {matchCount > 0 && (
                <>
                  <span className="text-xs text-muted flex-shrink-0">
                    {currentMatchIndex + 1}/{matchCount}
                  </span>
                  <button
                    type="button"
                    onClick={handlePrevMatch}
                    className="p-1 text-muted hover:text-fg hover:bg-json-row-hover rounded-sm flex-shrink-0"
                    aria-label="Previous match"
                    title="Previous match (Shift+Enter)"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMatch}
                    className="p-1 text-muted hover:text-fg hover:bg-json-row-hover rounded-sm flex-shrink-0"
                    aria-label="Next match"
                    title="Next match (Enter)"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </>
          )}
          <RequestBodyToolbarButton
            tooltip={searchExpanded ? 'Close search' : `Search request (${shortcutMod}F)`}
            onClick={() => {
              setSearchExpanded((open) => {
                if (open) {
                  setSearchQueryState('');
                  setMatchCount(0);
                  setCurrentMatchIndex(-1);
                  applyEditorSearch('');
                }
                return !open;
              });
            }}
            className={cn(
              'p-1.5 flex-shrink-0',
              searchExpanded ? 'bg-accent/15 border-accent/30 text-accent' : 'hover:bg-json-row-hover',
            )}
            aria-label={searchExpanded ? 'Close search' : 'Search request'}
          >
            <Search className="h-3.5 w-3.5" />
          </RequestBodyToolbarButton>
        </div>
        <RequestBodyToolbarButton tooltip="Format JSON" onClick={handleFormat}>
          Format
        </RequestBodyToolbarButton>
        <RequestBodyToolbarButton tooltip="Minify JSON" onClick={handleMinify}>
          Minify
        </RequestBodyToolbarButton>
        <RequestBodyToolbarButton tooltip="Validate JSON and variables" onClick={handleValidate}>
          Validate
        </RequestBodyToolbarButton>
      </div>
    </div>
  );
  const portalTarget = useToolbarPortalTarget(toolbarPortalRef);
  const expectsPortal = !!toolbarPortalRef;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {portalTarget ? (
        createPortal(toolbarContent, portalTarget)
      ) : expectsPortal ? null : (
        <div className="flex items-center gap-grid px-panel py-row border-b border-border bg-card">
          {toolbarContent}
        </div>
      )}
      <div
        ref={editorRootRef}
        className="flex-1 min-h-0 w-full bg-card custom-scrollbar select-text"
        aria-label="Raw JSON editor"
      />
      <div className="px-panel py-row border-t border-border flex items-center justify-between text-xs">
        {error ? (
          <span className="inline-flex items-center gap-1 text-destructive">
            <AlertCircle className="h-3.5 w-3.5" />
            {error}
          </span>
        ) : validation.ok && unknownVariables.length > 0 ? (
          <span className="inline-flex items-center gap-1 text-warning">
            <AlertCircle className="h-3.5 w-3.5" />
            {`Valid JSON · ${unknownVariables.length} unknown variable${unknownVariables.length === 1 ? '' : 's'}`}
          </span>
        ) : validation.ok ? (
          <span className="inline-flex items-center gap-1 text-success-fg">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Valid JSON
          </span>
        ) : (
          <span className="text-muted">Invalid JSON</span>
        )}
        <span className="text-muted">{value.length.toLocaleString()} chars</span>
      </div>
    </div>
  );
};
