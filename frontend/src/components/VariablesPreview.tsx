import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, AlertCircle, Copy, Info, Tags, Variable } from 'lucide-react';
import { Collection, Environment, HeaderKV, BodyField } from '../lib/types';
import { trackEnvironmentVariableResolution } from '../analytics';

interface VariablesPreviewProps {
  collection: Collection | null;
  environment: Environment | null;
  url: string;
  headers: HeaderKV[];
  body: BodyField[];
  showResolvedBody?: boolean; // new optional flag
  variablesOverride?: Record<string, string>;
  onCreateEnvironment?: () => void;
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

  const interpolateText = (text: string | any, variables: Record<string, string>) => {
    // Convert to string if not already a string
    if (typeof text !== 'string') {
      // For non-string values, try to stringify if it's a primitive or JSON-serializable
      if (text === null || text === undefined) {
        return '';
      }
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
    Object.entries(variables).forEach(([key, value]) => {
      result = result.replace(new RegExp(`{{${key}}}`, 'g'), value);
    });
    return result;
  };

  const getResolvedUrl = () => {
    return interpolateText(url, variables);
  };

  const getResolvedHeaders = () => {
    return headers.map(header => ({
      ...header,
      resolvedValue: interpolateText(header.value, variables)
    }));
  };

  const getResolvedBody = () => {
    return body.map(field => ({
      ...field,
      resolvedValue: interpolateText(field.value, variables)
    }));
  };

  const resolvedUrl = getResolvedUrl();
  const resolvedHeaders = getResolvedHeaders();
  const resolvedBody = getResolvedBody();

  const hasUnresolvedVariables = (text: string) => {
    return /\{\{[^}]+\}\}/.test(text);
  };

  const urlUsesVariables = useMemo(() => hasUnresolvedVariables(url || ''), [url]);
  const resolvedHeadersUsed = useMemo(
    () => resolvedHeaders.filter(h => hasUnresolvedVariables(h.value || '')),
    [resolvedHeaders]
  );

  // Track variable resolution analytics
  useEffect(() => {
    if (!environment) return;
    
    const allText = [url, ...headers.map(h => h.value), ...body.map(b => b.value)].join(' ');
    const variableMatches = allText.match(/\{\{([^}]+)\}\}/g) || [];
    const uniqueVariables = [...new Set(variableMatches.map(match => match.slice(2, -2).trim()))];
    
    if (uniqueVariables.length > 0) {
      const resolvedCount = uniqueVariables.filter(varName => 
        Object.prototype.hasOwnProperty.call(variables, varName)
      ).length;
      const unresolvedCount = uniqueVariables.length - resolvedCount;
      
      trackEnvironmentVariableResolution(
        environment.name,
        uniqueVariables.length,
        resolvedCount,
        unresolvedCount,
        'preview'
      );
    }
  }, [environment, url, headers, body, variables]);

  const toggleExpanded = (id: string) => {
    setExpandedKeys(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const isLongValue = (value: string) => value.length > 32;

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

  return (
    <div className="dh-stack text-fg">
      {/* Empty state when no active environment */}
      {!environment && (
        <div className="rounded-md border border-border bg-bg p-panel">
          <div className="text-sm text-fg">No active environment.</div>
          <div className="text-xs text-muted mb-2">Using Collection and Local variables only.</div>
          <div className="flex items-center gap-3" role="group" aria-label="Empty environment actions">
            <button
              type="button"
              onClick={() => onCreateEnvironment && onCreateEnvironment()}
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
          {/* Ghost example rows */}
          <div className="mt-3 space-y-1">
            {[
              { key: 'base_url', value: 'https://localhost:8080' },
              { key: 'auth_token', value: 'secret' },
            ].map((row) => (
              <button
                key={row.key}
                type="button"
                onClick={() => {
                  // Signal to prefill via a lightweight event; modal can read last suggestion
                  try { localStorage.setItem('dh:lastEnvSuggestion', JSON.stringify(row)); } catch {}
                  onCreateEnvironment?.();
                }}
                className="w-full text-left text-xs text-muted hover:text-fg hover:bg-accent/10 rounded px-2 py-1 font-mono"
                title="Prefill example in new environment"
              >
                {row.key} = {row.value}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* Environment Variables (used only) */}
      {Object.keys(envVarsUsed).length > 0 && (
        <div className="rounded-md border border-border bg-card p-panel">
          <h4 className="text-sm font-semibold text-fg mb-2 flex items-center gap-2">
            <Variable className="h-4 w-4 text-muted" />
            Environment variables
          </h4>
          <div className="space-y-2">
            {Object.entries(envVarsUsed).map(([key, value]) => {
                    const id = `env:${key}`;
                    const expanded = Boolean(expandedKeys[id]);
                    return (
                      <div key={id} className="flex items-center justify-between gap-3 text-xs">
                        <code className="text-accent font-mono whitespace-nowrap">{`{${key}}`}</code>
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono ${expanded ? 'text-fg break-all' : 'text-muted truncate max-w-40'}`}
                            title={value}
                          >
                            {expanded || !isLongValue(value) ? value : `${value.slice(0, 28)}…`}
                          </span>
                          {isLongValue(value) && (
                            <button
                              type="button"
                              className="shrink-0 px-2 py-0.5 rounded border border-border bg-bg text-muted hover:text-fg hover:bg-accent/10"
                              onClick={() => toggleExpanded(id)}
                            >
                              {expanded ? 'Hide' : 'Show'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
              })}
          </div>
        </div>
      )}

      {/* Collection Variables (used only) */}
      {Object.keys(collectionVarsUsed).length > 0 && (
        <div className="rounded-md border border-border bg-card p-panel">
          <h4 className="text-sm font-semibold text-fg mb-2 flex items-center gap-2">
            <Variable className="h-4 w-4 text-muted" />
            Collection variables
          </h4>
          <div className="space-y-2">
            {Object.entries(collectionVarsUsed).map(([key, value]) => {
              const id = `col:${key}`;
              const expanded = Boolean(expandedKeys[id]);
              return (
                <div key={id} className="flex items-center justify-between gap-3 text-xs">
                  <code className="text-accent font-mono whitespace-nowrap">{`{${key}}`}</code>
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-mono ${expanded ? 'text-fg break-all' : 'text-muted truncate max-w-40'}`}
                      title={value}
                    >
                      {expanded || !isLongValue(value) ? value : `${value.slice(0, 28)}…`}
                    </span>
                    {isLongValue(value) && (
                      <button
                        type="button"
                        className="shrink-0 px-2 py-0.5 rounded border border-border bg-bg text-muted hover:text-fg hover:bg-accent/10"
                        onClick={() => toggleExpanded(id)}
                      >
                        {expanded ? 'Hide' : 'Show'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {usedVariableNames.size === 0 && (
        <div className="rounded-md border border-border bg-card p-panel">
          <div className="text-xs text-muted">No variables used in this request.</div>
        </div>
      )}

      {/* URL Preview */}
      {urlUsesVariables && (
        <div className="rounded-md border border-border bg-card p-panel">
          <h4 className="text-sm font-semibold text-fg mb-2 flex items-center gap-2">
            <Eye className="h-4 w-4 text-muted" />
            Resolved URL
          </h4>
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
                    onClick={() => copyToClipboard(resolvedUrl || '')}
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
                <AlertCircle className="h-3.5 w-3.5" />
                <span>Contains unresolved variables</span>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted">No URL specified</p>
        )}
        </div>
      )}

      {/* Headers Preview */}
      {resolvedHeadersUsed.length > 0 && (
        <div className="rounded-md border border-border bg-card p-panel">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h4 className="text-sm font-semibold text-fg flex items-center gap-2">
              <Tags className="h-4 w-4 text-muted" />
              Resolved Headers
            </h4>
            <span className="text-xs text-muted">{resolvedHeadersUsed.length} headers</span>
          </div>
          <div className="space-y-2">
            {resolvedHeadersUsed.map((header, index) => {
              const id = `hdr:${index}:${header.key || 'unnamed'}`;
              const expanded = Boolean(expandedKeys[id]);
              const value = header.resolvedValue || '';
              return (
                <div key={id} className="rounded-md border border-border bg-bg p-panel">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-muted">{header.key || 'Unnamed'}</div>
                    {hasUnresolvedVariables(value) && (
                      <span className="text-xs text-warning-fg">Unresolved</span>
                    )}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className={`min-w-0 text-xs font-mono ${expanded ? 'text-fg break-all' : 'text-muted truncate'}`}>
                      {expanded || !isLongValue(value) ? (value || '(empty)') : `${value.slice(0, 28)}…`}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isLongValue(value) && (
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded border border-border bg-card text-muted hover:text-fg hover:bg-accent/10"
                          onClick={() => toggleExpanded(id)}
                        >
                          {expanded ? 'Hide' : 'Show'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Body Preview (optional) */}
      {showResolvedBody && body.length > 0 && (
        <div className="rounded-md border border-border bg-card p-panel">
          <h4 className="text-sm font-semibold text-fg mb-2">Resolved Body</h4>
          <div className="space-y-1">
            {resolvedBody.map((field, index) => (
              <div key={index} className="text-xs">
                <div className="flex justify-between">
                  <span className="font-mono">{field.path || 'Unnamed'}</span>
                  {hasUnresolvedVariables(field.resolvedValue) && (
                    <span className="text-warning-fg text-xs">Unresolved</span>
                  )}
                </div>
                <code className="block text-xs p-1 rounded font-mono break-all bg-bg border border-border text-fg">
                  {field.resolvedValue || '(empty)'}
                </code>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Variable precedence help (subtle link) */}
      <div className="pt-2">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg"
          onClick={() => setShowPrecedence(v => !v)}
          aria-expanded={showPrecedence}
          aria-controls="dh-variable-precedence"
        >
          <Info className="h-3.5 w-3.5" />
          Variable precedence
        </button>
        {showPrecedence && (
          <div id="dh-variable-precedence" className="mt-2 rounded-md border border-border bg-card p-2 text-xs text-muted space-y-0.5">
            <div>1. Environment variables (highest priority)</div>
            <div>2. Collection variables (base values)</div>
            <div>3. No variables (fallback)</div>
          </div>
        )}
      </div>
    </div>
  );
};
