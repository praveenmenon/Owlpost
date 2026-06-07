import React from 'react';

interface ProtoInfoBarProps {
  messageType: string;
  fieldCount: number;
}

export const ProtoInfoBar: React.FC<ProtoInfoBarProps> = ({ messageType, fieldCount }) => {
  return (
    <div className="flex items-center gap-grid px-panel py-row bg-json-oneof/8 border-b border-json-oneof/15 text-xs">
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
