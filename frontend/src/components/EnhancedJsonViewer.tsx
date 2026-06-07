import React, { useState, useMemo, useEffect, useCallback } from 'react';
import clsx from 'clsx';
import type { MessageSchemaMeta } from '../lib/types';
import { protoApi } from '../lib/api';
import { ResponseToolbar } from './response/ResponseToolbar';
import { JsonTreeView } from './response/JsonTreeView';

export interface DecodedToolbarActions {
  /** False when no proto schema — type hints cannot be rendered (e.g. plain HTTP JSON). */
  canToggleTypes: boolean;
  showTypes: boolean;
  onToggleTypes: () => void;
  formatDates: boolean;
  onToggleFormatDates: () => void;
  onToggleExpandCollapse: () => void;
  isAllExpanded: boolean;
  onCopy: () => void;
  copied: boolean;
  /** Search (rendered in panel header when provided) */
  searchQuery: string;
  onSearchChange: (query: string) => void;
  matchCount: number;
  currentMatchIndex: number;
  onNextMatch: () => void;
  onPrevMatch: () => void;
}

interface EnhancedJsonViewerProps {
  data: any;
  schema?: MessageSchemaMeta | null;
  responseType?: string;
  showLineNumbers?: boolean;
  className?: string;
  /** When set, toolbar action buttons are not rendered here; parent can render them (e.g. in panel header) */
  onToolbarActionsReady?: (actions: DecodedToolbarActions) => void;
  /** When set, use these instead of internal state (e.g. for server stream rows so one toolbar controls all) */
  controlledShowTypes?: boolean;
  controlledFormatDates?: boolean;
  onShowTypesChange?: (value: boolean) => void;
  onFormatDatesChange?: (value: boolean) => void;
  /** When set, nested schema fetches use this collection so backend loads collection protos */
  collectionId?: string | null;
}

export const EnhancedJsonViewer: React.FC<EnhancedJsonViewerProps> = ({
  data,
  schema,
  responseType,
  showLineNumbers = true,
  className,
  onToolbarActionsReady,
  controlledShowTypes,
  controlledFormatDates,
  onShowTypesChange,
  onFormatDatesChange,
  collectionId,
}) => {
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [internalShowTypes, setInternalShowTypes] = useState(true);
  const [internalFormatDates, setInternalFormatDates] = useState(true);
  const showTypes = controlledShowTypes !== undefined ? controlledShowTypes : internalShowTypes;
  const formatDates = controlledFormatDates !== undefined ? controlledFormatDates : internalFormatDates;
  const setShowTypes = onShowTypesChange ?? setInternalShowTypes;
  const setFormatDates = onFormatDatesChange ?? setInternalFormatDates;
  const [matchedPaths, setMatchedPaths] = useState<string[]>([]);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(-1);
  const [schemaCache, setSchemaCache] = useState<Map<string, MessageSchemaMeta>>(new Map());
  const [copied, setCopied] = useState(false);

  // Pre-fetch all nested schemas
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
          // Skip map entry types (synthetic types that don't exist as real messages)
          const isMapEntry = field.cardinality === 'map' || 
                            field.map !== undefined ||
                            (field.messageFqmn.endsWith('Entry') && field.messageFqmn.includes('.'));
          
          if (isMapEntry) {
            continue; // Skip fetching map entry schemas
          }
          
          try {
            const nestedSchema = await protoApi.getMessageSchema(field.messageFqmn, collectionId ?? undefined);
            cache.set(field.messageFqmn, nestedSchema);
            // Recursively fetch nested schemas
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

  // Search functionality: reset match state when query or data changes.
  // Use functional updates so we don't trigger re-renders when state is already empty (avoids
  // infinite loop when `data` is an unstable reference from parent).
  useEffect(() => {
    setMatchedPaths((prev) => (prev.length === 0 ? prev : []));
    setCurrentMatchIndex((prev) => (prev === -1 ? prev : -1));
  }, [searchQuery, data]);

  // Auto-expand collapsed sections containing matches
  useEffect(() => {
    if (matchedPaths.length === 0) return;

    setCollapsedPaths(prev => {
      const next = new Set(prev);
      matchedPaths.forEach(path => {
        // Expand all parent paths
        const parts = path.split('.');
        for (let i = 1; i < parts.length; i++) {
          const parentPath = parts.slice(0, i).join('.');
          next.delete(parentPath);
        }
      });
      return next;
    });
  }, [matchedPaths]);

  const handleToggleCollapse = useCallback((path: string[]) => {
    // Root (response type name line) is never collapsible
    if (path.length === 0) return;
    const pathKey = path.join('.');
    setCollapsedPaths(prev => {
      const next = new Set(prev);
      if (next.has(pathKey)) {
        next.delete(pathKey);
      } else {
        next.add(pathKey);
      }
      return next;
    });
  }, []);

  // Calculate all possible paths for collapse detection
  const allPaths = useMemo(() => {
    const paths = new Set<string>();
    
    function collectPaths(obj: any, currentPath: string[] = []) {
      if (obj === null || typeof obj !== 'object') return;
      
      const entries = Array.isArray(obj)
        ? obj.map((v, i) => [String(i), v] as [string, any])
        : Object.entries(obj);
      
      for (const [key, value] of entries) {
        const path = [...currentPath, key];
        const pathKey = path.join('.');
        
        if (typeof value === 'object' && value !== null) {
          paths.add(pathKey);
          collectPaths(value, path);
        }
      }
    }
    
    collectPaths(data);
    return paths;
  }, [data]);

  // Determine if everything is expanded (no collapsed paths)
  const isAllExpanded = collapsedPaths.size === 0;

  const handleToggleExpandCollapse = useCallback(() => {
    if (isAllExpanded) {
      // Collapse all
      setCollapsedPaths(allPaths);
    } else {
      // Expand all
      setCollapsedPaths(new Set());
    }
  }, [isAllExpanded, allPaths]);

  const handleCopy = useCallback(async () => {
    try {
      const jsonString = JSON.stringify(data, null, 2);
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
    }
  }, [data]);

  const handleToggleTypes = useCallback(() => setShowTypes(!showTypes), [showTypes, setShowTypes]);
  const handleToggleFormatDates = useCallback(() => setFormatDates(!formatDates), [formatDates, setFormatDates]);

  const handleCopyValue = useCallback(() => {
    // Handled by CopyValueButton component
  }, []);

  const handleNextMatch = useCallback(() => {
    if (matchedPaths.length === 0) return;
    setCurrentMatchIndex(prev => (prev + 1) % matchedPaths.length);
  }, [matchedPaths.length]);

  const handlePrevMatch = useCallback(() => {
    if (matchedPaths.length === 0) return;
    setCurrentMatchIndex(prev => (prev - 1 + matchedPaths.length) % matchedPaths.length);
  }, [matchedPaths.length]);

  // Search for matches
  const searchMatches = useMemo(() => {
    if (!searchQuery.trim() || !data) return [];
    
    // Simple search implementation
    const matches: string[] = [];
    const lowerQuery = searchQuery.toLowerCase();
    
    function search(obj: any, path: string[] = []) {
      if (obj === null || typeof obj !== 'object') {
        const str = String(obj).toLowerCase();
        if (str.includes(lowerQuery)) {
          matches.push(path.join('.'));
        }
        return;
      }
      
      const entries = Array.isArray(obj)
        ? obj.map((v, i) => [String(i), v] as [string, any])
        : Object.entries(obj);
      
      for (const [key, value] of entries) {
        const newPath = [...path, key];
        const keyMatch = key.toLowerCase().includes(lowerQuery);
        
        if (keyMatch) {
          matches.push(newPath.join('.'));
        }
        
        if (typeof value === 'object' && value !== null) {
          search(value, newPath);
        } else {
          const valueStr = String(value).toLowerCase();
          if (valueStr.includes(lowerQuery)) {
            matches.push(newPath.join('.'));
          }
        }
      }
    }
    
    search(data);
    return matches;
  }, [data, searchQuery]);

  // Sync searchMatches to state only when content actually changed (avoid loop when searchMatches is new array ref).
  useEffect(() => {
    setMatchedPaths((prev) => {
      if (prev.length !== searchMatches.length || searchMatches.some((p, i) => prev[i] !== p)) return searchMatches;
      return prev;
    });
    setCurrentMatchIndex((prev) => {
      if (searchMatches.length > 0 && prev < 0) return 0;
      if (searchMatches.length === 0 && prev !== -1) return -1;
      return prev;
    });
  }, [searchMatches]);

  // Expose toolbar actions (including search) to parent when decoded tab renders header in panel
  useEffect(() => {
    if (!onToolbarActionsReady) return;
    onToolbarActionsReady({
      canToggleTypes: Boolean(schema),
      showTypes,
      onToggleTypes: handleToggleTypes,
      formatDates,
      onToggleFormatDates: handleToggleFormatDates,
      onToggleExpandCollapse: handleToggleExpandCollapse,
      isAllExpanded,
      onCopy: handleCopy,
      copied,
      searchQuery,
      onSearchChange: setSearchQuery,
      matchCount: matchedPaths.length,
      currentMatchIndex: currentMatchIndex,
      onNextMatch: handleNextMatch,
      onPrevMatch: handlePrevMatch,
    });
  }, [onToolbarActionsReady, schema, showTypes, formatDates, isAllExpanded, copied, handleToggleExpandCollapse, handleCopy, handleToggleTypes, handleToggleFormatDates, searchQuery, matchedPaths.length, currentMatchIndex, handleNextMatch, handlePrevMatch]);

  return (
    <div className={clsx('flex flex-col h-full bg-card', className)}>
      {/* Toolbar: only when parent does not render it (no onToolbarActionsReady) */}
      {!onToolbarActionsReady && (
        <ResponseToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          canToggleTypes={Boolean(schema)}
          showTypes={showTypes}
          onToggleTypes={handleToggleTypes}
          formatDates={formatDates}
          onToggleFormatDates={handleToggleFormatDates}
          onToggleExpandCollapse={handleToggleExpandCollapse}
          isAllExpanded={isAllExpanded}
          onCopy={handleCopy}
          copied={copied}
          matchCount={matchedPaths.length}
          currentMatchIndex={currentMatchIndex}
          onNextMatch={handleNextMatch}
          onPrevMatch={handlePrevMatch}
        />
      )}

      {/* JSON Tree View */}
      <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
        <JsonTreeView
          data={data}
          schema={schema}
          schemaCache={schemaCache}
          responseType={responseType}
          collapsedPaths={collapsedPaths}
          searchQuery={searchQuery}
          showTypes={showTypes}
          formatDates={formatDates}
          showLineNumbers={showLineNumbers}
          matchedPaths={matchedPaths}
          currentMatchIndex={currentMatchIndex}
          onToggleCollapse={handleToggleCollapse}
          onCopyValue={handleCopyValue}
        />
      </div>
    </div>
  );
};
