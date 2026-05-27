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
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { closeBrackets } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import { indentationMarkers } from '@replit/codemirror-indentation-markers';
import type { JsonValidationResult } from './jsonBody';
import { isDarkLikeTheme, resolveTheme, getStoredTheme } from './theme';
import { VAR_REGEX, findEmptyPlaceholderSpans, findMalformedPlaceholderSpans, findVariableSpans } from './variables';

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
  const decorator = new MatchDecorator({
    regexp: VAR_REGEX,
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

export function createJsonCodeMirrorExtensions({
  onDocChange,
  onEditStart,
  validate,
  getVariables,
}: JsonCodeMirrorSetupOptions): Extension[] {
  return [
    history(),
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
      ...searchKeymap,
    ]),
    EditorState.tabSize.of(2),
    indentUnit.of('  '),
    indentOnInput(),
    foldGutter(),
    bracketMatching(),
    json(),
    closeBrackets(),
    syntaxHighlighting(jsonHighlightStyle, { fallback: true }),
    variableDecorations(getVariables),
    emptyPlaceholderDecorations(),
    highlightSelectionMatches({ minSelectionLength: 1 }),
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
        padding: '0.75rem',
        color: 'var(--dh-fg)',
        caretColor: 'var(--dh-caret)',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--dh-caret)',
      },
      '.cm-gutters': {
        backgroundColor: 'transparent',
        borderRight: '1px solid var(--border)',
        color: 'rgb(var(--muted))',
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
    }),
  ];
}

/** Reconfigure extensions when the app theme changes (light ↔ dark). */
export function jsonEditorDarkThemeExtensions(): Extension[] {
  return isAppDarkTheme() ? [EditorView.darkTheme.of(true)] : [];
}
