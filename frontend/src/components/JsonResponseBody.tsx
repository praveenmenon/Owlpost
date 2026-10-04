import React from 'react';
import { AlertCircle } from 'lucide-react';
import { EnhancedJsonViewer } from './EnhancedJsonViewer';
import { pickJsonResponseBody } from '../lib/jsonResponseBody';

interface JsonResponseBodyProps {
  decoded?: string;
  raw?: string;
}

export const JsonResponseBody: React.FC<JsonResponseBodyProps> = ({ decoded, raw }) => {
  const parsed = React.useMemo(() => pickJsonResponseBody(decoded, raw), [decoded, raw]);

  if (parsed.ok) {
    return (
      <div className="flex-1 min-h-0 rounded-md border border-border overflow-hidden">
        <EnhancedJsonViewer data={parsed.data} showLineNumbers={true} />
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
        <pre className="p-3 text-xs font-mono whitespace-pre-wrap wrap-break-word">{raw}</pre>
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
