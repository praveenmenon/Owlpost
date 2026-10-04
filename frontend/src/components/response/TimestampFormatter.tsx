import React from 'react';
import clsx from 'clsx';
import { formatTimestamp, isTimestamp } from './timestamp';

interface TimestampFormatterProps {
  value: string;
  className?: string;
}

export const TimestampFormatter: React.FC<TimestampFormatterProps> = ({ value, className }) => {
  if (!isTimestamp(value)) return null;
  
  const formatted = formatTimestamp(value);
  
  return (
    <span className={clsx('text-json-oneof text-xs ml-2 bg-json-oneof/15 px-2 py-0.5 rounded-sm', className)}>
      📅 {formatted}
    </span>
  );
};
