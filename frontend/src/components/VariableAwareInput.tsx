// VariableAwareInput.tsx
import React, { useMemo, useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, AlertTriangle, Eye } from 'lucide-react';
import { trackEnvironmentVariableUsage } from '../analytics';

interface Props extends React.InputHTMLAttributes<HTMLInputElement> {
  variables?: Record<string, string>;
  containerClassName?: string;
  /** Show an inline "eye" that opens a variables explainer */
  showExplainButton?: boolean;
  /** Optional title for the explain popover (e.g. "Server & variables" for gRPC) */
  explainTitle?: string;
  /** When set (e.g. for gRPC), show Path in the explain popover */
  explainPath?: string;
}

const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export const VariableAwareInput: React.FC<Props> = ({
  variables = {},
  className = '',
  containerClassName = '',
  value = '',
  showExplainButton = false,
  explainTitle,
  explainPath,
  ...rest
}) => {
  const str = String(value ?? '');

  // Parse into parts and collect var names
  const { hasVars, allKnown, parts, names } = useMemo(() => {
    const found: string[] = [];
    const out: Array<{ text: string; isVar?: boolean; known?: boolean }> = [];
    let m: RegExpExecArray | null;
    let last = 0;

    while ((m = VAR_REGEX.exec(str)) !== null) {
      const name = m[1];
      found.push(name);
      if (m.index > last) out.push({ text: str.slice(last, m.index) });
      out.push({
        text: `{{${name}}}`,
        isVar: true,
        known: Object.prototype.hasOwnProperty.call(variables, name),
      });
      last = m.index + m[0].length;
    }
    if (last < str.length) out.push({ text: str.slice(last) });
    if (found.length === 0) return { hasVars: false, allKnown: true, parts: [{ text: str }], names: [] as string[] };

    return {
      hasVars: true,
      allKnown: found.every((k) => Object.prototype.hasOwnProperty.call(variables, k)),
      parts: out,
      names: Array.from(new Set(found)),
    };
  }, [str, variables]);

  // Resolve preview string (simple {{k}} replace using provided variables)
  const resolved = useMemo(() => {
    if (!hasVars) return str;
    let r = str;
    for (const [k, v] of Object.entries(variables)) {
      r = r.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'g'), v ?? '');
    }
    return r;
  }, [str, variables, hasVars]);

  // For RPC (when explainPath is set), show server + path in the popover; otherwise just resolved value
  const resolvedPreview = useMemo(() => {
    if (explainPath == null || explainPath === '') return resolved;
    const base = resolved.replace(/\/+$/, '');
    const path = explainPath.startsWith('/') ? explainPath : `/${explainPath}`;
    return base + path;
  }, [resolved, explainPath]);

  const borderClass = hasVars
    ? (allKnown ? 'ring-2 ring-success ring-inset rounded-md' : 'ring-2 ring-warning ring-inset rounded-md')
    : '';

  // Popover state/close on outside click
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    if (open) document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Position popover when open; recompute on scroll/resize so it doesn't drift
  useEffect(() => {
    if (!open || !triggerRef.current) {
      setPopoverStyle(null);
      return;
    }
    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const popoverWidth = Math.min(36 * 16, window.innerWidth * 0.9);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - popoverWidth - 8));
      setPopoverStyle({ top: rect.bottom + 8, left });
    };
    updatePosition();
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open]);

  // Track variable usage analytics
  useEffect(() => {
    if (hasVars && names.length > 0) {
      // Find the environment name from variables (this is a simplified approach)
      // In a real implementation, you might want to pass the environment name as a prop
      const environmentName = 'current'; // This would need to be passed from parent
      
      names.forEach(varName => {
        const isResolved = Object.prototype.hasOwnProperty.call(variables, varName);
        trackEnvironmentVariableUsage(
          environmentName,
          varName,
          'url', // Default context, could be made configurable
          isResolved
        );
      });
    }
  }, [hasVars, names, variables]);

  const popoverContent = open && (
    <div
      ref={popRef}
      className="fixed w-[min(36rem,90vw)] rounded-md border border-border bg-card text-fg shadow-lg z-[100]"
      style={
        popoverStyle
          ? { top: popoverStyle.top, left: popoverStyle.left, right: 'auto' }
          : { visibility: 'hidden' }
      }
    >
      <div className="px-3 py-2 border-b border-border text-sm font-medium text-fg">
        {explainTitle ?? 'Variables in this field'}
      </div>
      <div className="max-h-72 overflow-auto p-3 space-y-2 text-sm text-fg">
        {explainPath != null && (
          <div className="pb-2 mb-2 border-b border-border">
            <div className="text-xs uppercase tracking-wide text-muted">Path</div>
            <div className="mt-1 font-mono text-xs bg-bg/80 text-fg px-2 py-1 rounded break-all">
              {explainPath}
            </div>
          </div>
        )}
        {names.length === 0 && explainPath == null ? (
          <div className="text-muted">No variables detected.</div>
        ) : names.length === 0 ? null : (
          <>
            <div className="grid grid-cols-12 gap-2 text-fg">
              <div className="col-span-4 font-medium">Variable</div>
              <div className="col-span-6 font-medium">Value</div>
              <div className="col-span-2 font-medium">Status</div>
            </div>
            {names.map((n) => {
              const known = Object.prototype.hasOwnProperty.call(variables, n);
              const val = known ? variables[n] : '';
              return (
                <div key={n} className="grid grid-cols-12 gap-2 items-center text-fg">
                  <code className="col-span-4 font-mono text-xs text-fg">{{}.constructor === Object ? `{{${n}}}` : `{{${n}}}`}</code>
                  <div className="col-span-6 break-all">{known ? <code className="font-mono text-fg">{val}</code> : <span className="text-muted">—</span>}</div>
                  <div className="col-span-2">{known ? <span className="text-success">known</span> : <span className="text-warning">missing</span>}</div>
                </div>
              );
            })}
          </>
        )}
        <div className="pt-2 mt-2 border-t border-border">
          <div className="text-xs uppercase tracking-wide text-muted">Resolved preview</div>
          <div className="mt-1 font-mono text-xs bg-bg/80 text-fg px-2 py-1 rounded break-all">
            {resolvedPreview}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div ref={triggerRef} className={`relative ${borderClass} ${containerClassName} isolate`}>
      {/* Overlay text layer */}
      <div
        aria-hidden
        className="
          pointer-events-none absolute inset-0 z-0
          flex items-center px-3 py-2 pr-10
          whitespace-nowrap overflow-hidden
          font-mono text-sm leading-5 tracking-normal
          text-fg
          [font-kerning:none] [font-variant-ligatures:none]
        "
      >
        {parts.map((p, i) =>
          p.isVar ? (
            <span
              key={i}
              className={p.known
                ? 'bg-success/25 text-success font-medium'
                : 'bg-warning/25 text-warning font-medium'}
              style={{ borderRadius: 3 }}
            >
              {p.text}
            </span>
          ) : (
            <span key={i}>{p.text}</span>
          )
        )}
      </div>

      {/* Real input */}
      <input
        value={value}
        className={`
          relative z-10 w-full border border-border rounded-md
          px-3 py-2 pr-10 bg-transparent
          font-mono text-sm leading-5 tracking-normal
          focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent
          ${str.length > 0 ? 'text-transparent' : 'text-fg placeholder-muted'} caret-fg
          ${className}
        `}
        // keep overlay visible only when there is content; otherwise allow placeholder to show
        style={{ WebkitTextFillColor: str.length > 0 ? 'transparent' : undefined, backgroundColor: 'transparent' }}
        {...rest}
      />

      {/* End adornments (right side) */}
      {hasVars && (
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1 z-20">
          {showExplainButton && (
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
              className="p-1 rounded hover:bg-accent/10"
              title="Explain variables"
            >
              <Eye className="h-4 w-4" />
            </button>
          )}
          {allKnown ? (
            <CheckCircle2 className="h-4 w-4 text-success" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-warning" />
          )}
        </div>
      )}

      {/* Popover rendered in portal so it appears above Sidebar and isn't clipped by overflow */}
      {open && popoverContent && createPortal(popoverContent, document.body)}
    </div>
  );
};
