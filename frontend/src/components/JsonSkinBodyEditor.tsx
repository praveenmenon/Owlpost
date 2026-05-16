import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BodyField, MessageField, MessageSchemaMeta } from '../lib/types';
import { cn } from '../lib/cn';
import { AlertTriangle, Check, Search, X } from 'lucide-react';
import { Dropdown } from './Dropdown';
import { Tooltip } from './Tooltip';
import { protoApi } from '../lib/api';
import { trackBodyEditorInteraction } from '../analytics';
import { buildRealisticSampleBody, clearBodyValues } from '../lib/bodySampleFill';
import {
  bodySemanticallyEqual,
  buildJsonSkinLines,
  buildJsonSkinNodes,
  getArrayIndicesFromBody,
  getBodyValueMap,
  migrateLegacyRepeatedJsonArrays,
  removeArrayIndexAndReindex,
  withBodyValue,
  type JsonSkinLine,
} from './jsonSkin/lineModel';

type JsonSkinBodyEditorProps = {
  protoMessage: string;
  fields: MessageField[];
  values: BodyField[];
  onChange: (next: BodyField[]) => void;
  schema?: MessageSchemaMeta;
  onSend?: () => void;
  /** If provided, the toolbar will be rendered into this DOM element via portal */
  toolbarPortalRef?: React.RefObject<HTMLElement | null>;
  /** Optional content to show on the right side of the status bar (e.g. stream status) */
  footerRight?: React.ReactNode;
  /** Optional content to show in the toolbar row, after the Types/Map buttons (e.g. Send for streaming) */
  toolbarExtraRight?: React.ReactNode;
  /** When set, nested schema fetches use this collection so backend loads collection protos */
  collectionId?: string | null;
};

const isEditableElement = (el: Element | null): boolean => {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || (el as HTMLElement).isContentEditable;
};

type FocusMeta =
  | { kind: 'field'; lineId: string; depth: number; path: string }
  | { kind: 'arrayItemScalar'; lineId: string; depth: number; basePath: string; index: number; path: string }
  | { kind: 'oneofSelector'; lineId: string; depth: number; parentPath: string; oneofName: string }
  | { kind: 'unknown'; lineId: string; depth: number };

const splitDotPath = (path: string): string[] => {
  // Splits on '.' but not inside brackets: items[0].name => ["items[0]", "name"]
  const out: string[] = [];
  let buf = '';
  let bracket = 0;
  for (let i = 0; i < path.length; i++) {
    const ch = path[i];
    if (ch === '[') bracket++;
    if (ch === ']') bracket = Math.max(0, bracket - 1);
    if (ch === '.' && bracket === 0) {
      if (buf) out.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf) out.push(buf);
  return out;
};

const joinDotPath = (parts: string[]): string => parts.join('.');

/**
 * Calculate key column width in pixels from character count
 * @param charCount Number of characters in the key (including quotes)
 * @returns Pixel width clamped between 80px and 200px
 */
const calculateKeyWidth = (charCount: number): number => {
  // Approximate monospace character width: ~8px per character
  // Add padding for quotes and spacing: +16px
  const baseWidth = charCount * 8 + 16;
  return Math.max(80, Math.min(200, baseWidth));
};

/**
 * Get parent object path from a field path
 * @param path Full field path (e.g., "user.address.street")
 * @returns Parent object path (e.g., "user.address") or "" for root level
 */
const getParentPath = (path: string): string => {
  const lastDot = path.lastIndexOf('.');
  return lastDot === -1 ? '' : path.slice(0, lastDot);
};

const shortcutMod = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

export interface JsonSkinBodyEditorHandle {
  focusSearch: () => void;
}

export const JsonSkinBodyEditor = React.forwardRef<JsonSkinBodyEditorHandle, JsonSkinBodyEditorProps>(({
  protoMessage,
  fields,
  values,
  onChange,
  schema,
  onSend: _onSend,
  toolbarPortalRef,
  footerRight,
  toolbarExtraRight,
  collectionId,
}, ref) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [requestSearchExpanded, setRequestSearchExpanded] = useState(false);
  const [filledOnly, setFilledOnly] = useState(false);
  const [showTypes, setShowTypes] = useState(true);
  const [showMinimap, setShowMinimap] = useState(true);
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set());
  const [oneofSelections, setOneofSelections] = useState<Record<string, string | undefined>>({});
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const [focused, setFocused] = useState<FocusMeta | null>(null);
  const [cursorCol, setCursorCol] = useState<number>(1);
  const [flashLineId, setFlashLineId] = useState<string | null>(null);
  const [pendingMapKey, setPendingMapKey] = useState<{
    basePath: string;
    value: string;
    keyType: string;
    error?: string;
  } | null>(null);
  const pendingMapKeyInputRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const editorScrollRef = useRef<HTMLDivElement | null>(null);

  useImperativeHandle(ref, () => ({
    focusSearch: () => {
      setRequestSearchExpanded(true);
      // Always focus the input after expand; when already expanded, useEffect won't run so we must focus here
      setTimeout(() => searchRef.current?.focus(), 0);
    },
  }), []);

  useEffect(() => {
    if (requestSearchExpanded) {
      const t = setTimeout(() => searchRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [requestSearchExpanded]);
  const lineElByIdRef = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const minimapContentRef = useRef<HTMLDivElement | null>(null);
  const minimapLinesRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollAnchorPathRef = useRef<string | null>(null);
  const [minimapViewport, setMinimapViewport] = useState<{ top: number; height: number }>({ top: 0, height: 24 });
  const [minimapScale, setMinimapScale] = useState<number>(1);
  const flashTimeoutRef = useRef<number | null>(null);

  // Migrate legacy repeated field base values like tags: '["a","b"]' → tags[0], tags[1]
  useEffect(() => {
    const migrated = migrateLegacyRepeatedJsonArrays(fields, values);
    if (!bodySemanticallyEqual(migrated, values)) onChange(migrated);
  }, [fields, values, onChange]);

  useEffect(() => {
    if (pendingMapKey && pendingMapKeyInputRef.current) {
      pendingMapKeyInputRef.current.focus();
    }
  }, [pendingMapKey?.basePath]);

  // Build schema cache for nested message types
  const [schemaCache, setSchemaCache] = useState<Map<string, MessageSchemaMeta>>(new Map());
  
  useEffect(() => {
    if (!schema) {
      setSchemaCache(new Map());
      return;
    }

    const cache = new Map<string, MessageSchemaMeta>();
    cache.set(schema.fqmn, schema);

    const fetchNestedSchemas = async (s: MessageSchemaMeta) => {
      for (const field of s.fields || []) {
        if (field.messageFqmn && !cache.has(field.messageFqmn)) {
          // Skip map entry types (synthetic types)
          const isMapEntry = field.cardinality === 'map' || 
                            field.map !== undefined ||
                            (field.messageFqmn.endsWith('Entry') && field.messageFqmn.includes('.'));
          
          if (isMapEntry) {
            continue;
          }
          
          try {
            const nestedSchema = await protoApi.getMessageSchema(field.messageFqmn, collectionId ?? undefined);
            cache.set(field.messageFqmn, nestedSchema);
            await fetchNestedSchemas(nestedSchema);
          } catch (err) {
            console.warn('Failed to fetch nested schema:', field.messageFqmn, err);
          }
        }
      }
    };

    fetchNestedSchemas(schema).then(() => {
      setSchemaCache(cache);
    });
  }, [schema, collectionId]);

  const nodes = useMemo(() => buildJsonSkinNodes(fields, schemaCache), [fields, schemaCache]);

  const valueMap = useMemo(() => {
    const map = getBodyValueMap(values);
    return map;
  }, [values]);

  const schemaFieldByName = useMemo(() => {
    const m = new Map<string, NonNullable<MessageSchemaMeta['fields']>[number]>();
    for (const f of schema?.fields || []) {
      m.set(f.name, f);
      if (f.jsonName) m.set(f.jsonName, f);
    }
    return m;
  }, [schema]);

  const fullLines = useMemo(
    () =>
      buildJsonSkinLines({
        nodes,
        body: values,
        collapsedPaths,
        searchQuery,
        filledOnly,
        showTypes,
        oneofSelections,
      }),
    [nodes, values, collapsedPaths, searchQuery, filledOnly, showTypes, oneofSelections],
  );

  // Map path -> first enum value (proto3 default) from fields, schema, and schemaCache (nested), for seeding and display
  const firstEnumByPath = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of fields || []) {
      const p = (f.path || f.name)?.trim();
      if (!p) continue;
      const ev = (f as { enumValues?: unknown[] }).enumValues;
      if (Array.isArray(ev) && ev.length > 0) {
        const first = ev[0];
        m.set(p, typeof first === 'string' ? first : (first as { name?: string })?.name ?? '');
      }
    }
    const walkSchema = (s: MessageSchemaMeta | null | undefined, prefix: string) => {
      if (!s?.fields?.length) return;
      for (const f of s.fields) {
        const seg = (f.jsonName ?? f.name)?.trim();
        if (!seg) continue;
        const p = prefix ? `${prefix}.${seg}` : seg;
        const vals = f.enum?.values;
        if (Array.isArray(vals) && vals.length > 0 && vals[0]) {
          const name = (vals[0] as { name?: string }).name;
          if (name) m.set(p, name);
        }
        if ((f.kind === 'message' || f.messageFqmn) && f.messageFqmn) {
          const nested = schemaCache.get(f.messageFqmn);
          if (nested) walkSchema(nested, p);
        }
      }
    };
    for (const f of schema?.fields || []) {
      const p = (f.jsonName || f.name)?.trim();
      if (!p || m.has(p)) continue;
      const vals = f.enum?.values;
      if (Array.isArray(vals) && vals.length > 0 && vals[0]) {
        const name = (vals[0] as { name?: string }).name;
        if (name) m.set(p, name);
      }
      if ((f.kind === 'message' || f.messageFqmn) && f.messageFqmn) {
        const nested = schemaCache.get(f.messageFqmn);
        if (nested) walkSchema(nested, p);
      }
    }
    return m;
  }, [fields, schema, schemaCache]);

  // Seed body with 'false' for boolean fields that are displayed but unset (UI shows "false" selected when value is '')
  // so that what the user sees is what gets sent. Only when we have a proto schema. Must run after fullLines is defined.
  useEffect(() => {
    if (!schema?.fields?.length || !fullLines.length) return;
    try {
      const valueMap = getBodyValueMap(values);
      const boolPathsToAdd: string[] = [];
      for (const line of fullLines) {
        if (line.kind === 'field' && line.primitiveType === 'bool') {
          const v = valueMap[line.path];
          if (v === undefined || v === '') boolPathsToAdd.push(line.path);
        }
      }
      if (boolPathsToAdd.length === 0) return;
      let next = values;
      for (const path of boolPathsToAdd) {
        next = withBodyValue(next, path, 'false');
      }
      if (!bodySemanticallyEqual(next, values)) onChange(next);
    } catch (_) {
      // avoid breaking the app if seeding fails
    }
  }, [schema, fullLines, values, onChange]);

  // Seed body with first enum value for enum fields that are displayed but unset (proto3 default)
  useEffect(() => {
    if (!schema?.fields?.length || !fullLines.length || firstEnumByPath.size === 0) return;
    try {
      const valueMap = getBodyValueMap(values);
      const enumPathsToAdd: string[] = [];
      for (const line of fullLines) {
        if (line.kind === 'field' && line.primitiveType === 'enum') {
          const v = valueMap[line.path];
          const firstVal = firstEnumByPath.get(line.path);
          if ((v === undefined || v === '') && firstVal) enumPathsToAdd.push(line.path);
        }
      }
      if (enumPathsToAdd.length === 0) return;
      let next = values;
      for (const path of enumPathsToAdd) {
        const firstVal = firstEnumByPath.get(path);
        if (firstVal) next = withBodyValue(next, path, firstVal);
      }
      if (!bodySemanticallyEqual(next, values)) onChange(next);
    } catch (_) {
      // avoid breaking the app if seeding fails
    }
  }, [schema, fullLines, values, onChange, firstEnumByPath]);

  const displayLines = useMemo(() => {
    if (!focusPath) return fullLines;

    const startIdx = fullLines.findIndex(
      (l) => (l.kind === 'objectOpen' || l.kind === 'arrayOpen') && l.path === focusPath,
    );
    if (startIdx === -1) return fullLines;

    const start = fullLines[startIdx];
    const focusDepth = start.depth;
    const out = [];
    for (let i = startIdx; i < fullLines.length; i++) {
      const l = fullLines[i];
      if (l.kind === 'rootOpen' || l.kind === 'rootClose') continue;
      if (l.depth < focusDepth) break;
      out.push({ ...l, depth: l.depth - focusDepth } as any);
      if ((l.kind === 'objectClose' || l.kind === 'arrayClose') && (l as any).path === focusPath && l.depth === focusDepth) break;
    }
    return out as typeof fullLines;
  }, [fullLines, focusPath]);

  const mapBasePaths = useMemo(
    () =>
      fullLines
        .filter((line): line is Extract<JsonSkinLine, { kind: 'addArrayItem' }> => line.kind === 'addArrayItem' && !!line.isMap)
        .map((line) => line.basePath),
    [fullLines],
  );

  useEffect(() => {
    const anchorPath = pendingScrollAnchorPathRef.current;
    if (!anchorPath) return;
    const objectLineId = `o+:${anchorPath}`;
    const arrayLineId = `a+:${anchorPath}`;
    const anchorLine = lineElByIdRef.current.get(objectLineId) || lineElByIdRef.current.get(arrayLineId);
    if (anchorLine) {
      anchorLine.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
    pendingScrollAnchorPathRef.current = null;
  }, [focusPath, displayLines]);

  const getDirectMapEntry = (path: string): { mapBasePath: string; mapKey: string } | null => {
    for (const basePath of mapBasePaths) {
      const prefix = `${basePath}.`;
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (!rest) continue;
      const firstDot = rest.indexOf('.');
      if (firstDot === -1) return { mapBasePath: basePath, mapKey: rest };
    }
    return null;
  };

  const lineNumbers = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < displayLines.length; i++) map.set(displayLines[i].id, i + 1);
    return map;
  }, [displayLines]);

  // Calculate key column width for each object scope
  const keyColumnWidths = useMemo(() => {
    const widths = new Map<string, number>();
    
    // Build a map of object/array path -> array of direct child field keys
    const objectFields = new Map<string, string[]>();
    // Separate map for array indices (array path -> array of index strings)
    const arrayIndices = new Map<string, string[]>();
    
    for (const line of displayLines) {
      // Collect field keys for their parent objects
      if (line.kind === 'field') {
        const parentPath = getParentPath(line.path);
        if (!objectFields.has(parentPath)) {
          objectFields.set(parentPath, []);
        }
        objectFields.get(parentPath)!.push(line.key);
      } else if (line.kind === 'arrayItemScalar' || line.kind === 'arrayItemObjectOpen') {
        // Array items: group by array's base path for alignment within the array
        const arrayPath = line.basePath;
        if (!arrayIndices.has(arrayPath)) {
          arrayIndices.set(arrayPath, []);
        }
        // Store index notation for width calculation
        arrayIndices.get(arrayPath)!.push(`[${line.index}]`);
      } else if (line.kind === 'oneofSelector') {
        // Oneof selectors: parent is the oneof's parent path
        const parentPath = line.parentPath;
        if (!objectFields.has(parentPath)) {
          objectFields.set(parentPath, []);
        }
        objectFields.get(parentPath)!.push(line.oneofName);
      }
    }
    
    // Calculate max key width for each object
    for (const [objectPath, keys] of objectFields.entries()) {
      if (keys.length === 0) continue;
      
      // Find longest key (including quotes: "key" = key.length + 2)
      const maxKeyLength = Math.max(...keys.map(key => key.length + 2));
      const width = calculateKeyWidth(maxKeyLength);
      widths.set(objectPath, width);
    }
    
    // Calculate max width for array indices (no quotes needed for indices, just the bracket notation)
    for (const [arrayPath, indices] of arrayIndices.entries()) {
      if (indices.length === 0) continue;
      
      // Find longest index notation (e.g., "[999]" - already includes brackets, no quotes)
      const maxIndexLength = Math.max(...indices.map(idx => idx.length));
      // For indices, we don't add quote padding since they don't have quotes
      const baseWidth = maxIndexLength * 8 + 8; // 8px per char + 8px padding
      const width = Math.max(80, Math.min(200, baseWidth));
      widths.set(arrayPath, width);
    }
    
    return widths;
  }, [displayLines]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.toLowerCase().includes('mac');
      const cmd = isMac ? e.metaKey : e.ctrlKey;

      if (e.key === '/' && !isEditableElement(document.activeElement)) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === 'Escape') {
        if (document.activeElement === searchRef.current) {
          (document.activeElement as HTMLInputElement | null)?.blur();
        }
        if (searchQuery) setSearchQuery('');
        if (focusPath) {
          const parts = splitDotPath(focusPath);
          pendingScrollAnchorPathRef.current = focusPath;
          if (parts.length <= 1) setFocusPath(null);
          else setFocusPath(joinDotPath(parts.slice(0, -1)));
        }
      }

      // Tab navigation between fields
      if (e.key === 'Tab') {
        const root = editorScrollRef.current;
        const active = document.activeElement as HTMLElement | null;
        if (root && active && root.contains(active)) {
          const focusables = Array.from(root.querySelectorAll<HTMLElement>('[data-jsonskin-focus="true"]'));
          const idx = focusables.findIndex((el) => el === active);
          if (idx >= 0) {
            e.preventDefault();
            const next = e.shiftKey ? focusables[idx - 1] : focusables[idx + 1];
            if (next) {
              next.focus();
              next.scrollIntoView({ block: 'center' });
            }
          }
        }
      }

      // Cmd+. toggle nearest collapsible scope above focused line
      if (cmd && e.key === '.') {
        const focusedLineId = focused?.lineId;
        if (!focusedLineId) return;
        const idx = displayLines.findIndex((l) => l.id === focusedLineId);
        if (idx < 0) return;
        e.preventDefault();
        const currentDepth = displayLines[idx].depth;
        for (let i = idx; i >= 0; i--) {
          const l = displayLines[i];
          if (l.kind === 'objectOpen' || l.kind === 'arrayOpen' || l.kind === 'oneofSelector') {
            if (l.depth <= currentDepth) {
              const key = l.kind === 'oneofSelector' ? `${l.parentPath}.__oneof__.${l.oneofName}` : l.path;
              handleToggleCollapsed(key);
              return;
            }
          }
        }
      }

      // Cmd+Shift+. expand all
      if (cmd && e.shiftKey && e.key === '.') {
        e.preventDefault();
        handleExpandAll();
      }
      // Cmd+Shift+, collapse all
      if (cmd && e.shiftKey && e.key === ',') {
        e.preventDefault();
        handleCollapseAll();
      }

      // Cmd+Backspace removes current array item (scalar arrays)
      if (cmd && (e.key === 'Backspace' || e.key === 'Delete')) {
        if (focused?.kind === 'arrayItemScalar') {
          e.preventDefault();
          handleRemoveArrayItem(focused.basePath, focused.index);
          return;
        }
        if (focused?.kind === 'field') {
          const mapEntry = getDirectMapEntry(focused.path);
          if (mapEntry) {
            e.preventDefault();
            handleRemoveMapEntry(mapEntry.mapBasePath, mapEntry.mapKey);
            return;
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [searchQuery, focusPath, focused, displayLines, mapBasePaths]);

  const requiredByPath = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const f of fields || []) {
      const p = (f.path || f.name || '').trim();
      if (!p) continue;
      // In Proto3, all fields are implicitly optional — there are no required fields.
      // Only mark as required if the field has an explicit `required` annotation/option.
      const req = !!(f as any).required;
      if (req) m.set(p, true);
    }
    return m;
  }, [fields]);

  const deprecatedByPath = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const f of fields || []) {
      const p = (f.path || f.name || '').trim();
      if (!p) continue;
      if (f.deprecated) m.set(p, true);
    }
    return m;
  }, [fields]);

  const errorCount = useMemo(() => {
    let count = 0;
    for (const l of fullLines) {
      if (l.kind !== 'field') continue;
      if (!requiredByPath.get(l.path)) continue;
      const v = valueMap[l.path] ?? '';
      if (!v || !v.trim()) count++;
    }
    return count;
  }, [fullLines, requiredByPath, valueMap]);

  const fillProgress = useMemo(() => {
    let total = 0;
    let filled = 0;

    for (const l of fullLines) {
      if (l.kind === 'field') {
        total++;
        const v = valueMap[l.path] ?? '';
        if (v.trim()) filled++;
      } else if (l.kind === 'arrayItemScalar') {
        total++;
        const v = valueMap[l.path] ?? '';
        if (v.trim()) filled++;
      } else if (l.kind === 'oneofSelector') {
        total++;
        if (l.selectedKey) filled++;
      }
    }
    return { filled, total };
  }, [fullLines, valueMap]);

  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current) window.clearTimeout(flashTimeoutRef.current);
    };
  }, []);

  const flashLine = (lineId: string) => {
    setFlashLineId(lineId);
    if (flashTimeoutRef.current) window.clearTimeout(flashTimeoutRef.current);
    flashTimeoutRef.current = window.setTimeout(() => setFlashLineId(null), 1000);
  };

  useEffect(() => {
    if (!showMinimap) return; // Don't run effect when minimap is hidden
    
    const scrollEl = editorScrollRef.current;
    const mmEl = minimapContentRef.current;
    const mmLinesEl = minimapLinesRef.current;
    if (!scrollEl || !mmEl || !mmLinesEl) return;

    let raf = 0;
    let resizeObserver: ResizeObserver | null = null;
    
    const handle = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const scrollHeight = scrollEl.scrollHeight;
        const clientHeight = scrollEl.clientHeight;
        const mmH = Math.max(1, mmEl.clientHeight - 16); // Account for py-2 padding (8px top + 8px bottom)
        const mmLinesNaturalHeight = mmLinesEl.scrollHeight;
        
        // Don't calculate if measurements aren't ready yet
        if (mmLinesNaturalHeight === 0 || mmH === 0) return;
        
        // Calculate scale factor: we want the natural height to represent the full scrollHeight
        // targetHeight = (scrollHeight / clientHeight) * mmH
        // scale = targetHeight / mmLinesNaturalHeight
        const targetHeight = (scrollHeight / Math.max(1, clientHeight)) * mmH;
        const calculatedScale = mmLinesNaturalHeight > 0 ? targetHeight / mmLinesNaturalHeight : 1;
        setMinimapScale(Math.max(0.01, Math.min(1, calculatedScale))); // Clamp between 0.01 and 1
        
        const maxScroll = Math.max(1, scrollHeight - clientHeight);
        const scrollPct = maxScroll > 0 ? scrollEl.scrollTop / maxScroll : 0;
        // Viewport height should be based on the minimap container height (mmH), not the scaled targetHeight
        const viewportH = Math.max(12, (clientHeight / Math.max(1, scrollHeight)) * mmH);
        // maxTop should also be based on mmH since the viewport moves within the minimap container
        const maxTop = Math.max(0, mmH - viewportH);
        const top = Math.max(0, Math.min(maxTop, scrollPct * maxTop));
        setMinimapViewport({ top, height: viewportH });
      });
    };

    // Delay initial calculation to ensure DOM is rendered
    const timeoutId = setTimeout(() => {
    handle();
    scrollEl.addEventListener('scroll', handle, { passive: true });
    window.addEventListener('resize', handle);
      // Observe minimap lines container size changes
      resizeObserver = new ResizeObserver(handle);
      resizeObserver.observe(mmLinesEl);
    }, 0);

    return () => {
      clearTimeout(timeoutId);
      if (raf) cancelAnimationFrame(raf);
      scrollEl?.removeEventListener('scroll', handle);
      window.removeEventListener('resize', handle);
      resizeObserver?.disconnect();
    };
  }, [displayLines.length, focusPath, searchQuery, filledOnly, showTypes, showMinimap]);

  const minimapLineMeta = useMemo(() => {
    // Build a map of fields by path for WKT detection
    const fieldByPath = new Map<string, MessageField>();
    for (const f of fields || []) {
      const p = (f.path || f.name || '').trim();
      if (p) fieldByPath.set(p, f);
    }

    return displayLines.map((l) => {
      const ln = lineNumbers.get(l.id) ?? 0;
      if (l.kind === 'field') {
        const v = valueMap[l.path] ?? '';
        const required = requiredByPath.get(l.path) === true;
        const hasError = required && !v.trim();
        const hasValue = !!v.trim();
        const isDeprecated = deprecatedByPath.get(l.path) === true;
        const isOneof = l.oneof === true;
        const field = fieldByPath.get(l.path);
        const isWKT = !!(field?.messageType && field.messageType.startsWith('google.protobuf.'));
        const isEnum = l.primitiveType === 'enum';
        
        // Determine field type for color
        let fieldType: 'string' | 'number' | 'bool' | 'enum' | 'deprecated' | 'empty' | 'error' | 'structural' = 'empty';
        if (hasError) {
          fieldType = 'error';
        } else if (isDeprecated) {
          fieldType = 'deprecated';
        } else if (hasValue) {
          if (isEnum || isOneof || isWKT) {
            fieldType = 'enum';
          } else if (l.primitiveType === 'string') {
            fieldType = 'string';
          } else if (l.primitiveType === 'number') {
            fieldType = 'number';
          } else if (l.primitiveType === 'bool') {
            fieldType = 'bool';
          } else {
            fieldType = 'string'; // Default to string for unknown types
          }
        }
        
        return {
          id: l.id,
          ln,
          kind: 'field' as const,
          fieldType,
          state: fieldType,
          title: hasError ? `${l.key}: Required` : `${l.key}${hasValue ? `: ${v}` : ''}`,
          collapsed: false,
        };
      }
      if (l.kind === 'arrayItemScalar') {
        const v = valueMap[l.path] ?? '';
        const hasValue = !!v.trim();
        const isEnum = l.primitiveType === 'enum';
        
        let fieldType: 'string' | 'number' | 'bool' | 'enum' | 'empty' | 'structural' | 'error' | 'deprecated' = 'empty';
        if (hasValue) {
          if (isEnum) {
            fieldType = 'enum';
          } else if (l.primitiveType === 'string') {
            fieldType = 'string';
          } else if (l.primitiveType === 'number') {
            fieldType = 'number';
          } else if (l.primitiveType === 'bool') {
            fieldType = 'bool';
          } else {
            fieldType = 'string';
          }
        }
        
        return {
          id: l.id,
          ln,
          kind: 'arrayItemScalar' as const,
          fieldType,
          state: fieldType,
          title: `[${l.index}]${hasValue ? `: ${v}` : ''}`,
          collapsed: false,
        };
      }
      if (l.kind === 'oneofSelector') {
        return {
          id: l.id,
          ln,
          kind: 'oneofSelector' as const,
          fieldType: l.selectedKey ? 'enum' : 'empty',
          state: l.selectedKey ? 'enum' : 'empty',
          title: `${l.oneofName}: ${l.selectedKey}`,
          collapsed: l.collapsed,
        };
      }
      if (l.kind === 'objectOpen' || l.kind === 'arrayOpen' || l.kind === 'objectClose' || l.kind === 'arrayClose' || l.kind === 'rootOpen' || l.kind === 'rootClose') {
        const isCollapsed = (l.kind === 'objectOpen' || l.kind === 'arrayOpen' || l.kind === 'objectClose' || l.kind === 'arrayClose') && 'path' in l
          ? collapsedPaths.has(l.path)
          : false;
        return {
          id: l.id,
          ln,
          kind: l.kind,
          fieldType: 'structural' as const,
          state: 'structural' as const,
          title: `${(l.kind === 'objectOpen' || l.kind === 'arrayOpen') && 'key' in l ? l.key : ''}`,
          collapsed: isCollapsed,
        };
      }
      return {
        id: l.id,
        ln,
        kind: 'struct' as const,
        fieldType: 'structural' as const,
        state: 'structural' as const,
        title: '',
        collapsed: false,
      };
    });
  }, [displayLines, lineNumbers, valueMap, requiredByPath, deprecatedByPath, collapsedPaths, fields]);

  const handleMinimapJump = (lineId: string) => {
    const el = lineElByIdRef.current.get(lineId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashLine(lineId);
    const focusable = el.querySelector<HTMLElement>('[data-jsonskin-focus="true"]');
    focusable?.focus();
  };

  const handleToggleCollapsed = (path: string) => {
    setCollapsedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleCollapseAll = () => {
    setCollapsedPaths(() => {
      const next = new Set<string>();
      for (const l of fullLines) {
        if (l.kind === 'objectOpen') next.add(l.path);
        if (l.kind === 'arrayOpen') next.add(l.path);
        if (l.kind === 'oneofSelector') next.add(`${l.parentPath}.__oneof__.${l.oneofName}`);
      }
      return next;
    });
  };

  const handleExpandAll = () => {
    setCollapsedPaths(() => new Set());
  };

  const handleSetValue = (path: string, v: string) => {
    onChange(withBodyValue(values, path, v));
  };

  const handleDoubleClickFocus = (path: string) => {
    const isZoomingOut = focusPath === path;
    const nextFocusPath = focusPath === path
      ? (() => {
          const parts = splitDotPath(path);
          return parts.length <= 1 ? null : joinDotPath(parts.slice(0, -1));
        })()
      : path;
    if (isZoomingOut) pendingScrollAnchorPathRef.current = path;
    setFocusPath(nextFocusPath);
  };

  const handleAddArrayItem = (basePath: string, isMessageArray: boolean) => {
    const idxs = getArrayIndicesFromBody(values, basePath);
    const nextIndex = (idxs[idxs.length - 1] ?? -1) + 1;

    // For message arrays, add an explicit object marker so the item exists even before any sub-fields are filled.
    if (isMessageArray) {
      onChange(withBodyValue(values, `${basePath}[${nextIndex}]`, '{}'));
      return;
    }

    onChange(withBodyValue(values, `${basePath}[${nextIndex}]`, ''));
  };

  const getExistingMapKeys = (basePath: string): Set<string> => {
    const prefix = `${basePath}.`;
    const existingKeys = new Set<string>();
    for (const item of values) {
      const p = item?.path || '';
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const firstDot = rest.indexOf('.');
      if (firstDot > 0) existingKeys.add(rest.slice(0, firstDot));
      else if (firstDot === -1 && rest) existingKeys.add(rest);
    }
    return existingKeys;
  };

  const handleAddMapItem = (basePath: string, valueKind: 'scalar' | 'object', customKey?: string) => {
    const key = customKey ?? (() => {
      const existingKeys = getExistingMapKeys(basePath);
      let i = 1;
      let candidate = `key_${i}`;
      while (existingKeys.has(candidate)) {
        i += 1;
        candidate = `key_${i}`;
      }
      return candidate;
    })();

    const nextPath = `${basePath}.${key}`;
    onChange(withBodyValue(values, nextPath, valueKind === 'object' ? '{}' : ''));
    setPendingMapKey(null);
  };

  const isIntegerKeyType = (keyType: string): boolean => {
    const t = keyType.toLowerCase().replace(/^type_/, '');
    return ['int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64'].includes(t);
  };

  const isUnsignedKeyType = (keyType: string): boolean => {
    const t = keyType.toLowerCase().replace(/^type_/, '');
    return ['uint32', 'uint64', 'fixed32', 'fixed64'].includes(t);
  };

  const validateMapKey = (key: string, basePath: string, keyType: string): string | null => {
    const trimmedKey = key.trim();
    if (!trimmedKey) return 'Key cannot be empty';
    const normalizedType = keyType.toLowerCase().replace(/^type_/, '');
    if (normalizedType === 'bool') {
      if (trimmedKey !== 'true' && trimmedKey !== 'false') return 'Bool key must be "true" or "false"';
    } else if (isIntegerKeyType(keyType)) {
      if (!/^-?\d+$/.test(trimmedKey)) return 'Key must be a valid integer';
      if (isUnsignedKeyType(keyType) && trimmedKey.startsWith('-')) {
        return 'Key must be a non-negative integer';
      }
    }
    if (trimmedKey.includes('.')) return 'Key cannot contain "."';
    const existingKeys = getExistingMapKeys(basePath);
    if (existingKeys.has(trimmedKey)) return 'Key already exists';
    return null;
  };

  const handleConfirmMapKey = (basePath: string, valueKind: 'scalar' | 'object', keyType: string) => {
    if (!pendingMapKey) return;
    const key = pendingMapKey.value.trim();
    const error = validateMapKey(key, basePath, keyType);
    if (error) {
      setPendingMapKey({ ...pendingMapKey, error });
      return;
    }
    handleAddMapItem(basePath, valueKind, key);
  };

  const handleRemoveArrayItem = (basePath: string, index: number) => {
    onChange(removeArrayIndexAndReindex(values, basePath, index));
  };

  // Generate preview text for collapsed objects/arrays
  const getCollapsedPreview = (path: string): string => {
    const previews: string[] = [];
    let count = 0;
    const maxPreview = 3;
    
    // Get all child values that start with this path
    for (const item of values) {
      if (item.path.startsWith(path + '.')) {
        const relPath = item.path.slice(path.length + 1);
        // Skip nested objects/arrays for preview
        if (relPath.includes('.') || relPath.includes('[')) continue;
        
        const key = relPath.split(/[.[\]]/)[0];
        const val = typeof item.value === 'string' ? item.value.trim() : String(item.value || '');
        if (val && count < maxPreview) {
          previews.push(`${key}: ${val.length > 20 ? val.slice(0, 20) + '...' : val}`);
          count++;
        }
      }
    }
    
    if (previews.length === 0) return '';
    if (previews.length === 1) return previews[0];
    return previews.join(', ');
  };

  // Calculate fill count for collapsed objects/arrays
  const getFillCount = (path: string): { filled: number; total: number } => {
    const childFields = new Set<string>();
    const filledFields = new Set<string>();
    
    for (const item of values) {
      if (!item.path.startsWith(path)) continue;
      
      const relPath = item.path.slice(path.length);
      if (!relPath) continue;
      
      // Extract direct child field (before next dot or bracket)
      const match = relPath.match(/^[.[]?([^.[\]]+)/);
      if (match) {
        const childKey = match[1];
        childFields.add(childKey);
        
        // Check if this field has a value
        const val = typeof item.value === 'string' ? item.value.trim() : item.value;
        if (val !== null && val !== undefined && val !== '') {
          filledFields.add(childKey);
        }
      }
    }
    
    return { filled: filledFields.size, total: childFields.size };
  };

  const removeBodyPrefixDeep = (prefix: string): BodyField[] => {
    const next: BodyField[] = [];
    for (const b of values || []) {
      const p = b?.path || '';
      if (!p) continue;
      if (p === prefix) continue;
      if (p.startsWith(prefix + '.')) continue;
      if (p.startsWith(prefix + '[')) continue;
      next.push(b);
    }
    return next;
  };

  const handleRemoveMapEntry = (mapBasePath: string, mapKey: string) => {
    const prefix = `${mapBasePath}.${mapKey}`;
    onChange(removeBodyPrefixDeep(prefix));
  };

  const handleOneofChange = (groupId: string, option: { key: string; path: string }, allOptions: Array<{ key: string; path: string }>) => {
    const prevKey = oneofSelections[groupId];
    if (!prevKey || prevKey === option.key) {
      setOneofSelections((m) => ({ ...m, [groupId]: option.key }));
      return;
    }
    const prevPath = allOptions.find((o) => o.key === prevKey)?.path;
    if (!prevPath) {
      setOneofSelections((m) => ({ ...m, [groupId]: option.key }));
      return;
    }
    const hadAny = (values || []).some((b) => {
      const p = b?.path || '';
      return p === prevPath || p.startsWith(prevPath + '.') || p.startsWith(prevPath + '[');
    });
    if (hadAny) {
      const ok = window.confirm(`Switching oneof will clear "${prevKey}". Continue?`);
      if (!ok) return;
      onChange(removeBodyPrefixDeep(prevPath));
    }
    setOneofSelections((m) => ({ ...m, [groupId]: option.key }));
  };

  const renderIndentGuides = (depth: number, oneof?: boolean, isRootLevelField?: boolean) => {
    // Root-level fields (depth 0) should be indented by one level
    // Root open/close braces (depth 0) should not be indented
    // Nested items (depth > 0) should be indented by depth + 1 to account for root level indentation
    let indentDepth: number;
    if (isRootLevelField && depth === 0) {
      // Root-level fields get 1 level of indentation
      indentDepth = 1;
    } else if (depth > 0) {
      // Nested items get depth + 1 to account for root level indentation
      indentDepth = depth + 1;
    } else {
      // Root open/close braces (depth 0, not a field) get no indentation
      indentDepth = 0;
    }
    if (indentDepth <= 0) return null;
    const guides = Array.from({ length: indentDepth });
    return (
      <div className="flex items-stretch self-stretch">
        {guides.map((_, i) => (
          <div
            key={i}
            className={cn(
              'w-7 border-l',
              oneof ? 'border-json-oneof/40' : 'border-json-brace/40',
              'hover:border-accent/60 transition-colors',
            )}
          />
        ))}
      </div>
    );
  };

  const handleFillSampleClick = () => {
    if (values.length > 0) {
      const ok = window.confirm('Replace current body with realistic sample values?');
      if (!ok) return;
    }
    trackBodyEditorInteraction('fill_sample', values.length, true);
    onChange(buildRealisticSampleBody(fields, schema, schemaCache, { currentBody: values }));
  };

  const handleClearAllClick = () => {
    if (values.length > 0) {
      const ok = window.confirm('Clear all request body fields?');
      if (!ok) return;
    }
    trackBodyEditorInteraction('clear_all', 0, true);
    onChange(clearBodyValues());
    setOneofSelections({});
    setPendingMapKey(null);
    setCollapsedPaths(new Set());
    setFocusPath(null);
    setFocused(null);
    setFlashLineId(null);
  };

  /* Toolbar: right-aligned — search (expandable) + sample actions + view toggles */
  const toolbarContent = (
    <div className="w-full h-full flex items-center justify-end">
      <div className="flex items-center gap-1.5 pointer-events-auto pr-8">
        {/* Search: icon button; expands left to show input on click or Cmd+F */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {requestSearchExpanded && (
            <input
              ref={searchRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search request..."
              className="min-w-[120px] max-w-[220px] w-52 pl-2 pr-2 py-1.5 text-xs bg-card border border-border rounded focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent"
              aria-label="Search request body"
            />
          )}
          <Tooltip content={requestSearchExpanded ? 'Close search' : `Search request (${shortcutMod}F)`}>
            <button
              type="button"
              onClick={() => setRequestSearchExpanded((v) => !v)}
              className={cn(
                'p-1.5 border rounded transition-colors flex-shrink-0',
                requestSearchExpanded ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
              )}
              aria-label={requestSearchExpanded ? 'Close search' : 'Search request'}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <Tooltip content="Fill with realistic sample values">
            <button
              type="button"
              onClick={handleFillSampleClick}
              className="text-xs rounded-md border px-2 py-1.5 transition-colors bg-bg/20 border-border text-muted hover:text-fg"
              aria-label="Fill sample"
            >
              Fill sample
            </button>
          </Tooltip>
          <Tooltip content="Clear all request body fields">
            <button
              type="button"
              onClick={handleClearAllClick}
              className="text-xs rounded-md border px-2 py-1.5 transition-colors bg-bg/20 border-border text-muted hover:text-danger-fg"
              aria-label="Clear all"
            >
              Clear all
            </button>
          </Tooltip>
        </div>
        <Tooltip content="Filled only">
          <button
            type="button"
            onClick={() => setFilledOnly((v) => !v)}
            className={cn(
              'text-xs rounded-md border px-2 py-1.5 transition-colors',
              filledOnly ? 'bg-accent/10 border-accent/30 text-accent' : 'bg-bg/20 border-border text-muted hover:text-fg',
            )}
            aria-pressed={filledOnly}
          >
            Filled only
          </button>
        </Tooltip>

        <Tooltip content="Toggle types">
          <button
            type="button"
            onClick={() => setShowTypes((v) => !v)}
            className={cn(
              'text-xs rounded-md border px-2 py-1.5 transition-colors',
              showTypes ? 'bg-accent/10 border-accent/30 text-accent' : 'bg-bg/20 border-border text-muted hover:text-fg',
            )}
            aria-pressed={showTypes}
          >
            Types
          </button>
        </Tooltip>

        <Tooltip content="Toggle minimap">
          <button
            type="button"
            onClick={() => setShowMinimap((v) => !v)}
            className={cn(
              'text-xs rounded-md border px-2 py-1.5 transition-colors',
              showMinimap ? 'bg-accent/10 border-accent/30 text-accent' : 'bg-bg/20 border-border text-muted hover:text-fg',
            )}
            aria-pressed={showMinimap}
          >
            Map
          </button>
        </Tooltip>
        {toolbarExtraRight ? <div className="ml-5 flex-shrink-0">{toolbarExtraRight}</div> : null}
      </div>
    </div>
  );

  const toolbarPortalTarget = toolbarPortalRef?.current;

  const usePortal = !!toolbarPortalTarget;

  return (
    <div className={cn(
      'overflow-hidden flex flex-col min-h-0 h-full',
      !usePortal && 'rounded-md border border-border bg-card',
    )}>
      {/* Toolbar: render via portal if target provided, otherwise inline */}
      {toolbarPortalTarget ? (
        createPortal(toolbarContent, toolbarPortalTarget)
      ) : (
        <div className="flex items-center gap-3 px-3 py-2 border-b border-border bg-card">
          {toolbarContent}
        </div>
      )}

      {/* Editor */}
      <div className="flex flex-1 min-h-0">
        <div ref={editorScrollRef} className="flex-1 min-w-0 min-h-0 overflow-y-auto scrollbar-none">
          <div className="font-mono text-sm leading-8 py-1">
            {displayLines.map((line) => {
              const ln = lineNumbers.get(line.id) ?? 0;
              
              // Only show line numbers for lines with actual content (fields, arrays, objects with content)
              const isStructuralLine = line.kind === 'rootOpen' || line.kind === 'rootClose' || line.kind === 'objectClose' || line.kind === 'arrayClose';
              const showLineNumber = !isStructuralLine;
              
              // Helper to get key column width for a field line
              const getKeyColumnWidth = (fieldPath: string): number | undefined => {
                const parentPath = getParentPath(fieldPath);
                return keyColumnWidths.get(parentPath);
              };

              const gutter = (
                <div className="w-[60px] shrink-0 flex items-center justify-end gap-2 pr-3 text-xs select-none">
                  {showLineNumber && <span className="text-json-subtle/70">{ln}</span>}
                </div>
              );

              if (line.kind === 'rootOpen' || line.kind === 'rootClose') {
                return (
                  <div
                    key={line.id}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    <div className="flex items-center gap-2 min-w-0">
                      {line.kind === 'rootOpen' && protoMessage && (
                        <span className="text-json-subtle/60 font-mono text-xs truncate" title={protoMessage}>
                          {protoMessage}
                        </span>
                      )}
                      <span className="text-json-brace">{line.kind === 'rootOpen' ? '{' : '}'}</span>
                    </div>
                  </div>
                );
              }

              if (line.kind === 'oneofSelector') {
                // Build a map of field numbers for oneof options
                const oneofFieldNumbers = new Map<string, number>();
                for (const opt of line.options) {
                  const field = fields.find((f) => (f.path || f.name) === opt.path);
                  if (field && Number.isFinite(field.number) && field.number > 0) {
                    oneofFieldNumbers.set(opt.key, field.number);
                  }
                }

                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    <div className="w-[60px] shrink-0 flex items-center justify-end gap-2 pr-3 text-xs select-none">
                      <button
                        type="button"
                        onClick={() => handleToggleCollapsed(`${line.parentPath}.__oneof__.${line.oneofName}`)}
                        className="w-5 h-5 rounded text-json-oneof/70 hover:text-json-oneof hover:bg-json-row-hover transition-colors"
                        aria-label={line.collapsed ? 'Expand oneof' : 'Collapse oneof'}
                      >
                        {line.collapsed ? '▶' : '▼'}
                      </button>
                      <span className="text-json-subtle/70">{ln}</span>
                    </div>
                    {renderIndentGuides(line.depth, true, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-json-oneof select-none">⚡</span>
                      {(() => {
                        const keyWidth = keyColumnWidths.get(line.parentPath);
                        return (
                          <span
                            className="text-json-key truncate shrink-0"
                            style={keyWidth ? { width: `${keyWidth}px`, display: 'inline-block' } : undefined}
                          >
                            "{line.oneofName}"
                          </span>
                        );
                      })()}
                      <span className="text-json-brace shrink-0">:</span>
                      <div
                        className="min-w-[160px] max-w-[320px] w-full relative"
                        onFocusCapture={() => {
                          setFocused({ kind: 'oneofSelector', lineId: line.id, depth: line.depth, parentPath: line.parentPath, oneofName: line.oneofName });
                          setCursorCol(1);
                        }}
                        data-jsonskin-focus="true"
                      >
                        <div className="absolute left-2 top-1/2 -translate-y-1/2 z-20 pointer-events-none text-json-oneof text-sm">
                          ◆
                        </div>
                        <div className="absolute inset-0 rounded-md bg-gradient-to-r from-json-oneof-bg-from/10 to-json-oneof-bg-to/10 border border-json-oneof/30 pointer-events-none" />
                        <Dropdown
                          options={line.options.map((o) => ({ label: o.key, value: o.key }))}
                          value={line.selectedKey || ''}
                          onChange={(val) => {
                            const next = line.options.find((o) => o.key === val);
                            if (!next) return;
                            handleOneofChange(line.groupId, next, line.options);
                          }}
                          placeholder="Select…"
                          className="w-full relative z-10"
                          labelClassName={cn('font-mono text-sm pl-5', 'text-json-oneof')}
                          buttonClassName="bg-transparent border-transparent"
                          chevronClassName="text-json-oneof/60"
                          renderItem={(opt, onSelect) => {
                            const fieldNum = oneofFieldNumbers.get(opt.value);
                            const num = fieldNum ? `= ${fieldNum}` : '';
                            return (
                              <button
                                type="button"
                                onClick={onSelect}
                                className={cn(
                                  'w-full px-3 py-2 text-left transition-colors duration-100',
                                  'hover:bg-accent/10',
                                  line.selectedKey === opt.value && 'bg-accent/10 font-medium',
                                )}
                              >
                                <div className="flex items-center justify-between gap-3 min-w-0">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <span className="min-w-0">{opt.label}</span>
                                  </div>
                                  {num && <span className="text-xs text-json-subtle/70 font-mono shrink-0">{num}</span>}
                                </div>
                              </button>
                            );
                          }}
                        />
                      </div>
                    </div>
                    {showTypes && (
                      <div className="shrink-0 pl-3 pr-3">
                        <span className="text-xs px-1.5 py-0.5 rounded bg-json-oneof/20 text-json-oneof border border-json-oneof/30">
                          oneof
                        </span>
                      </div>
                    )}
                  </div>
                );
              }

              if (line.kind === 'objectOpen') {
                const isCollapsed = collapsedPaths.has(line.path);
                const preview = isCollapsed ? getCollapsedPreview(line.path) : '';
                const fillCount = isCollapsed ? getFillCount(line.path) : null;
                const mapEntry = getDirectMapEntry(line.path);
                
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors group',
                      flashLineId === line.id && 'bg-accent/10',
                      isCollapsed && 'bg-bg/30',
                    )}
                  >
                    <div className="w-[60px] shrink-0 flex items-center justify-end gap-1 pr-3 text-xs select-none">
                      <button
                        type="button"
                        onClick={() => handleToggleCollapsed(line.path)}
                        className="w-5 h-5 rounded text-json-subtle/70 hover:text-accent hover:bg-json-row-hover transition-colors"
                        aria-label={isCollapsed ? 'Expand section' : 'Collapse section'}
                      >
                        {isCollapsed ? '▶' : '▼'}
                      </button>
                      <span className="text-json-subtle/70">{ln}</span>
                    </div>
                    {renderIndentGuides(line.depth, line.oneof, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onDoubleClick={() => handleDoubleClickFocus(line.path)}
                        className={cn(
                          'text-left truncate',
                          'text-json-key',
                        )}
                        aria-label={`Focus ${line.key}`}
                      >
                        "{line.key}"
                      </button>
                      <span className="text-json-brace">:</span>
                      <button
                        type="button"
                        onClick={() => handleToggleCollapsed(line.path)}
                        className="text-json-brace hover:text-json-subtle transition-colors"
                        aria-label={isCollapsed ? 'Expand object' : 'Collapse object'}
                      >
                        {'{'}
                      </button>
                      {isCollapsed && preview && (
                        <>
                          <span className="text-json-subtle/70 text-xs italic truncate max-w-md">
                            {preview}
                          </span>
                          <span className="text-json-brace">{'}'}</span>
                        </>
                      )}
                      {isCollapsed && fillCount && fillCount.total > 0 && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-accent/10 text-accent border border-accent/20">
                          {fillCount.filled}/{fillCount.total}
                        </span>
                      )}
                    </div>
                    {mapEntry && (
                      <div className="shrink-0 pr-3">
                        <button
                          type="button"
                          onClick={() => handleRemoveMapEntry(mapEntry.mapBasePath, mapEntry.mapKey)}
                          className="opacity-0 group-hover:opacity-100 text-json-subtle/70 hover:text-danger-fg hover:bg-danger/10 rounded px-2 py-1 transition-colors"
                          aria-label={`Remove map entry ${mapEntry.mapKey}`}
                        >
                          ×
                        </button>
                      </div>
                    )}
                    {showTypes && (
                      <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80">
                        {line.typeHint || ''}
                      </div>
                    )}
                  </div>
                );
              }

              if (line.kind === 'objectClose') {
                // Closing braces should align with their opening braces
                // Opening braces use: renderIndentGuides(line.depth, line.oneof, line.depth === 0)
                // So closing braces should use the same logic to match
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth, false, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-json-brace">{'}'}</span>
                    </div>
                    {showTypes && <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80" />}
                  </div>
                );
              }

              if (line.kind === 'arrayOpen') {
                const isCollapsed = collapsedPaths.has(line.path);
                const preview = isCollapsed ? getCollapsedPreview(line.path) : '';
                const fillCount = isCollapsed ? getFillCount(line.path) : null;
                
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                      isCollapsed && 'bg-bg/30',
                    )}
                  >
                    <div className="w-[60px] shrink-0 flex items-center justify-end gap-1 pr-3 text-xs select-none">
                      <button
                        type="button"
                        onClick={() => handleToggleCollapsed(line.path)}
                        className="w-5 h-5 rounded text-json-subtle/70 hover:text-accent hover:bg-json-row-hover transition-colors"
                        aria-label={isCollapsed ? 'Expand array' : 'Collapse array'}
                      >
                        {isCollapsed ? '▶' : '▼'}
                      </button>
                      <span className="text-json-subtle/70">{ln}</span>
                    </div>
                    {renderIndentGuides(line.depth, line.oneof, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onDoubleClick={() => handleDoubleClickFocus(line.path)}
                        className={cn(
                          'text-left truncate',
                          'text-json-key',
                        )}
                        aria-label={`Focus ${line.key}`}
                      >
                        "{line.key}"
                      </button>
                      <span className="text-json-brace">:</span>
                      <button
                        type="button"
                        onClick={() => handleToggleCollapsed(line.path)}
                        className="text-json-brace hover:text-json-subtle transition-colors"
                        aria-label={isCollapsed ? 'Expand array bracket' : 'Collapse array bracket'}
                      >
                        {'['}
                      </button>
                      {isCollapsed && preview && (
                        <>
                          <span className="text-json-subtle/70 text-xs italic truncate max-w-md">
                            {preview}
                          </span>
                          <span className="text-json-brace">{']'}</span>
                        </>
                      )}
                      {isCollapsed && fillCount && fillCount.total > 0 && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-accent/10 text-accent border border-accent/20">
                          {fillCount.filled}/{fillCount.total}
                        </span>
                      )}
                    </div>
                    {showTypes && (
                      <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80">
                        {line.typeHint || ''}
                      </div>
                    )}
                  </div>
                );
              }

              if (line.kind === 'arrayClose') {
                // Closing brackets should align with their opening brackets
                // Opening brackets use: renderIndentGuides(line.depth, line.oneof, line.depth === 0)
                // So closing brackets should use the same logic to match
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth, false, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-json-brace">]</span>
                    </div>
                    {showTypes && <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80" />}
                  </div>
                );
              }

              if (line.kind === 'addArrayItem') {
                // Best-effort: detect message arrays by checking if any field has message=true and repeated at basePath
                const selfField = fields.find((f) => (f.path || f.name) === line.basePath && f.repeated);
                const isMessageArray = !!(selfField && (selfField.message || selfField.messageType));
                const isPendingKeyInput = line.isMap && pendingMapKey?.basePath === line.basePath;
                const mapValueKind = line.mapValueKind === 'object' ? 'object' as const : 'scalar' as const;
                const mapKeyType = line.mapKeyType || 'string';
                const normalizedKeyType = mapKeyType.toLowerCase().replace(/^type_/, '');
                const isBoolKey = normalizedKeyType === 'bool';

                if (isPendingKeyInput && pendingMapKey) {
                  return (
                    <div
                      key={line.id}
                      ref={(el) => {
                        lineElByIdRef.current.set(line.id, el);
                      }}
                      className={cn(
                        'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                        flashLineId === line.id && 'bg-accent/10',
                      )}
                    >
                      {gutter}
                      {renderIndentGuides(line.depth)}
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {isBoolKey ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-json-subtle">Key:</span>
                            <div className="inline-flex overflow-hidden rounded-md border border-accent/30 bg-bg/20">
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingMapKey({ ...pendingMapKey, value: 'false', error: undefined });
                                }}
                                className={cn(
                                  'px-3 py-1 text-xs transition-colors',
                                  pendingMapKey.value === 'false' ? 'bg-accent text-accent-contrast' : 'text-json-subtle hover:text-fg',
                                )}
                              >
                                false
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPendingMapKey({ ...pendingMapKey, value: 'true', error: undefined });
                                }}
                                className={cn(
                                  'px-3 py-1 text-xs transition-colors',
                                  pendingMapKey.value === 'true' ? 'bg-accent text-accent-contrast' : 'text-json-subtle hover:text-fg',
                                )}
                              >
                                true
                              </button>
                            </div>
                          </div>
                        ) : (
                          <input
                            ref={pendingMapKeyInputRef}
                            value={pendingMapKey.value}
                            onChange={(e) => setPendingMapKey({ ...pendingMapKey, value: e.target.value, error: undefined })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleConfirmMapKey(line.basePath, mapValueKind, mapKeyType);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setPendingMapKey(null);
                              }
                            }}
                            placeholder={isIntegerKeyType(mapKeyType) ? 'Enter integer key...' : 'Enter key...'}
                            className={cn(
                              'w-[160px] max-w-[200px] rounded-md px-2.5 py-1 font-mono text-sm',
                              'bg-json-input-bg border border-json-input-border',
                              'focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent focus:bg-json-input-bg-focus',
                              'text-json-key',
                              pendingMapKey.error && 'border-danger/60 bg-danger/10',
                            )}
                            autoFocus
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => handleConfirmMapKey(line.basePath, mapValueKind, mapKeyType)}
                          className="p-1 rounded text-accent hover:bg-accent/10 transition-colors"
                          aria-label="Confirm key"
                          title="Add entry"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingMapKey(null)}
                          className="p-1 rounded text-json-subtle hover:text-fg hover:bg-json-row-hover transition-colors"
                          aria-label="Cancel"
                          title="Cancel"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                        {pendingMapKey.error && (
                          <span className="text-xs text-danger-fg">{pendingMapKey.error}</span>
                        )}
                      </div>
                      {showTypes && <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80" />}
                    </div>
                  );
                }

                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (line.isMap) {
                            setPendingMapKey({
                              basePath: line.basePath,
                              value: '',
                              keyType: mapKeyType,
                            });
                            return;
                          }
                          handleAddArrayItem(line.basePath, isMessageArray);
                        }}
                        className="text-xs rounded-md border border-accent/30 text-accent px-2 py-1 hover:bg-accent/10 transition-colors"
                      >
                        + Add item
                      </button>
                    </div>
                    {showTypes && <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80" />}
                  </div>
                );
              }

              if (line.kind === 'arrayItemObjectOpen') {
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors group',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {(() => {
                        // Array item object open: align index within array scope
                        const keyWidth = keyColumnWidths.get(line.basePath);
                        return (
                          <span
                            className="text-json-subtle/80 shrink-0"
                            style={keyWidth ? { width: `${keyWidth}px`, display: 'inline-block' } : undefined}
                          >
                            [{line.index}]
                          </span>
                        );
                      })()}
                      <span className="text-json-brace shrink-0">{'{'}</span>
                    </div>
                    <div className="shrink-0 pr-3">
                      <button
                        type="button"
                        onClick={() => handleRemoveArrayItem(line.basePath, line.index)}
                        className="opacity-0 group-hover:opacity-100 text-json-subtle/70 hover:text-danger-fg hover:bg-danger/10 rounded px-2 py-1 transition-colors"
                        aria-label={`Remove item ${line.index}`}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              }

              if (line.kind === 'arrayItemObjectClose') {
                // Closing braces for array item objects should align with their opening braces
                // Array item objects are always nested (depth > 0), so they use depth + 1 logic
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth, false, false)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-json-brace">{'}'}</span>
                    </div>
                    {showTypes && <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80" />}
                  </div>
                );
              }

              if (line.kind === 'arrayItemScalar') {
                const v = valueMap[line.path] ?? '';
                const hasValue = v.trim().length > 0;
                const inputTextColor =
                  line.primitiveType === 'number'
                    ? 'text-json-number'
                    : line.primitiveType === 'bool'
                      ? 'text-json-number'
                      : 'text-json-string';
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors group',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth, false, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {(() => {
                        // For array items, align within the array scope (basePath is the array path)
                        const keyWidth = keyColumnWidths.get(line.basePath);
                        return (
                          <span
                            className="text-json-subtle/80 shrink-0"
                            style={keyWidth ? { width: `${keyWidth}px`, display: 'inline-block' } : undefined}
                          >
                            [{line.index}]
                          </span>
                        );
                      })()}
                      <input
                        value={v}
                        onChange={(e) => handleSetValue(line.path, e.target.value)}
                        onFocus={(e) => {
                          setFocused({ kind: 'arrayItemScalar', lineId: line.id, depth: line.depth, basePath: line.basePath, index: line.index, path: line.path });
                          const el = e.currentTarget;
                          const col = typeof el.selectionStart === 'number' ? el.selectionStart + 1 : 1;
                          setCursorCol(col);
                        }}
                        onKeyUp={(e) => {
                          const el = e.currentTarget;
                          const col = typeof el.selectionStart === 'number' ? el.selectionStart + 1 : 1;
                          setCursorCol(col);
                        }}
                        placeholder={hasValue ? '' : 'Enter value...'}
                        className={cn(
                          'w-[200px] max-w-[280px] min-w-[120px] rounded-md px-3 py-1.5 font-mono text-sm',
                          'bg-json-input-bg border border-json-input-border hover:border-json-input-border',
                          'focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent focus:bg-json-input-bg-focus',
                          inputTextColor,
                          hasValue && 'bg-json-filled-bg/8 border-json-filled-border/30',
                        )}
                        aria-label={`${line.basePath} index ${line.index}`}
                        data-jsonskin-focus="true"
                      />
                    </div>
                    <div className="shrink-0 pr-3">
                      <button
                        type="button"
                        onClick={() => handleRemoveArrayItem(line.basePath, line.index)}
                        className="opacity-0 group-hover:opacity-100 text-json-subtle/70 hover:text-danger-fg hover:bg-danger/10 rounded px-2 py-1 transition-colors"
                        aria-label={`Remove item ${line.index}`}
                      >
                        ×
                      </button>
                    </div>
                    {showTypes && (
                      <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80">{line.typeHint || ''}</div>
                    )}
                  </div>
                );
              }

              // field line
              if (line.kind === 'field') {
                const v = valueMap[line.path] ?? '';
                const hasValue = v.trim().length > 0;
                const prim = line.primitiveType;
                const oneof = line.oneof;
                const isRequired = requiredByPath.get(line.path) === true;
                const hasError = isRequired && !v.trim();
                const isDeprecated = deprecatedByPath.get(line.path) === true;
                const mapEntry = getDirectMapEntry(line.path);
                const mapEntryRemoveButton = mapEntry ? (
                  <div className="shrink-0 pr-3">
                    <button
                      type="button"
                      onClick={() => handleRemoveMapEntry(mapEntry.mapBasePath, mapEntry.mapKey)}
                      className="opacity-0 group-hover:opacity-100 text-json-subtle/70 hover:text-danger-fg hover:bg-danger/10 rounded px-2 py-1 transition-colors"
                      aria-label={`Remove map entry ${mapEntry.mapKey}`}
                    >
                      ×
                    </button>
                  </div>
                ) : null;

                const deprecatedBadge = isDeprecated ? (
                  <span
                    className="inline-flex items-center gap-1 rounded border border-warning/20 bg-warning/15 px-1.5 py-0.5 text-[9px] font-medium text-warning-fg leading-none"
                    title="Deprecated"
                  >
                    <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                    DEPRECATED
                  </span>
                ) : null;

                if (prim === 'bool') {
                  const activeTrue = v === 'true';
                  const activeFalse = v === 'false' || v === '';
                  return (
                    <div
                      key={line.id}
                      ref={(el) => {
                        lineElByIdRef.current.set(line.id, el);
                      }}
                      className={cn(
                        'flex items-center min-h-10 hover:bg-json-row-hover transition-colors group',
                        hasError && 'bg-danger/10',
                        flashLineId === line.id && 'bg-accent/10',
                      )}
                    >
                      {gutter}
                      {renderIndentGuides(line.depth, oneof, line.depth === 0)}
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {(() => {
                          const keyWidth = getKeyColumnWidth(line.path);
                          return (
                            <span
                              className={cn(
                                'text-json-key truncate shrink-0',
                                isDeprecated && 'line-through opacity-60',
                              )}
                              style={keyWidth ? { width: `${keyWidth}px`, display: 'inline-block' } : undefined}
                            >
                              "{line.key}"
                            </span>
                          );
                        })()}
                        <span className="text-json-brace shrink-0">:</span>
                        <div
                          className={cn(
                            'inline-flex overflow-hidden rounded-md border border-border bg-bg/20',
                            isDeprecated && 'opacity-60',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => handleSetValue(line.path, 'false')}
                            className={cn(
                              'px-3 py-1 text-xs transition-colors',
                              activeFalse ? 'bg-accent text-accent-contrast' : 'text-json-subtle hover:text-fg',
                            )}
                            aria-pressed={!activeTrue}
                            onFocus={() => {
                              setFocused({ kind: 'field', lineId: line.id, depth: line.depth, path: line.path });
                              setCursorCol(1);
                            }}
                            data-jsonskin-focus="true"
                          >
                            false
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetValue(line.path, 'true')}
                            onMouseDown={(e) => {
                              // Keep focus on the primary tab stop (false button) to avoid 2-tabstops per bool field.
                              e.preventDefault();
                            }}
                            className={cn(
                              'px-3 py-1 text-xs transition-colors',
                              activeTrue ? 'bg-accent text-accent-contrast' : 'text-json-subtle hover:text-fg',
                            )}
                            aria-pressed={activeTrue}
                            tabIndex={-1}
                          >
                            true
                          </button>
                        </div>
                        {deprecatedBadge}
                      </div>
                      {mapEntryRemoveButton}
                      {showTypes && (
                        <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80">
                          {line.typeHint || ''}
                          {isRequired && <span className="text-danger-fg font-bold"> •</span>}
                        </div>
                      )}
                    </div>
                  );
                }

                // enum: native select for MVP
                if (prim === 'enum') {
                  const mf = fields.find((f) => (f.path || f.name) === line.path);
                  // Try to find schema field by name (schema only has top-level fields)
                  const schemaField = schemaFieldByName.get(line.key);
                  const schemaEnumMeta = schemaField?.enum;
                  const schemaMetaValues = schemaEnumMeta?.values || [];
                  
                  // Build metaByName from schema (for top-level fields) or from fields API (for nested fields)
                  let metaByName = new Map<string, { name: string; number: number; deprecated?: boolean }>(schemaMetaValues.map((mv: { name: string; number: number; deprecated?: boolean }) => [mv.name, mv]));
                  
                  // Check if fields API provides enum metadata (new format: array of objects)
                  const fieldsEnumValues = mf?.enumValues;
                  if (fieldsEnumValues && Array.isArray(fieldsEnumValues) && fieldsEnumValues.length > 0) {
                    // Check if first element is an object (new format) or string (old format)
                    const firstVal = fieldsEnumValues[0];
                    if (typeof firstVal === 'object' && firstVal !== null && 'name' in firstVal && 'number' in firstVal) {
                      // New format: array of EnumValueMeta objects
                      const enumValuesMeta = fieldsEnumValues as Array<{ name: string; number: number; deprecated?: boolean }>;
                      metaByName = new Map<string, { name: string; number: number; deprecated?: boolean }>(
                        enumValuesMeta.map((mv) => [mv.name, mv])
                      );
                    }
                  }

                  // Get option names from metaByName or fallback to enumValuesNames/enumValues
                  const optionNames: string[] = metaByName.size > 0 
                    ? Array.from(metaByName.keys())
                    : (mf?.enumValuesNames as string[] | undefined) || 
                      (Array.isArray(fieldsEnumValues) && typeof fieldsEnumValues[0] === 'string' 
                        ? (fieldsEnumValues as string[])
                        : []);
                  
                  const current = (v && optionNames.includes(v)) ? v : (optionNames[0] || '');
                  const typeLabel = schemaEnumMeta?.name || line.typeHint || '';

                  const dropdownOptions = optionNames.map((name) => ({ label: name, value: name }));
                  return (
                    <div
                      key={line.id}
                      ref={(el) => {
                        lineElByIdRef.current.set(line.id, el);
                      }}
                      className={cn(
                        'flex items-center min-h-10 hover:bg-json-row-hover transition-colors group',
                        hasError && 'bg-danger/10',
                        flashLineId === line.id && 'bg-accent/10',
                      )}
                    >
                      {gutter}
                      {renderIndentGuides(line.depth, oneof, line.depth === 0)}
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {(() => {
                          const keyWidth = getKeyColumnWidth(line.path);
                          return (
                            <span
                              className={cn(
                                'text-json-key truncate shrink-0',
                                isDeprecated && 'line-through opacity-60',
                              )}
                              style={keyWidth ? { width: `${keyWidth}px`, display: 'inline-block' } : undefined}
                            >
                              "{line.key}"
                            </span>
                          );
                        })()}
                        <span className="text-json-brace shrink-0">:</span>
                        <div
                          className={cn('min-w-[160px] max-w-[320px] font-mono text-sm', isDeprecated && 'opacity-60')}
                          onFocusCapture={() => {
                            setFocused({ kind: 'field', lineId: line.id, depth: line.depth, path: line.path });
                            setCursorCol(1);
                          }}
                          data-jsonskin-focus="true"
                        >
                          <Dropdown
                            options={dropdownOptions}
                            value={current}
                            onChange={(val) => handleSetValue(line.path, val)}
                            placeholder="Select…"
                            className="w-full"
                            labelClassName={cn('font-mono text-sm', hasValue ? 'text-json-string' : 'text-muted')}
                            renderItem={(opt, onSelect) => {
                              const mv = metaByName.get(opt.value);
                              const isOptDeprecated = !!mv?.deprecated;
                              const num = mv ? `= ${mv.number}` : '';
                              return (
                                <button
                                  type="button"
                                  onClick={onSelect}
                                  className={cn(
                                    'w-full px-3 py-2 text-left transition-colors duration-100',
                                    'hover:bg-accent/10',
                                    current === opt.value && 'bg-accent/10 font-medium',
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-3 min-w-0">
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <span
                                        className={cn(
                                          'min-w-0',
                                          isOptDeprecated && 'line-through text-warning-fg opacity-70',
                                        )}
                                      >
                                        {opt.label}
                                      </span>
                                      {isOptDeprecated && (
                                        <AlertTriangle className="h-3 w-3 text-warning-fg shrink-0" aria-hidden="true" />
                                      )}
                                    </div>
                                    {num && <span className="text-xs text-json-subtle/70 font-mono shrink-0">{num}</span>}
                                  </div>
                                </button>
                              );
                            }}
                          />
                        </div>
                        {deprecatedBadge}
                      </div>
                      {mapEntryRemoveButton}
                      {showTypes && (
                        <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80">
                          {typeLabel}
                          {isRequired && <span className="text-danger-fg font-bold"> •</span>}
                        </div>
                      )}
                    </div>
                  );
                }

                const inputTextColor = prim === 'number' ? 'text-json-number' : 'text-json-string';
                return (
                  <div
                    key={line.id}
                    ref={(el) => {
                      lineElByIdRef.current.set(line.id, el);
                    }}
                    className={cn(
                      'flex items-center min-h-10 hover:bg-json-row-hover transition-colors group',
                      hasError && 'bg-danger/10',
                      flashLineId === line.id && 'bg-accent/10',
                    )}
                  >
                    {gutter}
                    {renderIndentGuides(line.depth, oneof, line.depth === 0)}
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {(() => {
                        const keyWidth = getKeyColumnWidth(line.path);
                        return (
                          <span
                            className={cn(
                              'text-json-key truncate shrink-0',
                              isDeprecated && 'line-through opacity-60',
                            )}
                            style={keyWidth ? { width: `${keyWidth}px`, display: 'inline-block' } : undefined}
                          >
                            "{line.key}"
                          </span>
                        );
                      })()}
                      <span className="text-json-brace shrink-0">:</span>
                      <input
                        value={v}
                        onChange={(e) => handleSetValue(line.path, e.target.value)}
                        onFocus={(e) => {
                          setFocused({ kind: 'field', lineId: line.id, depth: line.depth, path: line.path });
                          const el = e.currentTarget;
                          const col = typeof el.selectionStart === 'number' ? el.selectionStart + 1 : 1;
                          setCursorCol(col);
                        }}
                        onKeyUp={(e) => {
                          const el = e.currentTarget;
                          const col = typeof el.selectionStart === 'number' ? el.selectionStart + 1 : 1;
                          setCursorCol(col);
                        }}
                        placeholder={hasValue ? '' : 'Enter value...'}
                        className={cn(
                          'w-[200px] max-w-[280px] min-w-[120px] rounded-md px-3 py-1.5 font-mono text-sm',
                          'bg-json-input-bg border border-json-input-border hover:border-json-input-border',
                          'focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent focus:bg-json-input-bg-focus',
                          inputTextColor,
                          isDeprecated && 'opacity-60',
                          hasValue && 'bg-json-filled-bg/8 border-json-filled-border/30',
                          hasError && 'border-danger/60 bg-danger/10',
                        )}
                        aria-label={line.key}
                        data-jsonskin-focus="true"
                      />
                      {deprecatedBadge}
                    </div>
                    {mapEntryRemoveButton}
                    {showTypes && (
                      <div className="shrink-0 pl-3 pr-3 text-xs text-json-subtle/80">
                        {line.typeHint || ''}
                        {isRequired && <span className="text-danger-fg font-bold"> •</span>}
                      </div>
                    )}
                  </div>
                );
              }

              // Should not happen
              return null;
            })}
          </div>
        </div>

        {/* Minimap */}
        {showMinimap && (
          <div className="w-8 shrink-0 border-l border-border/50 bg-card flex flex-col min-h-0">
            <div ref={minimapContentRef} className="relative px-1 py-2 flex-1 min-h-0 overflow-hidden">
              <div
                className="absolute left-0.5 right-0.5 rounded border border-accent/30 bg-accent/8 pointer-events-none z-10"
                style={{ top: minimapViewport.top + 8, height: minimapViewport.height }}
              />
              <div 
                ref={minimapLinesRef}
                className="absolute left-1 right-1 top-2 origin-top flex flex-col gap-1"
                style={{ transform: `scaleY(${minimapScale})` }}
              >
                {minimapLineMeta.map((m) => {
                  // Determine color based on field type using new minimap color tokens
                  let bgColor = '';
                  if (m.fieldType === 'error') {
                    bgColor = 'bg-danger/40'; // Red for errors
                  } else if (m.fieldType === 'deprecated') {
                    bgColor = 'bg-minimap-deprecated/40'; // Orange #fb923c
                  } else if (m.fieldType === 'enum') {
                    bgColor = 'bg-minimap-enum/40'; // Purple #c084fc
                  } else if (m.fieldType === 'string') {
                    bgColor = 'bg-minimap-string/40'; // Blue #22A7F2
                  } else if (m.fieldType === 'number') {
                    bgColor = 'bg-minimap-number/40'; // Cyan #7dd3fc
                  } else if (m.fieldType === 'bool') {
                    bgColor = 'bg-minimap-bool/40'; // Green #4ade80
                  } else if (m.fieldType === 'structural') {
                    bgColor = 'bg-minimap-structural/10'; // Very dim gray (hidden)
                  } else {
                    bgColor = 'bg-minimap-empty/40'; // Gray #3d3530
                  }

                  return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleMinimapJump(m.id)}
                    title={m.title || undefined}
                    className={cn(
                      'w-full rounded-sm transition-transform shrink-0',
                        m.collapsed ? 'h-1' : 'h-1',
                        bgColor,
                        m.fieldType !== 'structural' && 'hover:scale-y-125 hover:opacity-100',
                    )}
                    aria-label={`Jump to line ${m.ln || ''}`}
                  />
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Status bar */}
      <div className="flex items-center justify-between px-3 py-1.5 border-t border-border bg-card text-xs gap-2">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-2 text-muted">
            <span className={cn('w-2 h-2 rounded-full', errorCount > 0 ? 'bg-danger-fg' : 'bg-success-fg')} />
            <span>{errorCount > 0 ? `${errorCount} error${errorCount === 1 ? '' : 's'}` : 'No errors'}</span>
          </div>
          <div className="text-muted">
            <span className="text-fg font-semibold">{fillProgress.filled}</span>/{fillProgress.total} fields filled
          </div>
          <div className="text-muted">
            Ln <span className="text-fg font-semibold">{focused ? (lineNumbers.get(focused.lineId) ?? 0) : 0}</span>, Col{' '}
            <span className="text-fg font-semibold">{focused ? cursorCol : 0}</span>
          </div>
        </div>
        {footerRight != null ? <div className="flex items-center gap-2 flex-shrink-0 text-muted">{footerRight}</div> : null}
      </div>
    </div>
  );
});
JsonSkinBodyEditor.displayName = 'JsonSkinBodyEditor';

