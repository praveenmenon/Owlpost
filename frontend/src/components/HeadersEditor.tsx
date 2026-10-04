import React from 'react';
import { HeaderKeyInput } from './HeaderKeyInput';
import { VariableAwareInput } from './VariableAwareInput';
import { Plus, Trash2 } from 'lucide-react';
import { HeaderKV } from '../lib/types';
import { trackHeadersEditorInteraction } from '../analytics';

interface HeadersEditorProps {
  headers: HeaderKV[];
  onChange: (headers: HeaderKV[]) => void;
  variables?: Record<string, string>;
}

const EMPTY_HEADER: HeaderKV = { key: '', value: '' };

export const HeadersEditor: React.FC<HeadersEditorProps> = ({ headers, onChange, variables }) => {
  // Common request header suggestions (not exhaustive)
  const COMMON_HEADER_KEYS = [
    'Authorization',
    'Content-Type',
    'Accept',
    'Accept-Encoding',
    'Accept-Language',
    'User-Agent',
    'Cache-Control',
    'Pragma',
    'If-None-Match',
    'If-Match',
    'If-Modified-Since',
    'If-Unmodified-Since',
    'ETag',
    'Origin',
    'Referer',
    'Cookie',
    'X-Request-Id',
    'X-Correlation-Id',
    'X-API-Key',
    // Proto-friendly defaults
    'Accept: application/x-protobuf',
    'Content-Type: application/x-protobuf'
  ];
  const displayHeaders = headers.length > 0 ? headers : [EMPTY_HEADER];

  const addHeader = () => {
    const base = headers.length > 0 ? headers : [{ ...EMPTY_HEADER }];
    trackHeadersEditorInteraction('add_header', base.length + 1);
    onChange([...base, { key: '', value: '' }]);
  };

  const updateHeader = (index: number, field: 'key' | 'value', value: string) => {
    const base = headers.length > 0 ? headers : [{ ...EMPTY_HEADER }];
    const newHeaders = [...base];
    newHeaders[index] = { ...newHeaders[index], [field]: value };
    onChange(newHeaders);
    trackHeadersEditorInteraction('header_update', newHeaders.length);
  };

  const removeHeader = (index: number) => {
    if (headers.length === 0) return;
    trackHeadersEditorInteraction('remove_header', headers.length - 1);
    const newHeaders = headers.filter((_, i) => i !== index);
    onChange(newHeaders);
  };

  const removeEmptyHeaders = () => {
    const newHeaders = headers.filter(header => header.key.trim() || header.value.trim());
    trackHeadersEditorInteraction('cleanup', newHeaders.length);
    onChange(newHeaders);
  };

  return (
    <div className="dh-stack">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-fg">Headers</h3>
        <div className="flex space-x-2">
          <button
            onClick={removeEmptyHeaders}
            className="text-xs text-muted hover:text-fg transition-colors"
          >
            Clean up
          </button>
          <button
            onClick={addHeader}
            className="inline-flex items-center text-xs text-accent hover:text-accent/90 transition-colors"
          >
            <Plus className="h-3 w-3 mr-1" />
            Add Header
          </button>
        </div>
      </div>

      <div className="space-y-row">
        {displayHeaders.map((header, index) => (
          <div key={index} className="grid grid-cols-12 gap-grid items-center">
            <HeaderKeyInput
              value={header.key}
              onChange={(val) => updateHeader(index, 'key', val)}
              suggestions={COMMON_HEADER_KEYS}
              placeholder="Header name (e.g., Authorization)"
              className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
              containerClassName="col-span-3 w-full"
            />
            <VariableAwareInput
              value={header.value}
              onChange={(e) => updateHeader(index, 'value', (e.target as HTMLInputElement).value)}
              placeholder="Header value (supports {{variables}})"
              className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
              containerClassName="col-span-8 w-full"
              variables={variables || {}}
            />
            <div className="col-span-1 flex justify-end">
              <button
                type="button"
                disabled={headers.length === 0}
                onClick={() => removeHeader(index)}
                className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded-sm transition-colors disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-muted"
                title="Remove header"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Helper text removed per design request */}
    </div>
  );
};
