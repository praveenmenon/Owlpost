import React from 'react';
import clsx from 'clsx';

export function isTimestamp(value: string): boolean {
  if (typeof value !== 'string') return false;
  const patterns = [
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
  ];
  return patterns.some(p => p.test(value));
}

export function formatTimestamp(value: string): string {
  try {
    const date = new Date(value);
    if (isNaN(date.getTime())) return value;
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return value;
  }
}

interface TimestampFormatterProps {
  value: string;
  className?: string;
}

export const TimestampFormatter: React.FC<TimestampFormatterProps> = ({ value, className }) => {
  if (!isTimestamp(value)) return null;
  
  const formatted = formatTimestamp(value);
  
  return (
    <span className={clsx('text-json-oneof text-xs ml-2 bg-json-oneof/15 px-2 py-0.5 rounded', className)}>
      📅 {formatted}
    </span>
  );
};
