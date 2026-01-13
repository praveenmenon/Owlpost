import React, { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { X } from 'lucide-react';

export type DropdownOption = { label: string; value: string };

type DropdownProps = {
  options: DropdownOption[];
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  itemClassName?: string;
  labelClassName?: string;
  buttonClassName?: string;
  chevronClassName?: string;
  itemClassNameFn?: (opt: DropdownOption) => string | undefined;
  headerContent?: React.ReactNode;
  renderItem?: (opt: DropdownOption, onSelect: () => void) => React.ReactNode;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  /** escape stacking/overflow issues (recommended: true) */
  usePortal?: boolean;
  clearable?: boolean;
};

export const Dropdown: React.FC<DropdownProps> = ({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  className,
  disabled,
  itemClassName,
  labelClassName,
  buttonClassName,
  chevronClassName,
  itemClassNameFn,
  headerContent,
  renderItem,
  searchable = false,
  searchPlaceholder = 'Search…',
  emptyMessage = 'No options',
  usePortal = true,
  clearable = false,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState<number>(-1);
  const [usingKeyboard, setUsingKeyboard] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // menu position when portaled
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null);

  const selected = useMemo(() => options.find(o => o.value === value), [options, value]);



  useEffect(() => {
    if (open) {
      // For searchable dropdowns, clear the input to show all options initially
      // User can then type to filter. For non-searchable, we still show the selected label.
      setInputValue(searchable ? '' : (selected?.label || ''));
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    }
  }, [open, selected, searchable]);

  useEffect(() => {
    if (!open) setInputValue(selected?.label || '');
  }, [selected, open]);

  const filtered = useMemo(() => {
    if (!searchable || !inputValue.trim()) return options;
    const q = inputValue.toLowerCase();
    const starts = options.filter(o => o.label.toLowerCase().startsWith(q));
    const contains = options.filter(o => !o.label.toLowerCase().startsWith(q) && o.label.toLowerCase().includes(q));
    return [...starts, ...contains];
  }, [options, searchable, inputValue]);

  // outside click
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        // Use a small delay to allow click events to register first
        setTimeout(() => {
          setOpen(false);
          setHighlightIndex(-1);
          setUsingKeyboard(false);
        }, 100);
      }
    }
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, [open]);

  // Find the nearest scrollable container
  const findScrollableContainer = (el: HTMLElement | null): HTMLElement | null => {
    if (!el) return null;
    let current: HTMLElement | null = el.parentElement;
    while (current) {
      const style = window.getComputedStyle(current);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflow === 'auto' || style.overflow === 'scroll') {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  };

  // compute portal menu position
  const updateMenuPos = () => {
    if (!containerRef.current) return;
    const r = containerRef.current.getBoundingClientRect();
    const vh = window.innerHeight;
    const gap = 8;
    
    // Find scrollable parent container to get its bounds
    const scrollContainer = findScrollableContainer(containerRef.current);
    let containerRect: DOMRect | null = null;
    if (scrollContainer) {
      containerRect = scrollContainer.getBoundingClientRect();
    }
    
    // Calculate available space to viewport bottom
    const spaceToViewportBottom = vh - r.bottom - gap;
    
    // Calculate available space to container bottom (if container exists)
    const spaceToContainerBottom = containerRect 
      ? containerRect.bottom - r.bottom - gap
      : spaceToViewportBottom;
    
    // Use the minimum of viewport and container space to constrain the dropdown
    const spaceBelow = Math.min(spaceToViewportBottom, spaceToContainerBottom);
    
    const minHeight = 80; // Minimum when space is available
    const maxHeight = 320; // Cap even if more space is available
    
    // Only apply minimum if we actually have that much space
    // Otherwise use the actual available space (may be smaller than minimum)
    const maxH = spaceBelow >= minHeight
      ? Math.max(minHeight, Math.min(maxHeight, Math.floor(spaceBelow)))
      : Math.max(0, Math.floor(spaceBelow)); // Use actual space if less than minimum
    
    // Calculate width based on longest option label
    // Create a temporary canvas to measure text width accurately
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    let maxOptionWidth = r.width;
    if (ctx) {
      ctx.font = '14px monospace'; // Match dropdown text style (text-sm, font-mono)
      const padding = 48; // px-3 (12px) * 2 + gap for numeric value + icon space
      options.forEach(opt => {
        const textWidth = ctx.measureText(opt.label).width;
        const totalWidth = textWidth + padding;
        if (totalWidth > maxOptionWidth) {
          maxOptionWidth = totalWidth;
        }
      });
    }
    
    const newPos = {
      top: r.bottom + gap, // Always place directly below trigger
      left: Math.max(gap, r.left),
      width: Math.max(160, Math.min(400, Math.ceil(maxOptionWidth))), // Cap at 400px max, min 160px
      maxH,
    };
    setMenuPos(newPos);
  };

  useLayoutEffect(() => {
    if (!open || !usePortal) return;
    updateMenuPos();
    let resizeTimeout: number | null = null;
    const onScroll = () => {
      updateMenuPos();
    };
    const onResize = () => {
      // Debounce resize to prevent feedback loops
      if (resizeTimeout !== null) {
        cancelAnimationFrame(resizeTimeout);
      }
      resizeTimeout = requestAnimationFrame(() => {
        updateMenuPos();
      });
    };
    
    // Listen to window scroll (with capture to catch all scrolls)
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    
    // Close dropdown when scrollable container scrolls
    const scrollContainer = containerRef.current ? findScrollableContainer(containerRef.current) : null;
    const onContainerScroll = () => {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
    };
    
    if (scrollContainer) {
      scrollContainer.addEventListener('scroll', onContainerScroll, { passive: true });
    }
    
    return () => {
      if (resizeTimeout !== null) {
        cancelAnimationFrame(resizeTimeout);
      }
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      if (scrollContainer) {
        scrollContainer.removeEventListener('scroll', onContainerScroll);
      }
    };
  }, [open, usePortal]);

  const commit = (opt: DropdownOption) => {
    onChange(opt.value);
    setInputValue(opt.label);
    setOpen(false);
    setHighlightIndex(-1);
    setUsingKeyboard(false);
    inputRef.current?.focus();
  };

  const onKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    setUsingKeyboard(true);
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      if (usePortal) updateMenuPos();
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex(i => (i + 1 >= filtered.length ? 0 : i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex(i => (i - 1 < 0 ? Math.max(filtered.length - 1, 0) : i - 1));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (highlightIndex >= 0 && filtered[highlightIndex]) {
        e.preventDefault();
        commit(filtered[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setHighlightIndex(-1);
      setUsingKeyboard(false);
      setInputValue(selected?.label || '');
    }
  };

  // shared menu (used inline or via portal)
  const MenuNode = (
    <div
      className="bg-card text-fg shadow-lg ring-1 ring-border rounded-md overflow-auto text-sm"
      style={usePortal && menuPos ? { maxHeight: menuPos.maxH } : undefined}
      onMouseMove={() => usingKeyboard && setUsingKeyboard(false)}
    >
      {headerContent && (
        <div className="sticky top-0 z-10 bg-card border-b border-border px-3 py-2 text-xs text-muted">
          {headerContent}
        </div>
      )}
      {searchable ? (
        filtered.length > 0 && (
          <div id="dropdown-suggestions-popup" role="listbox" className="py-1">
            {filtered.map((opt, i) => {
              const colorClass = itemClassNameFn ? itemClassNameFn(opt) : 'text-fg';
              const isKbActive = usingKeyboard && highlightIndex === i;
              const isSelected = selected?.value === opt.value;
              return (
                <div
                  key={opt.value}
                  role="option"
                  aria-selected={isKbActive}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commit(opt)}
                  className={clsx(
                    'px-3 py-2 cursor-pointer transition-colors duration-100',
                    isKbActive ? 'bg-accent/10' : 'hover:bg-accent/10',
                    isSelected && 'font-medium', // keep normal text color; no faded primary-200
                    isSelected && 'after:content-["✓"] after:ml-2 after:text-xs after:opacity-70',
                    colorClass,
                    itemClassName
                  )}
                >
                  {opt.label}
                </div>
              );
            })}
          </div>
        )
      ) : (
        <ul className="py-1">
          {options.map(opt => {
            const colorClass = itemClassNameFn ? itemClassNameFn(opt) : 'text-fg';
            if (renderItem) {
              return (
                <li key={opt.value} className="px-0">
                  {renderItem(opt, () => { onChange(opt.value); setOpen(false); })}
                </li>
              );
            }
            return (
              <li key={opt.value}>
                <button
                  type="button"
                  className={clsx(
                    'w-full text-left px-3 py-2 transition-colors duration-100',
                    value === opt.value && 'font-medium bg-accent/10',
                    'hover:bg-accent/10',
                    colorClass,
                    itemClassName
                  )}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                >
                  {opt.label}
                </button>
              </li>
            );
          })}
          {options.length === 0 && <li className="px-3 py-2 text-muted">{emptyMessage}</li>}
        </ul>
      )}
    </div>
  );

  const handleClear = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onChange('');
    setOpen(false);
    if (inputRef.current) inputRef.current.focus();
  };

  const showClearButton = clearable && value && (isHovered || isFocused || open);

  return (
    <div 
      ref={containerRef} 
      className={clsx('relative', className)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {searchable ? (
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value);
              setOpen(true);
              if (usePortal) updateMenuPos();
            }}
            onFocus={() => {
              setIsFocused(true);
              setOpen(true);
              if (usePortal) updateMenuPos();
            }}
            onBlur={() => {
              setIsFocused(false);
              if (selected?.label) setInputValue(selected.label);
              // allow click to register first
              setTimeout(() => {
                setOpen(false);
                setHighlightIndex(-1);
                setUsingKeyboard(false);
              }, 0);
            }}
            onKeyDown={onKeyDown}
            placeholder={searchPlaceholder}
            className={clsx(
              'w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg',
              showClearButton && 'pr-9',
              'focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent',
              disabled && 'opacity-50 cursor-not-allowed'
            )}
            disabled={disabled}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls="dropdown-suggestions-popup"
          />
          {showClearButton && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-8 top-1/2 -translate-y-1/2 p-1 hover:bg-accent/10 rounded transition-colors"
              aria-label="Clear selection"
              tabIndex={-1}
            >
              <X className="h-4 w-4 text-muted hover:text-fg" />
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (!open && usePortal) {
                // Pre-calculate position before opening to avoid initial render with null menuPos
                updateMenuPos();
              }
              setOpen(o => !o);
            }}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            className={clsx(
              'w-full border border-border rounded-md px-3 py-2 text-left text-sm bg-card text-fg',
              showClearButton && 'pr-9',
              'focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent',
              disabled && 'opacity-50 cursor-not-allowed',
              buttonClassName
            )}
          >
            <span className={clsx(!selected && 'text-muted', labelClassName)}>
              {selected ? selected.label : placeholder}
            </span>
          </button>
          <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
            {showClearButton ? (
              <button
                type="button"
                onClick={handleClear}
                className="pointer-events-auto p-1 hover:bg-accent/10 rounded transition-colors"
                aria-label="Clear selection"
              >
                <X className="h-4 w-4 text-muted hover:text-fg" />
              </button>
            ) : (
              <svg className={clsx('h-4 w-4 text-muted', chevronClassName)} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.25 8.29a.75.75 0 01-.02-1.08z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </div>
        </div>
      )}

      {open && (
        usePortal && menuPos
          ? createPortal(
              <div className="fixed z-[9999]" style={{ top: menuPos.top, left: menuPos.left, width: menuPos.width }}>
                {MenuNode}
              </div>,
              document.body
            )
          : (
            <div className="absolute z-50 mt-1 w-full max-h-80 overflow-auto">
              {MenuNode}
            </div>
          )
      )}
    </div>
  );
};
