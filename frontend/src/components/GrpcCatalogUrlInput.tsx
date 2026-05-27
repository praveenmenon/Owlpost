import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { RPCMethod } from '../lib/types';
import { buildGrpcMethodUrl, formatGrpcMethodLabel, getDefaultGrpcServerBase } from '../lib/grpcEndpoint';
import { VariableAwareInput } from './VariableAwareInput';

interface GrpcCatalogUrlInputProps {
  value: string;
  onChange: (value: string) => void;
  collectionId: string | null | undefined;
  methods: RPCMethod[];
  variables?: Record<string, string>;
  onSelectCatalogMethod: (fullMethod: string) => void;
  placeholder?: string;
  containerClassName?: string;
}

export const GrpcCatalogUrlInput: React.FC<GrpcCatalogUrlInputProps> = ({
  value,
  onChange,
  collectionId,
  methods,
  variables,
  onSelectCatalogMethod,
  placeholder,
  containerClassName,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [usingKeyboard, setUsingKeyboard] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const defaultServerBase = useMemo(() => getDefaultGrpcServerBase(collectionId), [collectionId]);

  const suggestions = useMemo(
    () =>
      (methods || []).map((method) => ({
        method,
        label: formatGrpcMethodLabel(method),
        url: buildGrpcMethodUrl(defaultServerBase, method),
      })),
    [methods, defaultServerBase]
  );

  const filtered = useMemo(() => {
    const q = (value || '').toLowerCase().trim();
    if (!q) return suggestions;
    return suggestions.filter((item) => {
      const label = item.label.toLowerCase();
      const fullMethod = item.method.fullMethod.toLowerCase();
      const url = item.url.toLowerCase();
      return label.includes(q) || fullMethod.includes(q) || url.includes(q);
    });
  }, [value, suggestions]);

  useEffect(() => {
    if (!open) return;
    if ((value || '').trim() && filtered.length === 0) {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
  }, [open, value, filtered.length]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHighlightIndex(-1);
        setUsingKeyboard(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const commit = (fullMethod: string) => {
    onSelectCatalogMethod(fullMethod);
    setOpen(false);
    setHighlightIndex(-1);
    setUsingKeyboard(false);
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    setUsingKeyboard(true);
    if (!methods.length) return;

    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => (i + 1 >= filtered.length ? 0 : i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => (i - 1 < 0 ? Math.max(filtered.length - 1, 0) : i - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (highlightIndex >= 0 && filtered[highlightIndex]) {
        e.preventDefault();
        commit(filtered[highlightIndex].method.fullMethod);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${containerClassName || ''}`}
      onMouseMove={() => usingKeyboard && setUsingKeyboard(false)}
    >
      <VariableAwareInput
        value={value}
        onChange={(e) => {
          onChange((e.target as HTMLInputElement).value);
          if (methods.length) setOpen(true);
        }}
        onFocus={() => {
          if (methods.length) setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        variables={variables}
        placeholder={placeholder}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="grpc-url-suggestions-popup"
      />

      {open && filtered.length > 0 && (
        <div
          id="grpc-url-suggestions-popup"
          role="listbox"
          className="absolute z-10 mt-1 max-h-80 w-full overflow-auto rounded-md border border-border bg-card shadow-lg"
        >
          {filtered.map((item, idx) => {
            const isKbActive = usingKeyboard && highlightIndex === idx;
            return (
              <div
                key={item.method.fullMethod}
                role="option"
                aria-selected={isKbActive}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commit(item.method.fullMethod)}
                className={['px-3 py-2 cursor-pointer transition-colors duration-100', isKbActive ? 'bg-accent/10' : 'hover:bg-accent/10'].join(' ')}
              >
                <div className="text-sm text-fg">{item.label}</div>
                <div className="text-xs text-muted truncate">{item.url}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
