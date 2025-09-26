import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, AlertCircle } from 'lucide-react';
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
  const getVariables = () => {
    if (variablesOverride) return variablesOverride;
    const variables: Record<string, string> = {};
    
    // Collection variables (base)
    if (collection?.variables) {
      Object.assign(variables, collection.variables);
    }
    
    // Environment variables (override collection)
    if (environment?.variables) {
      Object.assign(variables, environment.variables);
    }
    
    return variables;
  };

  const interpolateText = (text: string, variables: Record<string, string>) => {
    let result = text;
    Object.entries(variables).forEach(([key, value]) => {
      result = result.replace(new RegExp(`{{${key}}}`, 'g'), value);
    });
    return result;
  };

  const getResolvedUrl = () => {
    const variables = getVariables();
    return interpolateText(url, variables);
  };

  const getResolvedHeaders = () => {
    const variables = getVariables();
    return headers.map(header => ({
      ...header,
      resolvedValue: interpolateText(header.value, variables)
    }));
  };

  const getResolvedBody = () => {
    const variables = getVariables();
    return body.map(field => ({
      ...field,
      resolvedValue: interpolateText(field.value, variables)
    }));
  };

  const variables = getVariables();
  const resolvedUrl = getResolvedUrl();
  const resolvedHeaders = getResolvedHeaders();
  const resolvedBody = getResolvedBody();

  const hasUnresolvedVariables = (text: string) => {
    return /\{\{[^}]+\}\}/.test(text);
  };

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

  return (
    <div className="space-y-4 text-fg">
      {/* Empty state when no active environment */}
      {!environment && (
        <div className="rounded-md border border-border bg-bg p-3">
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
                  onCreateEnvironment && onCreateEnvironment();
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
      {/* Available Variables */}
      <div className="pt-1">
        <h4 className="text-xs font-medium text-muted mb-1">Available Variables</h4>
        {Object.keys(variables).length === 0 ? (
          <p className="text-xs text-muted">No variables defined</p>
        ) : (
          <div className="space-y-1">
            {Object.entries(variables).map(([key, value]) => (
              <div key={key} className="flex justify-between text-xs">
                <code className="text-accent font-mono">{`{${key}}`}</code>
                <span className="text-muted truncate max-w-32" title={value}>
                  {value}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* URL Preview */}
      <div className="pt-1">
        <h4 className="text-xs font-medium text-muted mb-1 flex items-center">
          <Eye className="h-3 w-3 mr-1" />
          Resolved URL
        </h4>
        {url ? (
          <div className="space-y-1">
            <div className="text-xs text-muted">Template:</div>
            <code className="block text-xs bg-card border border-border p-2 rounded font-mono break-all">
              {url}
            </code>
            <div className="text-xs text-muted">Resolved:</div>
            <code className={`block text-xs p-2 rounded font-mono break-all ${
              hasUnresolvedVariables(resolvedUrl) 
                ? 'bg-warning/20 text-warning-fg border border-warning/30' 
                : 'bg-success/20 text-success-fg border border-success/30'
            }`}>
              {resolvedUrl || 'No URL specified'}
            </code>
            {hasUnresolvedVariables(resolvedUrl) && (
              <div className="flex items-center text-xs text-warning-fg">
                <AlertCircle className="h-3 w-3 mr-1" />
                Contains unresolved variables
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted">No URL specified</p>
        )}
      </div>

      {/* Headers Preview */}
      {headers.length > 0 && (
        <div className="pt-1">
          <h4 className="text-xs font-medium text-muted mb-1">Resolved Headers</h4>
          <div className="space-y-1">
            {resolvedHeaders.map((header, index) => (
              <div key={index} className="text-xs">
                <div className="flex justify-between">
                  <span className="font-medium">{header.key || 'Unnamed'}</span>
                  {hasUnresolvedVariables(header.resolvedValue) && (
                    <span className="text-warning-fg text-xs">Unresolved</span>
                  )}
                </div>
                <code className={`block text-xs p-1 rounded font-mono break-all ${
                  hasUnresolvedVariables(header.resolvedValue) 
                    ? 'bg-warning/20 text-warning-fg border border-warning/30' 
                    : 'bg-success/20 text-success-fg border border-success/30'
                }`}>
                  {header.resolvedValue || '(empty)'}
                </code>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Body Preview (optional) */}
      {showResolvedBody && body.length > 0 && (
        <div className="pt-1">
          <h4 className="text-xs font-medium text-muted mb-1">Resolved Body</h4>
          <div className="space-y-1">
            {resolvedBody.map((field, index) => (
              <div key={index} className="text-xs">
                <div className="flex justify-between">
                  <span className="font-mono">{field.path || 'Unnamed'}</span>
                  {hasUnresolvedVariables(field.resolvedValue) && (
                    <span className="text-warning-fg text-xs">Unresolved</span>
                  )}
                </div>
                <code className={`block text-xs p-1 rounded font-mono break-all ${
                  hasUnresolvedVariables(field.resolvedValue) 
                    ? 'bg-warning/20 text-warning-fg border border-warning/30' 
                    : 'bg-success/20 text-success-fg border border-success/30'
                }`}>
                  {field.resolvedValue || '(empty)'}
                </code>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Variable Precedence Info */}
      <div className="bg-accent/10 border border-accent/30 rounded-md p-2">
        <h4 className="text-xs font-medium text-accent-fg mb-1">Variable Precedence</h4>
        <div className="text-xs text-accent-fg space-y-0.5">
          <p>1. Environment variables (highest priority)</p>
          <p>2. Collection variables (base values)</p>
          <p>3. No variables (fallback)</p>
        </div>
      </div>
    </div>
  );
};
