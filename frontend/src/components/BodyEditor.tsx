import React from 'react';
import { Plus, Trash2, Info, Zap } from 'lucide-react';
import { BodyField, MessageField } from '../lib/types';

interface BodyEditorProps {
  body: BodyField[];
  onChange: (body: BodyField[]) => void;
  protoMessage?: string;
  messageFields?: MessageField[];
  onGenerateFromProto?: (fields: MessageField[]) => void;
  showHeader?: boolean;
}

export const BodyEditor: React.FC<BodyEditorProps> = ({ 
  body, 
  onChange, 
  protoMessage, 
  messageFields, 
  onGenerateFromProto,
  showHeader = true,
}) => {
  const addField = () => {
    onChange([...body, { path: '', value: '' }]);
  };

  const updateField = (index: number, field: 'path' | 'value', value: string) => {
    const newBody = [...body];
    newBody[index] = { ...newBody[index], [field]: value };
    onChange(newBody);
  };

  const removeField = (index: number) => {
    const newBody = body.filter((_, i) => i !== index);
    onChange(newBody);
  };

  const removeEmptyFields = () => {
    const newBody = body.filter(field => field.path.trim() || field.value.trim());
    onChange(newBody);
  };

  const getGuidanceText = () => {
    if (protoMessage && messageFields && messageFields.length > 0) {
      return "Fields are auto-generated from your selected message type";
    }
    return "Select a Request Message Type above to see available fields";
  };

  const getSubText = () => {
    if (protoMessage && messageFields && messageFields.length > 0) {
      return "Once you choose a message type, fields will be auto-generated based on your .proto definition";
    }
    return "Once you choose a message type, fields will be auto-generated based on your .proto definition";
  };

  return (
    <div className="space-y-3">
      {showHeader && (
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-fg">Request Body</h3>
          <div className="flex space-x-2">
            {protoMessage && onGenerateFromProto && (
              <button
                onClick={() => messageFields && messageFields.length > 0 && onGenerateFromProto(messageFields)}
                disabled={!messageFields || messageFields.length === 0}
                className={`inline-flex items-center text-xs ${(!messageFields || messageFields.length === 0) ? 'text-muted cursor-not-allowed' : 'text-accent hover:text-accent/90'} transition-colors`}
                title={!messageFields || messageFields.length === 0 ? 'Loading proto fields…' : 'Generate fields from protobuf message'}
              >
                <Zap className="h-3 w-3 mr-1" />
                Generate from Proto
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
        </div>
      )}

      {body.length === 0 ? (
        <div className="text-center py-4 text-muted text-sm">
          <p>No body fields defined</p>
          <p className="text-xs">Add fields to build your protobuf request body</p>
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

      {/* Guidance */}
      <div className="bg-card/50 border border-border rounded-md p-3">
        <div className="flex items-center space-x-2 mb-2">
          <Info className="h-4 w-4 text-muted" />
          <span className="text-sm font-medium text-fg">Request Body</span>
        </div>
        <p className="text-sm text-fg mb-1">
          {getGuidanceText()}
        </p>
        <p className="text-xs text-muted">
          {getSubText()}
        </p>
      </div>
    </div>
  );
};
