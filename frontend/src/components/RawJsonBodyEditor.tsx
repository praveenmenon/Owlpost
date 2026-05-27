import React from 'react';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import { formatJson, minifyJson, validateJsonString } from '../lib/jsonBody';
import { EditorView } from '@codemirror/view';
import { Compartment, EditorState } from '@codemirror/state';
import { createJsonCodeMirrorExtensions, jsonEditorDarkThemeExtensions } from '../lib/jsonCodeMirrorSetup';
import { extractVariableNames } from '../lib/variables';

interface RawJsonBodyEditorProps {
  value: string;
  onChange: (next: string) => void;
  variables?: Record<string, string>;
}

export const RawJsonBodyEditor: React.FC<RawJsonBodyEditorProps> = ({ value, onChange, variables = {} }) => {
  const [error, setError] = React.useState<string>('');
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

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2 bg-muted/10">
        <div className="text-xs text-muted">
          Supports {`{{variable}}`} in the body
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="px-2 py-1 text-xs rounded border border-border hover:bg-accent/10"
            onClick={handleFormat}
          >
            Format
          </button>
          <button
            type="button"
            className="px-2 py-1 text-xs rounded border border-border hover:bg-accent/10"
            onClick={handleMinify}
          >
            Minify
          </button>
          <button
            type="button"
            className="px-2 py-1 text-xs rounded border border-border hover:bg-accent/10"
            onClick={handleValidate}
          >
            Validate
          </button>
        </div>
      </div>
      <div
        ref={editorRootRef}
        className="flex-1 min-h-0 w-full bg-card custom-scrollbar select-text"
        aria-label="Raw JSON editor"
      />
      <div className="px-3 py-2 border-t border-border flex items-center justify-between text-xs">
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
