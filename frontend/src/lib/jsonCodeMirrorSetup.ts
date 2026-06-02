import { EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
  drawSelection,
  dropCursor,
  highlightSpecialChars,
  lineNumbers,
  rectangularSelection,
  keymap,
} from '@codemirror/view';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { json } from '@codemirror/lang-json';
import { linter } from '@codemirror/lint';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { highlightSelectionMatches, search } from '@codemirror/search';
import { closeBrackets } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import { indentationMarkers } from '@replit/codemirror-indentation-markers';
import type { JsonValidationResult } from './jsonBody';
import { isDarkLikeTheme, resolveTheme, getStoredTheme } from './theme';
import { VAR_REGEX, findEmptyPlaceholderSpans, findMalformedPlaceholderSpans, findVariableSpans } from './variables';
import { JSON_EDITOR_GUTTER_WIDTH_PX } from '../components/response/jsonEditorLayout';

function isAppDarkTheme(): boolean {
  if (typeof document === 'undefined') return true;
  const fromDom = document.documentElement.dataset.theme;
  if (fromDom) return isDarkLikeTheme(fromDom as 'light' | 'dark' | 'sky-sand' | 'sky-ember');
  return isDarkLikeTheme(resolveTheme(getStoredTheme() ?? 'dark'));
}

type JsonCodeMirrorSetupOptions = {
  onDocChange: (next: string) => void;
  onEditStart?: () => void;
  validate: (text: string) => JsonValidationResult;
  getVariables?: () => Record<string, string>;
};

function variableDecorations(getVariables?: () => Record<string, string>): Extension {
  const variableRegexp = new RegExp(VAR_REGEX.source, 'g');
  const decorator = new MatchDecorator({
    regexp: variableRegexp,
    decoration: (match) => {
      const name = String(match[1] ?? '').trim();
      const vars = getVariables ? getVariables() : {};
      const known = Object.prototype.hasOwnProperty.call(vars, name);
      return Decoration.mark({
        class: known ? 'cm-variable-known' : 'cm-variable-unknown',
      });
    },
  });

  return ViewPlugin.fromClass(class {
    decorations;
    constructor(view: EditorView) {
      this.decorations = decorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = decorator.updateDeco(update, this.decorations);
    }
  }, {
    decorations: (value) => value.decorations,
  });
}

function emptyPlaceholderDecorations(): Extension {
  const decorator = new MatchDecorator({
    regexp: /\{\{\s*\}\}/g,
    decoration: () => Decoration.mark({ class: 'cm-variable-unknown' }),
  });

  return ViewPlugin.fromClass(class {
    decorations;
    constructor(view: EditorView) {
      this.decorations = decorator.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = decorator.updateDeco(update, this.decorations);
    }
  }, {
    decorations: (value) => value.decorations,
  });
}

const jsonHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: 'rgb(var(--response-key))' },
  { tag: tags.string, color: 'rgb(var(--response-string))' },
  { tag: tags.number, color: 'rgb(var(--response-number))' },
  { tag: tags.bool, color: 'rgb(var(--response-boolean))' },
  { tag: tags.null, color: 'rgb(var(--response-null))' },
  { tag: [tags.bracket, tags.brace, tags.squareBracket, tags.separator], color: 'rgb(var(--dh-json-brace))' },
]);

const foldMarkerSvgPath =
  'M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.25 8.29a.75.75 0 01-.02-1.08z';

function createFoldMarkerDOM(open: boolean): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.tabIndex = -1;
  button.className = 'cm-foldMarkerButton';
  button.setAttribute('aria-hidden', 'true');
  if (!open) {
    button.style.transform = 'rotate(-90deg)';
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('class', 'cm-foldMarkerIcon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('fill-rule', 'evenodd');
  path.setAttribute('clip-rule', 'evenodd');
  path.setAttribute('d', foldMarkerSvgPath);
  svg.appendChild(path);
  button.appendChild(svg);
  return button;
}

export function createJsonCodeMirrorExtensions({
  onDocChange,
  onEditStart,
  validate,
  getVariables,
}: JsonCodeMirrorSetupOptions): Extension[] {
  return [
    history(),
    foldGutter({
      markerDOM: (open) => createFoldMarkerDOM(open),
    }),
    lineNumbers(),
    highlightSpecialChars(),
    drawSelection(),
    rectangularSelection(),
    dropCursor(),
    keymap.of([
      {
        key: '{',
        run: (view) => {
          const sel = view.state.selection.main;
          if (!sel.empty) return false;
          const before = view.state.sliceDoc(Math.max(0, sel.from - 1), sel.from);
          if (before !== '{') return false;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: '{' },
            selection: { anchor: sel.from + 1 },
          });
          return true;
        },
      },
      ...historyKeymap,
      indentWithTab,
      ...defaultKeymap,
      ...foldKeymap,
      // Cmd+F is handled by the request-body toolbar search; suppress CodeMirror's in-editor panel.
      { key: 'Mod-f', run: () => true },
      { key: 'Mod-h', run: () => true },
    ]),
    EditorState.tabSize.of(2),
    indentUnit.of('  '),
    indentOnInput(),
    bracketMatching(),
    json(),
    closeBrackets(),
    syntaxHighlighting(jsonHighlightStyle, { fallback: true }),
    variableDecorations(getVariables),
    emptyPlaceholderDecorations(),
    highlightSelectionMatches({ minSelectionLength: 1 }),
    // Match highlighting only — no in-editor find/replace panel (toolbar search drives queries).
    search({ createPanel: () => ({ dom: document.createElement('div'), top: false }) }),
    indentationMarkers({
      markerType: 'fullScope',
      highlightActiveBlock: true,
      hideFirstIndent: true,
      thickness: 1,
      activeThickness: 1,
      colors: {
        light: 'rgb(var(--dh-json-indent-guide) / 0.42)',
        dark: 'rgb(var(--dh-json-indent-guide) / 0.42)',
        activeLight: 'rgb(var(--dh-json-indent-guide-active) / 0.9)',
        activeDark: 'rgb(var(--dh-json-indent-guide-active) / 0.9)',
      },
    }),
    linter((view) => {
      const text = view.state.doc.toString();
      const validVars = [
        ...findVariableSpans(text).map((s) => ({ from: s.from, to: s.to })),
        ...findEmptyPlaceholderSpans(text),
      ];
      const malformed = findMalformedPlaceholderSpans(text);
      if (malformed.length > 0) {
        return malformed.map((issue) => ({
          from: issue.from,
          to: Math.max(issue.from + 1, issue.to),
          severity: 'error' as const,
          message: issue.message,
        }));
      }
      const result = validate(text);
      if (result.ok || !text.trim()) return [];
      const overlapsRecognizedVariable = validVars.some((span) =>
        Math.max(span.from, result.from) < Math.min(span.to, Math.max(result.from + 1, result.to))
      );
      if (overlapsRecognizedVariable) return [];
      return [{
        from: result.from,
        to: Math.max(result.from + 1, result.to),
        severity: 'error',
        message: result.error,
      }];
    }, {
      delay: 250,
      hideOn: (tr, from, to) => {
        if (!tr.selection) return null;
        const head = tr.newSelection.main.head;
        return head < from || head > to;
      },
    }),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      if (onEditStart) onEditStart();
      onDocChange(update.state.doc.toString());
    }),
    EditorView.theme({
      '&': {
        height: '100%',
        fontSize: '0.875rem',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      },
      '.cm-content': {
        padding: '0.25rem 0.75rem',
        color: 'var(--dh-fg)',
        caretColor: 'var(--dh-caret)',
      },
      '.cm-line': {
        minHeight: '2.5rem',
        lineHeight: '2rem',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--dh-caret)',
      },
      '.cm-gutters': {
        backgroundColor: 'transparent',
        borderRight: '1px solid var(--border)',
        color: 'rgb(var(--muted))',
      },
      '.cm-foldGutter': {
        width: '18px',
      },
      '.cm-foldGutter .cm-gutterElement': {
        width: '18px',
        padding: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        width: `${JSON_EDITOR_GUTTER_WIDTH_PX - 18}px`,
        paddingRight: '0.75rem',
        textAlign: 'right',
      },
      '.cm-foldMarkerButton': {
        width: '16px',
        height: '16px',
        border: 'none',
        borderRadius: '4px',
        backgroundColor: 'transparent',
        color: 'rgb(var(--muted))',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        transition: 'color 120ms ease, background-color 120ms ease, transform 120ms ease',
      },
      '.cm-foldMarkerButton:hover': {
        color: 'rgb(var(--fg))',
        backgroundColor: 'rgb(var(--dh-json-row-hover) / 1)',
      },
      '.cm-foldMarkerIcon': {
        width: '12px',
        height: '12px',
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '.cm-selectionLayer .cm-selectionBackground': {
        backgroundColor: 'rgb(var(--dh-json-selection) / 0.34) !important',
      },
      '&.cm-focused .cm-selectionLayer .cm-selectionBackground': {
        backgroundColor: 'rgb(var(--dh-json-selection) / 0.56) !important',
      },
      '&.cm-focused .cm-selectionMatch': {
        backgroundColor: 'rgb(var(--dh-json-selection-match) / 0.45)',
      },
      '.cm-selectionMatch': {
        backgroundColor: 'rgb(var(--dh-json-selection-match) / 0.25)',
      },
      '.cm-searchMatch': {
        backgroundColor: 'rgb(var(--warning) / 0.22)',
        borderRadius: '2px',
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: 'rgb(var(--accent) / 0.35)',
        outline: '1px solid rgb(var(--accent) / 0.55)',
        borderRadius: '2px',
      },
      '.cm-matchingBracket': {
        color: 'rgb(var(--fg))',
        backgroundColor: 'rgb(var(--dh-json-active-line) / 0.32)',
        outline: '1px solid rgb(var(--dh-json-indent-guide-active) / 0.45)',
      },
      '.cm-nonmatchingBracket': {
        color: 'rgb(var(--danger))',
        outline: '1px solid rgb(var(--danger) / 0.55)',
      },
      '.cm-foldPlaceholder': {
        backgroundColor: 'rgb(var(--card))',
        border: '1px solid rgb(var(--border))',
        color: 'rgb(var(--muted))',
      },
      '.cm-indent-markers::before': {
        opacity: '0.9',
      },
      '.cm-variable-known': {
        backgroundColor: 'rgb(var(--success) / 0.22)',
        color: 'rgb(var(--success-fg))',
        borderRadius: '3px',
        fontWeight: '500',
      },
      '.cm-variable-known span': {
        color: 'rgb(var(--success-fg)) !important',
      },
      '.cm-variable-unknown': {
        backgroundColor: 'rgb(var(--warning) / 0.22)',
        color: 'rgb(var(--warning-fg))',
        borderRadius: '3px',
        fontWeight: '500',
      },
      '.cm-variable-unknown span': {
        color: 'rgb(var(--warning-fg)) !important',
      },
      '.cm-tooltip': {
        backgroundColor: 'rgb(var(--card))',
        color: 'rgb(var(--fg))',
        border: '1px solid rgb(var(--border))',
        borderRadius: '6px',
        boxShadow: '0 6px 20px rgb(0 0 0 / 0.28)',
        maxWidth: 'min(28rem, 90vw)',
        fontSize: '0.8125rem',
        lineHeight: '1.45',
      },
      '.cm-tooltip-lint': {
        padding: 0,
        margin: 0,
        listStyle: 'none',
      },
      '.cm-tooltip .cm-diagnostic': {
        color: 'rgb(var(--fg))',
        padding: '8px 10px 8px 12px',
      },
      '.cm-tooltip .cm-diagnostic-error': {
        borderLeft: '4px solid rgb(var(--danger))',
      },
      '.cm-tooltip .cm-diagnostic-warning': {
        borderLeft: '4px solid rgb(var(--warning))',
      },
      '.cm-tooltip .cm-diagnostic-info, .cm-tooltip .cm-diagnostic-hint': {
        borderLeft: '4px solid rgb(var(--muted))',
      },
      '.cm-tooltip .cm-diagnosticAction': {
        backgroundColor: 'rgb(var(--accent))',
        color: 'rgb(var(--accent-contrast, 255 255 255))',
      },
      '.cm-tooltip .cm-diagnosticSource': {
        color: 'rgb(var(--muted))',
      },
      '.cm-tooltip-arrow:before': {
        borderTopColor: 'rgb(var(--border))',
        borderBottomColor: 'rgb(var(--border))',
      },
      '.cm-tooltip-arrow:after': {
        borderTopColor: 'rgb(var(--card))',
        borderBottomColor: 'rgb(var(--card))',
      },
      '.cm-panel.cm-search': {
        display: 'none',
      },
    }),
  ];
}

/** Reconfigure extensions when the app theme changes (light ↔ dark). */
export function jsonEditorDarkThemeExtensions(): Extension[] {
  return isAppDarkTheme() ? [EditorView.darkTheme.of(true)] : [];
}
