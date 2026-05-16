import React from 'react';
import { Plus, Trash2, ArrowUp, Zap } from 'lucide-react';
import { BodyField, MessageField } from '../lib/types';
import { trackBodyEditorInteraction } from '../analytics';

interface BodyEditorProps {
  body: BodyField[];
  onChange: (body: BodyField[]) => void;
  protoMessage?: string;
  messageFields?: MessageField[];
  onGenerateFromProto?: (fields: MessageField[]) => void;
  onFillSample?: () => void;
  onClearAll?: () => void;
  showHeader?: boolean;
  showToolbarWhenHeaderHidden?: boolean;
}

export const BodyEditor: React.FC<BodyEditorProps> = ({ 
  body, 
  onChange, 
  protoMessage, 
  messageFields, 
  onGenerateFromProto,
  onFillSample,
  onClearAll,
  showHeader = true,
  showToolbarWhenHeaderHidden = false,
}) => {
  const addField = () => {
    trackBodyEditorInteraction('add_field', body.length + 1, !!protoMessage);
    onChange([...body, { path: '', value: '' }]);
  };

  const updateField = (index: number, field: 'path' | 'value', value: string) => {
    const newBody = [...body];
    newBody[index] = { ...newBody[index], [field]: value };
    onChange(newBody);
    trackBodyEditorInteraction('field_update', newBody.length, !!protoMessage);
  };

  const removeField = (index: number) => {
    trackBodyEditorInteraction('remove_field', body.length - 1, !!protoMessage);
    const newBody = body.filter((_, i) => i !== index);
    onChange(newBody);
  };

  const removeEmptyFields = () => {
    const newBody = body.filter(field => field.path.trim() || field.value.trim());
    trackBodyEditorInteraction('cleanup', newBody.length, !!protoMessage);
    onChange(newBody);
  };

  const toolbarActions = (
    <div className="flex space-x-2">
      {protoMessage && onGenerateFromProto && (
        <button
          onClick={() => {
            if (messageFields && messageFields.length > 0) {
              trackBodyEditorInteraction('generate_from_proto', messageFields.length, true);
              onGenerateFromProto(messageFields);
            }
          }}
          disabled={!messageFields || messageFields.length === 0}
          className={`inline-flex items-center text-xs ${(!messageFields || messageFields.length === 0) ? 'text-muted cursor-not-allowed' : 'text-accent hover:text-accent/90'} transition-colors`}
          title={!messageFields || messageFields.length === 0 ? 'Loading proto fields…' : 'Generate fields from protobuf message'}
        >
          <Zap className="h-3 w-3 mr-1" />
          Generate from Proto
        </button>
      )}
      {onFillSample && (
        <button
          onClick={() => {
            trackBodyEditorInteraction('fill_sample', body.length, !!protoMessage);
            onFillSample();
          }}
          className="text-xs text-muted hover:text-fg transition-colors"
          title="Fill request body with realistic sample values"
        >
          Fill sample
        </button>
      )}
      {onClearAll && (
        <button
          onClick={() => {
            trackBodyEditorInteraction('clear_all', 0, !!protoMessage);
            onClearAll();
          }}
          className="text-xs text-muted hover:text-danger transition-colors"
          title="Clear all request body fields"
        >
          Clear all
        </button>
      )}
      <button
        onClick={removeEmptyFields}
        className="text-xs text-muted hover:text-fg transition-colors"
      >
        Clean up
      </button>
      <button
        onClick={addField}
        className="inline-flex items-center text-xs text-accent hover:text-accent/90 transition-colors"
      >
        <Plus className="h-3 w-3 mr-1" />
        Add Field
      </button>
    </div>
  );

  return (
    <div className="space-y-3">
      {showHeader && (
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-fg">Request Body</h3>
          {toolbarActions}
        </div>
      )}
      {!showHeader && showToolbarWhenHeaderHidden && (
        <div className="flex items-center justify-end">{toolbarActions}</div>
      )}

      {body.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 px-4 min-h-[200px]">
          {!protoMessage ? (
            <div className="text-center space-y-2">
              <ArrowUp className="h-6 w-6 text-muted mx-auto mb-2" />
              <p className="text-sm text-muted">
                Choose a Request Message Type above to get started
              </p>
            </div>
          ) : (
            <div className="text-center text-sm text-muted">
              No fields available
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {body.map((field, index) => (
            <div key={index} className="flex items-center space-x-2">
              <input
                type="text"
                value={field.path}
                onChange={(e) => updateField(index, 'path', e.target.value)}
                placeholder="Field path (e.g., user.email)"
                className="flex-1 border border-border rounded-md px-3 py-2 text-sm font-mono bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
              <input
                type="text"
                value={field.value}
                onChange={(e) => updateField(index, 'value', e.target.value)}
                placeholder="Value (supports {{variables}})"
                className="flex-1 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
              <button
                onClick={() => removeField(index)}
                className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded transition-colors"
                title="Remove field"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
