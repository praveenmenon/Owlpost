import React from 'react';
import clsx from 'clsx';
import type { JsonNode } from './JsonTreeView';
import { CollapseButton } from './CollapseButton';
import { TypeHint } from './TypeHint';
import { TimestampFormatter } from './TimestampFormatter';
import { CopyValueButton } from './CopyValueButton';
import { JSON_EDITOR_LINE_HEIGHT_CLASS, jsonEditorGutterClassName } from './jsonEditorLayout';

interface JsonLineProps {
  node: JsonNode;
  lineNumber: number;
  showLineNumbers: boolean;
  showTypes: boolean;
  formatDates: boolean;
  isMatch: boolean;
  /** True when this line is the active result (e.g. "2 of 5") — gets a stronger highlight */
  isCurrentMatch?: boolean;
  onToggleCollapse: (path: string[]) => void;
  onCopyValue: (value: any) => void;
  isOpeningBrace?: boolean;
  isClosingBrace?: boolean;
  isCollapsed?: boolean;
  childCount?: number;
  isLast?: boolean;
  /** Ref for scroll-into-view when this line is the current search match */
  scrollRef?: React.Ref<HTMLDivElement>;
  /** When set, show this as the root message type name before the opening brace (e.g. demo.v1.CreateUserResponse) */
  rootTypeName?: string;
}

const renderValue = (node: JsonNode): React.ReactNode => {
  const { value, type } = node;
  
  if (type === 'null') {
    return <span className="text-response-null italic">null</span>;
  }
  
  if (type === 'boolean') {
    return <span className="text-response-boolean">{String(value)}</span>;
  }
  
  if (type === 'number') {
    return <span className="text-response-number">{String(value)}</span>;
  }
  
  if (type === 'string') {
    return <span className="text-response-string">"{String(value)}"</span>;
  }
  
  return <span className="text-fg">{String(value)}</span>;
};

const renderIndentGuides = (depth: number): React.ReactNode => {
  if (depth <= 0) return null;
  const guides = Array.from({ length: depth });
  return (
    <div className="flex items-stretch self-stretch shrink-0">
      {guides.map((_, i) => (
        <div
          key={i}
          className={clsx(
            'w-7 border-l border-json-brace/40 hover:border-accent/60 transition-colors',
          )}
        />
      ))}
    </div>
  );
};

export const JsonLine: React.FC<JsonLineProps> = ({
  node,
  lineNumber,
  showLineNumbers,
  showTypes,
  formatDates,
  isMatch,
  isCurrentMatch = false,
  onToggleCollapse,
  onCopyValue: _onCopyValue,
  isOpeningBrace = false,
  isClosingBrace = false,
  isCollapsed = false,
  childCount,
  isLast = false,
  scrollRef,
  rootTypeName,
}) => {
  const { key, value, type, path, depth, isTimestamp: nodeIsTimestamp } = node;
  // Show collapse button on opening braces or when collapsed (to allow expanding). Root (response type name) is never collapsible.
  const showCollapseButton = !rootTypeName && (isOpeningBrace || (isCollapsed && childCount !== undefined));
  const renderGutter = showLineNumbers || showCollapseButton;
  
  return (
    <div
      ref={scrollRef}
      className={clsx(
        'group flex items-center transition-colors',
        JSON_EDITOR_LINE_HEIGHT_CLASS,
        'hover:bg-json-row-hover',
        isCurrentMatch && 'bg-accent/20 ring-1 ring-inset ring-accent/50',
        isMatch && !isCurrentMatch && 'bg-warning/10',
        nodeIsTimestamp && formatDates && 'bg-json-oneof/5'
      )}
    >
      {/* Gutter - Collapse chevron then line number */}
      {renderGutter && (
        <div className={jsonEditorGutterClassName}>
          {showCollapseButton && (
            <CollapseButton
              isCollapsed={isCollapsed}
              onClick={() => onToggleCollapse(path)}
              className="mr-0"
            />
          )}
          {showLineNumbers && lineNumber > 0 && (
            <span className="text-muted">{lineNumber}</span>
          )}
        </div>
      )}
      
      {/* Indent Guides - Vertical lines connecting braces */}
      {renderIndentGuides(depth)}
      
      {/* Content - Keys align after guides (match request body: minimal gap after guide) */}
      <div 
        className="flex-1 flex flex-wrap items-center gap-2 min-w-0"
        style={{ paddingRight: '12px' }}
      >
        {/* Key - Show for opening braces too (for nested objects/arrays) */}
        {key !== null && !isClosingBrace && (
          <>
            <span className="text-response-key shrink-0">"{key}"</span>
            <span className="text-response-punctuation shrink-0">:</span>
            <span className="text-response-punctuation mr-1 shrink-0"> </span>
          </>
        )}
        
        {/* Value - Only for non-brace lines */}
        {!isOpeningBrace && !isClosingBrace && (
          <>
            {/* Value and comma - allow wrapping for long strings */}
            <span className="break-all min-w-0 max-w-full">
              {renderValue(node)}
              {!isLast && <span className="text-response-punctuation ml-0">,</span>}
            </span>
            {/* Copy Button - right after value */}
            <CopyValueButton value={value} />
            
            {/* Spacer to push metadata to the right */}
            <span className="flex-1 min-w-[100px]" />
            
            {/* Timestamp Formatter */}
            {formatDates && nodeIsTimestamp && typeof value === 'string' && (
              <TimestampFormatter value={value} />
            )}
            
            {/* Type Hint */}
            {showTypes && (
              <TypeHint protoField={node.protoField} protoType={node.protoType} />
            )}
          </>
        )}
        
        {/* Opening/Closing Braces */}
        {(isOpeningBrace || isClosingBrace) && (
          <>
            {isOpeningBrace && rootTypeName && (
              <span className="text-json-subtle/60 font-mono text-xs truncate mr-2" title={rootTypeName}>
                {rootTypeName}
              </span>
            )}
            <span className="text-response-punctuation">
              {isOpeningBrace ? (type === 'array' ? '[' : '{') : (type === 'array' ? ']' : '}')}
            </span>
            {/* Comment on opening brace when collapsed */}
            {isOpeningBrace && isCollapsed && childCount !== undefined && (
              <span className="text-muted ml-2">
                // {childCount} {childCount === 1 ? 'field' : 'fields'}
              </span>
            )}
            {/* Spacer for opening brace type hints */}
            {isOpeningBrace && (
              <span className="flex-1 min-w-[100px]" />
            )}
            {/* Type Hint for opening braces (arrays/objects) */}
            {isOpeningBrace && showTypes && (
              <TypeHint protoField={node.protoField} protoType={node.protoType} />
            )}
            {/* Comma after closing brace if not last item */}
            {isClosingBrace && !isLast && (
              <span className="text-response-punctuation">,</span>
            )}
          </>
        )}
      </div>
    </div>
  );
};
