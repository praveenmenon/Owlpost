import React, { useMemo } from 'react';
import { splitFileNameEnding } from './splitFileNameEnding';

export const TruncatedFileName: React.FC<{ fileName: string; className?: string }> = ({
  fileName,
  className,
}) => {
  const { base, ending } = useMemo(() => splitFileNameEnding(fileName), [fileName]);
  return (
    <span className={`flex min-w-0 ${className || ''}`} title={fileName} aria-label={fileName}>
      <span className="truncate">{base}</span>
      {ending ? <span className="shrink-0">{ending}</span> : null}
    </span>
  );
};
