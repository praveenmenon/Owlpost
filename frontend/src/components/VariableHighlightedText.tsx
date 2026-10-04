import React, { useMemo } from 'react';
import { findVariableSpans } from '../lib/variables';

interface VariableHighlightedTextProps {
  text: string;
  variables?: Record<string, string>;
  className?: string;
}

export const VariableHighlightedText: React.FC<VariableHighlightedTextProps> = ({
  text,
  variables = {},
  className = 'font-mono text-xs text-muted truncate',
}) => {
  const parts = useMemo(() => {
    const input = String(text ?? '');
    const spans = findVariableSpans(input);
    if (spans.length === 0) return [{ text: input }];

    const result: Array<{ text: string; isVar?: boolean; known?: boolean }> = [];
    let last = 0;
    for (const span of spans) {
      if (span.from > last) result.push({ text: input.slice(last, span.from) });
      result.push({
        text: input.slice(span.from, span.to),
        isVar: true,
        known: Object.prototype.hasOwnProperty.call(variables, span.name),
      });
      last = span.to;
    }
    if (last < input.length) result.push({ text: input.slice(last) });
    return result;
  }, [text, variables]);

  return (
    <span className={className}>
      {parts.map((part, index) =>
        part.isVar ? (
          <span
            key={`${part.text}-${index}`}
            className={part.known ? 'bg-success/25 text-success font-medium rounded-[3px]' : 'bg-warning/25 text-warning font-medium rounded-[3px]'}
          >
            {part.text}
          </span>
        ) : (
          <span key={`${part.text}-${index}`}>{part.text}</span>
        ),
      )}
    </span>
  );
};
