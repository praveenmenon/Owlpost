import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, AlertCircle, Copy, Info, Tags, Variable } from 'lucide-react';
import { Collection, Environment, HeaderKV, BodyField } from '../lib/types';
import { trackEnvironmentVariableResolution } from '../analytics';
import { cn } from '../lib/cn';

interface VariablesPreviewProps {
  collection: Collection | null;
  environment: Environment | null;
  url: string;
  headers: HeaderKV[];
  body: BodyField[];
  showResolvedBody?: boolean;
  variablesOverride?: Record<string, string>;
  onCreateEnvironment?: () => void;
}

function PreviewSection({
  icon,
  title,
  trailing,
  children,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('w-full min-w-0', className)}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h4 className="text-sm font-semibold text-fg flex items-center gap-2 min-w-0">
          {icon ? <span className="shrink-0">{icon}</span> : null}
          <span className="truncate">{title}</span>
        </h4>
        {trailing}
      </div>
      <div className="space-y-1.5">{children}</div>
    </section>
  );
}

function VariableRow({
  id,
  label,
  value,
  expanded,
  onToggle,
  warning,
}: {
  id: string;
  label: string;
  value: string;
  expanded: boolean;
  onToggle: () => void;
  warning?: React.ReactNode;
}) {
  const long = value.length > 32;

  return (
    <div className="rounded-md border border-border bg-bg px-3 py-2">
      <div className="flex items-center justify-between gap-2 min-h-[20px]">
        <code className="text-xs text-accent font-mono truncate shrink-0 max-w-[40%]">{label}</code>
        {warning}
      </div>
      <div className="mt-1.5 flex items-center gap-2 min-w-0">
        <span
          className={cn(
            'flex-1 min-w-0 text-xs font-mono',
            expanded ? 'text-fg break-all' : 'text-muted truncate',
          )}
          title={value}
        >
          {value ? (expanded || !long ? value : `${value.slice(0, 36)}…`) : '(empty)'}
        </span>
        {long && (
          <button
            type="button"
            className="shrink-0 px-2 py-0.5 rounded border border-border bg-card text-xs text-muted hover:text-fg hover:bg-accent/10"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-controls={id}
          >
            {expanded ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
    </div>
  );
}

export const VariablesPreview: React.FC<VariablesPreviewProps> = ({
  collection,
  environment,
  url,
  headers,
  body,
  showResolvedBody = true,
  variablesOverride,
  onCreateEnvironment,
}) => {
  const navigate = useNavigate();
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [showPrecedence, setShowPrecedence] = useState(false);

  const collectionVars = useMemo(() => (collection?.variables ? collection.variables : {}), [collection]);
  const environmentVars = useMemo(() => (environment?.variables ? environment.variables : {}), [environment]);

  const usedVariableNames = useMemo(() => {
    const allText = [url, ...headers.map(h => h.value), ...body.map(b => b.value)].join(' ');
    const matches = allText.match(/\{\{([^}]+)\}\}/g) || [];
    return new Set(matches.map(m => m.slice(2, -2).trim()).filter(Boolean));
  }, [url, headers, body]);

  const envVarsUsed = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(environmentVars)) {
      if (usedVariableNames.has(k)) out[k] = v;
    }
    return out;
  }, [environmentVars, usedVariableNames]);

  const collectionVarsUsed = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(collectionVars)) {
      if (usedVariableNames.has(k)) out[k] = v;
    }
    return out;
  }, [collectionVars, usedVariableNames]);

  const variables = useMemo(() => {
    if (variablesOverride) return variablesOverride;
    return { ...collectionVars, ...environmentVars };
  }, [collectionVars, environmentVars, variablesOverride]);

  const interpolateText = (text: string | unknown, vars: Record<string, string>) => {
    if (typeof text !== 'string') {
      if (text === null || text === undefined) return '';
      if (typeof text === 'object') {
        try {
          return JSON.stringify(text);
        } catch {
          return String(text);
        }
      }
      return String(text);
    }
    let result = text;
    Object.entries(vars).forEach(([key, value]) => {
      result = result.replace(new RegExp(`{{${key}}}`, 'g'), value);
    });
    return result;
  };

  const resolvedUrl = interpolateText(url, variables);
  const resolvedHeaders = headers.map(header => ({
    ...header,
    resolvedValue: interpolateText(header.value, variables),
  }));
  const resolvedBody = body.map(field => ({
    ...field,
    resolvedValue: interpolateText(field.value, variables),
  }));

  const hasUnresolvedVariables = (text: string) => /\{\{[^}]+\}\}/.test(text);

  const urlUsesVariables = useMemo(() => hasUnresolvedVariables(url || ''), [url]);
  const resolvedHeadersUsed = useMemo(
    () => resolvedHeaders.filter(h => hasUnresolvedVariables(h.value || '')),
    [resolvedHeaders],
  );

  useEffect(() => {
    if (!environment) return;

    const allText = [url, ...headers.map(h => h.value), ...body.map(b => b.value)].join(' ');
    const variableMatches = allText.match(/\{\{([^}]+)\}\}/g) || [];
    const uniqueVariables = [...new Set(variableMatches.map(match => match.slice(2, -2).trim()))];

    if (uniqueVariables.length > 0) {
      const resolvedCount = uniqueVariables.filter(varName =>
        Object.prototype.hasOwnProperty.call(variables, varName),
      ).length;
      const unresolvedCount = uniqueVariables.length - resolvedCount;

      trackEnvironmentVariableResolution(
        environment.name,
        uniqueVariables.length,
        resolvedCount,
        unresolvedCount,
        'preview',
      );
    }
  }, [environment, url, headers, body, variables]);

  const toggleExpanded = (id: string) => {
    setExpandedKeys(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore (no user-visible toast here)
    }
  };

  const renderTemplateText = (text: string) => {
    const parts = text.split(/(\{\{[^}]+\}\})/g);
    return parts.map((p, i) => {
      if (/^\{\{[^}]+\}\}$/.test(p)) {
        return <span key={i} className="text-accent">{p}</span>;
      }
      return <span key={i} className="text-muted">{p}</span>;
    });
  };

  const hasPrimaryVars =
    Object.keys(envVarsUsed).length > 0 || Object.keys(collectionVarsUsed).length > 0;

  const renderVariableEntries = (
    entries: Record<string, string>,
    prefix: 'env' | 'col',
  ) =>
    Object.entries(entries).map(([key, value]) => {
      const id = `${prefix}:${key}`;
      const expanded = Boolean(expandedKeys[id]);
      return (
        <VariableRow
          key={id}
          id={id}
          label={`{{${key}}}`}
          value={value}
          expanded={expanded}
          onToggle={() => toggleExpanded(id)}
        />
      );
    });

  return (
    <div className="flex flex-col min-h-0 h-full text-fg">
      {/* Row 2 band — source variables, aligned with center URL toolbar */}
      <div
        className={cn(
          'dh-panel-toolbar-col shrink-0',
          !hasPrimaryVars && !environment && 'min-h-[var(--panel-toolbar-min-h)]',
        )}
      >
        {!environment && (
          <section className="w-full min-w-0">
            <div className="text-sm text-fg">No active environment.</div>
            <div className="text-xs text-muted mt-1">Using collection and local variables only.</div>
            <div className="flex flex-wrap items-center gap-3 mt-2" role="group" aria-label="Empty environment actions">
              <button
                type="button"
                onClick={() => onCreateEnvironment?.()}
                className="px-3 py-1.5 rounded-md text-sm bg-accent text-accent-contrast hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-accent/50"
              >
                Create environment
              </button>
              <button
                type="button"
                onClick={() => { navigate('/docs'); }}
                className="text-xs text-muted hover:text-fg underline"
                aria-label="Learn variable precedence"
              >
                Learn variable precedence
              </button>
            </div>
          </section>
        )}

        {Object.keys(envVarsUsed).length > 0 && (
          <PreviewSection
            icon={<Variable className="h-4 w-4 text-muted shrink-0" />}
            title="Environment variables"
          >
            {renderVariableEntries(envVarsUsed, 'env')}
          </PreviewSection>
        )}

        {Object.keys(collectionVarsUsed).length > 0 && (
          <PreviewSection
            icon={<Variable className="h-4 w-4 text-muted shrink-0" />}
            title="Collection variables"
          >
            {renderVariableEntries(collectionVarsUsed, 'col')}
          </PreviewSection>
        )}

        {usedVariableNames.size === 0 && environment && (
          <p className="text-xs text-muted w-full">No variables used in this request.</p>
        )}
      </div>

      {/* Scrollable resolved previews */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar dh-panel-padding dh-stack">
        {urlUsesVariables && (
          <PreviewSection
            icon={<Eye className="h-4 w-4 text-muted shrink-0" />}
            title="Resolved URL"
          >
            {url ? (
              <div className="space-y-2">
                <div className="rounded-md border border-border bg-bg overflow-hidden">
                  <div className="px-3 py-2 border-b border-border">
                    <div className="text-xs font-semibold text-muted uppercase tracking-wide">Template</div>
                    <div className="mt-1 text-xs font-mono break-all">{renderTemplateText(url)}</div>
                  </div>
                  <div className="px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-muted uppercase tracking-wide">Resolved</div>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg"
                        onClick={() => { void copyToClipboard(resolvedUrl || ''); }}
                        aria-label="Copy resolved URL"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </button>
                    </div>
                    <div className="mt-1 text-xs font-mono break-all text-fg">
                      {resolvedUrl || 'No URL specified'}
                    </div>
                  </div>
                </div>
                {hasUnresolvedVariables(resolvedUrl) && (
                  <div className="flex items-center gap-1 text-xs text-warning-fg bg-warning/15 border border-warning/15 rounded px-2 py-1">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Contains unresolved variables</span>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted">No URL specified</p>
            )}
          </PreviewSection>
        )}

        {resolvedHeadersUsed.length > 0 && (
          <PreviewSection
            icon={<Tags className="h-4 w-4 text-muted shrink-0" />}
            title="Resolved Headers"
            trailing={<span className="text-xs text-muted shrink-0">{resolvedHeadersUsed.length} headers</span>}
          >
            {resolvedHeadersUsed.map((header, index) => {
              const id = `hdr:${index}:${header.key || 'unnamed'}`;
              const expanded = Boolean(expandedKeys[id]);
              const value = header.resolvedValue || '';
              return (
                <VariableRow
                  key={id}
                  id={id}
                  label={header.key || 'Unnamed'}
                  value={value}
                  expanded={expanded}
                  onToggle={() => toggleExpanded(id)}
                  warning={
                    hasUnresolvedVariables(value) ? (
                      <span className="text-xs text-warning-fg shrink-0">Unresolved</span>
                    ) : undefined
                  }
                />
              );
            })}
          </PreviewSection>
        )}

        {showResolvedBody && body.length > 0 && (
          <PreviewSection title="Resolved Body">
            <div className="space-y-2">
              {resolvedBody.map((field, index) => (
                <VariableRow
                  key={index}
                  id={`body:${index}`}
                  label={field.path || 'Unnamed'}
                  value={field.resolvedValue || ''}
                  expanded={Boolean(expandedKeys[`body:${index}`])}
                  onToggle={() => toggleExpanded(`body:${index}`)}
                  warning={
                    hasUnresolvedVariables(field.resolvedValue) ? (
                      <span className="text-xs text-warning-fg shrink-0">Unresolved</span>
                    ) : undefined
                  }
                />
              ))}
            </div>
          </PreviewSection>
        )}

        <div className="pt-1 border-t border-border mt-auto">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg py-1"
            onClick={() => setShowPrecedence(v => !v)}
            aria-expanded={showPrecedence}
            aria-controls="dh-variable-precedence"
          >
            <Info className="h-3.5 w-3.5 shrink-0" />
            Variable precedence
          </button>
          {showPrecedence && (
            <div id="dh-variable-precedence" className="mt-2 rounded-md border border-border bg-bg p-3 text-xs text-muted space-y-0.5">
              <div>1. Environment variables (highest priority)</div>
              <div>2. Collection variables (base values)</div>
              <div>3. No variables (fallback)</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
