import React from 'react';
import clsx from 'clsx';

interface ProtoInfoBarProps {
  messageType: string;
  fieldCount: number;
}

export const ProtoInfoBar: React.FC<ProtoInfoBarProps> = ({ messageType, fieldCount }) => {
  return (
    <div className="flex items-center gap-4 px-4 py-2 bg-json-oneof/8 border-b border-json-oneof/15 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-muted">Message:</span>
        <span className="text-json-oneof font-mono font-medium">{messageType}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-muted">Fields:</span>
        <span className="text-fg font-medium">{fieldCount} populated</span>
      </div>
    </div>
  );
};
