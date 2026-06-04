import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface HeaderKeyInputProps {
  value: string;
  onChange: (val: string) => void;
  suggestions: string[];
  placeholder?: string;
  className?: string;
  containerClassName?: string;
}

export const HeaderKeyInput: React.FC<HeaderKeyInputProps> = ({
  value,
  onChange,
  suggestions,
  placeholder,
  className,
  containerClassName,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState<number>(-1);
  const [usingKeyboard, setUsingKeyboard] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = React.useId();

  const filtered = useMemo(() => {
    const q = (value || '').toLowerCase();
    if (!q) return suggestions;
    const starts = suggestions.filter((s) => s.toLowerCase().startsWith(q));
    const contains = suggestions.filter((s) => !s.toLowerCase().startsWith(q) && s.toLowerCase().includes(q));
    return [...starts, ...contains];
  }, [value, suggestions]);

  const updateMenuPos = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const gap = 4;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const spaceBelow = vh - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    const openAbove = spaceBelow < 120 && spaceAbove > spaceBelow;
    const available = openAbove ? spaceAbove : spaceBelow;
    const maxH = Math.max(120, Math.min(320, Math.floor(available - 8)));
    const top = openAbove ? Math.max(8, rect.top - gap - maxH) : rect.bottom + gap;
    const left = Math.max(8, Math.min(rect.left, vw - rect.width - 8));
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
  }, [open, filtered.length]);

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

  const commit = (val: string) => {
    onChange(val);
    setOpen(false);
    setHighlightIndex(-1);
    setUsingKeyboard(false);
    inputRef.current?.focus();
  };

  const onKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    setUsingKeyboard(true);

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
        commit(filtered[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
  };

  const menu = open && filtered.length > 0 && menuPos ? (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      className="portal-surface fixed z-[200] overflow-auto rounded-md shadow-lg"
      style={{
        top: menuPos.top,
        left: menuPos.left,
        width: menuPos.width,
        maxHeight: menuPos.maxH,
      }}
    >
      {filtered.map((s, i) => {
        const isKbActive = usingKeyboard && highlightIndex === i;
        const isSelected = value === s;
        return (
          <div
            key={s}
            id={`${listboxId}-opt-${i}`}
            role="option"
            aria-selected={isSelected}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => commit(s)}
            className={[
              'px-3 py-2 text-sm text-fg cursor-pointer transition-colors duration-100',
              isKbActive ? 'bg-accent/10' : 'hover:bg-accent/10',
              isSelected && 'font-medium',
            ].join(' ')}
          >
            {s}
          </div>
        );
      })}
    </div>
  ) : null;

  const listboxOpen = open && filtered.length > 0 && !!menuPos;

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${containerClassName || ''}`}
      onMouseMove={() => usingKeyboard && setUsingKeyboard(false)}
    >
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && menuRef.current?.contains(next)) return;
          setOpen(false);
          setHighlightIndex(-1);
          setUsingKeyboard(false);
        }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className={className}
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
