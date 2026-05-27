import React from 'react';
import { AlertCircle } from 'lucide-react';
import { EnhancedJsonViewer } from './EnhancedJsonViewer';

interface JsonResponseBodyProps {
  decoded?: string;
  raw?: string;
}

function tryParse(value: string | undefined): unknown | null {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export const JsonResponseBody: React.FC<JsonResponseBodyProps> = ({ decoded, raw }) => {
  const parsedDecoded = React.useMemo(() => tryParse(decoded), [decoded]);
  const parsedRaw = React.useMemo(() => tryParse(raw), [raw]);
  const data = parsedDecoded ?? parsedRaw;

  if (data && typeof data === 'object') {
    return (
      <div className="flex-1 min-h-0 rounded-md border border-border overflow-hidden">
        <EnhancedJsonViewer data={data} showLineNumbers={true} />
      </div>
    );
  }

  if (raw && raw.trim()) {
    return (
      <div className="flex-1 min-h-0 rounded-md border border-border overflow-auto custom-scrollbar bg-card">
        <div className="px-3 py-2 text-xs text-warning-fg bg-warning/10 border-b border-warning/20 inline-flex items-center gap-1">
          <AlertCircle className="h-3.5 w-3.5" />
          Response is not valid JSON. Showing raw output.
        </div>
        <pre className="p-3 text-xs font-mono whitespace-pre-wrap break-words">{raw}</pre>
      </div>
    );
  }

  return (
    <div className="h-full flex items-center justify-center text-muted">
      <div className="text-center">
        <p className="text-sm">No response body</p>
        <p className="text-xs">Send a request to view response data.</p>
      </div>
    </div>
  );
};
