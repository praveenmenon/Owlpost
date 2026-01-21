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
  const addHeader = () => {
    trackHeadersEditorInteraction('add_header', headers.length + 1);
    onChange([...headers, { key: '', value: '' }]);
  };

  const updateHeader = (index: number, field: 'key' | 'value', value: string) => {
    const newHeaders = [...headers];
    newHeaders[index] = { ...newHeaders[index], [field]: value };
    onChange(newHeaders);
    trackHeadersEditorInteraction('header_update', newHeaders.length);
  };

  const removeHeader = (index: number) => {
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
    <div className="space-y-3">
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

      {headers.length === 0 ? (
        <div className="text-center py-4 text-muted text-sm">
          <p>No headers defined</p>
          <p className="text-xs">Headers will be sent with your request</p>
        </div>
      ) : (
        <div className="space-y-2">
          {headers.map((header, index) => (
            <div key={index} className="grid grid-cols-12 gap-4 items-center">
              <HeaderKeyInput
                value={header.key}
                onChange={(val) => updateHeader(index, 'key', val)}
                suggestions={COMMON_HEADER_KEYS}
                placeholder="Header name (e.g., Authorization)"
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                containerClassName="col-span-3 w-full"
              />
              <VariableAwareInput
                value={header.value}
                onChange={(e) => updateHeader(index, 'value', (e.target as HTMLInputElement).value)}
                placeholder="Header value (supports {{variables}})"
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                containerClassName="col-span-8 w-full"
                variables={variables || {}}
              />
              <div className="col-span-1 flex justify-end">
                <button
                  onClick={() => removeHeader(index)}
                  className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded transition-colors"
                  title="Remove header"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
          {/* Combobox handles suggestions; datalist removed intentionally */}
        </div>
      )}

      {/* Helper text removed per design request */}
    </div>
  );
};
