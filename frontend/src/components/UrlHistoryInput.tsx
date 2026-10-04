import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { VariableAwareInput } from './VariableAwareInput';
import {
  buildUrlHistorySuggestions,
  getUrlHistoryDropdownEntries,
  type UrlHistoryEntry,
  type UrlHistorySeedCollection,
} from '../lib/urlHistory';
import type { RPCMethod } from '../lib/types';
import { buildGrpcMethodUrl, formatGrpcMethodLabel, getDefaultGrpcServerBase } from '../lib/grpcEndpoint';
import { shouldOpenUrlSuggestionsForInput } from '../lib/urlSuggestionsOpen';
import { VariableHighlightedText } from './VariableHighlightedText';

interface UrlHistoryInputProps {
  userKey: string;
  collections?: UrlHistorySeedCollection[];
  value: string;
  onChange: (value: string) => void;
  method: string;
  onMethodChange: (method: string) => void;
  variables?: Record<string, string>;
  placeholder?: string;
  containerClassName?: string;
  inputClassName?: string;
  showExplainButton?: boolean;
  collectionId?: string | null;
  grpcMethods?: RPCMethod[];
  onSelectCatalogMethod?: (fullMethod: string) => void;
}

function getMethodPillClass(method?: string): string {
  const m = (method || '').toUpperCase();
  if (m === 'GET') return 'bg-success/15 text-success-fg border border-success/15';
  if (m === 'POST') return 'bg-info/15 text-info-fg border border-info/15';
  if (m === 'PUT') return 'bg-warning/15 text-warning-fg border border-warning/15';
  if (m === 'PATCH') return 'bg-grpc/15 text-grpc-fg border border-grpc/40';
  if (m === 'DELETE') return 'bg-danger/15 text-danger-fg border border-danger/15';
  if (m === 'HEAD') return 'bg-grpc-server-stream/15 text-grpc-server-stream-fg border border-grpc-server-stream/40';
  if (m === 'OPTIONS') return 'bg-grpc-bidi/15 text-grpc-bidi-fg border border-grpc-bidi/40';
  return 'bg-card text-muted border border-border';
}

type DropdownRow =
  | { kind: 'history'; entry: UrlHistoryEntry }
  | { kind: 'grpc'; fullMethod: string; label: string; url: string };

export const UrlHistoryInput: React.FC<UrlHistoryInputProps> = ({
  userKey,
  collections = [],
  value,
  onChange,
  method,
  onMethodChange,
  variables,
  placeholder,
  containerClassName,
  inputClassName,
  showExplainButton = true,
  collectionId,
  grpcMethods = [],
  onSelectCatalogMethod,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [usingKeyboard, setUsingKeyboard] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<UrlHistoryEntry[]>([]);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = React.useId();

  const defaultServerBase = useMemo(() => getDefaultGrpcServerBase(collectionId), [collectionId]);

  const grpcSuggestions = useMemo(
    () =>
      (grpcMethods || []).map((rpcMethod) => ({
        fullMethod: rpcMethod.fullMethod,
        label: formatGrpcMethodLabel(rpcMethod),
        url: buildGrpcMethodUrl(defaultServerBase, rpcMethod),
      })),
    [grpcMethods, defaultServerBase],
  );

  const refreshHistory = () => {
    const next = buildUrlHistorySuggestions(userKey, collections);
    setHistoryEntries(next);
    return next;
  };

  useEffect(() => {
    refreshHistory();
  }, [userKey, collections]);

  const filteredHistory = useMemo(
    () => getUrlHistoryDropdownEntries(historyEntries, value),
    [historyEntries, value],
  );

  const filteredGrpc = useMemo(() => {
    const q = (value || '').toLowerCase().trim();
    if (!q) return grpcSuggestions;
    return grpcSuggestions.filter((item) => {
      const label = item.label.toLowerCase();
      const fullMethod = item.fullMethod.toLowerCase();
      const url = item.url.toLowerCase();
      return label.includes(q) || fullMethod.includes(q) || url.includes(q);
    });
  }, [value, grpcSuggestions]);

  const rows: DropdownRow[] = useMemo(() => {
    const historyRows = filteredHistory.map((entry) => ({ kind: 'history' as const, entry }));
    const grpcRows = value.trim()
      ? filteredGrpc.map((item) => ({
          kind: 'grpc' as const,
          fullMethod: item.fullMethod,
          label: item.label,
          url: item.url,
        }))
      : [];
    return [...historyRows, ...grpcRows];
  }, [filteredHistory, filteredGrpc, value]);

  const updateMenuPos = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const gap = 4;
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const spaceBelow = viewportHeight - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    const openAbove = spaceBelow < 120 && spaceAbove > spaceBelow;
    const available = openAbove ? spaceAbove : spaceBelow;
    const maxH = Math.max(120, Math.min(320, Math.floor(available - 8)));
    const top = openAbove ? Math.max(8, rect.top - gap - maxH) : rect.bottom + gap;
    const left = Math.max(8, Math.min(rect.left, viewportWidth - rect.width - 8));
    setMenuPos({
      top,
      left,
      width: rect.width,
      maxH,
    });
  };

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    updateMenuPos();
    const onScroll = () => updateMenuPos();
    const onResize = () => updateMenuPos();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, rows.length]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (rows.length === 0) {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
  }, [open, rows.length]);

  const commitHistory = (entry: UrlHistoryEntry) => {
    onMethodChange(entry.method);
    onChange(entry.url);
    setOpen(false);
    setHighlightIndex(-1);
    setUsingKeyboard(false);
  };

  const commitGrpc = (fullMethod: string) => {
    onSelectCatalogMethod?.(fullMethod);
    setOpen(false);
    setHighlightIndex(-1);
    setUsingKeyboard(false);
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    setUsingKeyboard(true);

    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      if (rows.length > 0) setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => (i + 1 >= rows.length ? 0 : i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => (i - 1 < 0 ? Math.max(rows.length - 1, 0) : i - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      const row = highlightIndex >= 0 ? rows[highlightIndex] : undefined;
      if (row?.kind === 'history') {
        e.preventDefault();
        commitHistory(row.entry);
      } else if (row?.kind === 'grpc') {
        e.preventDefault();
        commitGrpc(row.fullMethod);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
  };

  const openSuggestions = () => {
    const next = refreshHistory();
    setOpen(shouldOpenUrlSuggestionsForInput(next, value, grpcSuggestions));
  };

  const menu = open && rows.length > 0 && menuPos ? (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      className="portal-surface fixed z-200 overflow-auto rounded-md shadow-lg"
      style={{
        top: menuPos.top,
        left: menuPos.left,
        width: menuPos.width,
        maxHeight: menuPos.maxH,
      }}
    >
      {rows.map((row, index) => {
        const isKbActive = usingKeyboard && highlightIndex === index;
        if (row.kind === 'history') {
          const entry = row.entry;
          const isSelected = method.toUpperCase() === entry.method && value.trim() === entry.url;
          return (
            <div
              key={`history:${entry.method}:${entry.url}`}
              id={`${listboxId}-opt-${index}`}
              role="option"
              aria-selected={isSelected}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commitHistory(entry)}
              className={[
                'px-3 py-2 cursor-pointer transition-colors duration-100',
                isKbActive ? 'bg-accent/10' : 'hover:bg-accent/10',
                isSelected && 'font-medium',
              ].join(' ')}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={[
                    'inline-flex items-center justify-center px-1.5 py-0.5 rounded-sm text-[9px] font-semibold tracking-wide flex-shrink-0',
                    getMethodPillClass(entry.method),
                  ].join(' ')}
                >
                  {entry.method}
                </span>
                <VariableHighlightedText text={entry.url} variables={variables} />
              </div>
            </div>
          );
        }

        const isGrpcSelected = value.trim() === row.url;
        return (
          <div
            key={`grpc:${row.fullMethod}`}
            id={`${listboxId}-opt-${index}`}
            role="option"
            aria-selected={isGrpcSelected}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => commitGrpc(row.fullMethod)}
            className={['px-3 py-2 cursor-pointer transition-colors duration-100', isKbActive ? 'bg-accent/10' : 'hover:bg-accent/10'].join(' ')}
          >
            <div className="text-sm text-fg">{row.label}</div>
            <VariableHighlightedText text={row.url} variables={variables} />
          </div>
        );
      })}
    </div>
  ) : null;

  const listboxOpen = open && rows.length > 0 && !!menuPos;

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${containerClassName || ''}`}
      onMouseMove={() => usingKeyboard && setUsingKeyboard(false)}
    >
      <VariableAwareInput
        value={value}
        onChange={(e) => {
          const nextValue = (e.target as HTMLInputElement).value;
          onChange(nextValue);
          setOpen(shouldOpenUrlSuggestionsForInput(historyEntries, nextValue, grpcSuggestions));
        }}
        onFocus={openSuggestions}
        onKeyDown={handleKeyDown}
        variables={variables}
        placeholder={placeholder}
        showExplainButton={showExplainButton}
        containerClassName="w-full"
        className={inputClassName}
        aria-autocomplete="list"
        aria-expanded={listboxOpen}
        aria-controls={listboxOpen ? listboxId : undefined}
        aria-activedescendant={
          listboxOpen && highlightIndex >= 0 ? `${listboxId}-opt-${highlightIndex}` : undefined
        }
      />
      {menu && createPortal(menu, document.body)}
    </div>
  );
};
