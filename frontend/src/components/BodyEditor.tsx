import React from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, ArrowUp, Zap } from 'lucide-react';
import { BodyField, MessageField } from '../lib/types';
import { trackBodyEditorInteraction } from '../analytics';
import { RequestBodyToolbarButton } from './requestBody/RequestBodyToolbarButton';
import { useToolbarPortalTarget } from './requestBody/useToolbarPortalTarget';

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
  toolbarPortalRef?: React.RefObject<HTMLElement | null>;
  /** When false, hide manual path/value field creation (protobuf uses schema-driven editors). */
  allowManualFieldAdd?: boolean;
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
  toolbarPortalRef,
  allowManualFieldAdd = true,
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

  const hasProtoMessage = Boolean(protoMessage?.trim());

  const toolbarActions = hasProtoMessage || allowManualFieldAdd ? (
    <div className="flex items-center gap-1.5">
      {hasProtoMessage && onGenerateFromProto && (
        <RequestBodyToolbarButton
          onClick={() => {
            if (messageFields && messageFields.length > 0) {
              trackBodyEditorInteraction('generate_from_proto', messageFields.length, true);
              onGenerateFromProto(messageFields);
            }
          }}
          disabled={!messageFields || messageFields.length === 0}
          className={(!messageFields || messageFields.length === 0) ? 'opacity-50 cursor-not-allowed' : ''}
          tooltip={!messageFields || messageFields.length === 0 ? 'Loading proto fields...' : 'Generate fields from protobuf message'}
          aria-label="Generate from proto"
        >
          <Zap className="h-3 w-3 mr-1" />
          Generate from Proto
        </RequestBodyToolbarButton>
      )}
      {hasProtoMessage && !!messageFields?.length && onFillSample && (
        <RequestBodyToolbarButton
          onClick={() => {
            trackBodyEditorInteraction('fill_sample', body.length, true);
            onFillSample();
          }}
          tooltip="Fill request body with realistic sample values"
          aria-label="Fill sample"
        >
          Fill sample
        </RequestBodyToolbarButton>
      )}
      {hasProtoMessage && onClearAll && (
        <RequestBodyToolbarButton
          onClick={() => {
            trackBodyEditorInteraction('clear_all', 0, true);
            onClearAll();
          }}
          tooltip="Clear all request body fields"
          variant="danger"
          aria-label="Clear all"
        >
          Clear all
        </RequestBodyToolbarButton>
      )}
      {allowManualFieldAdd && (hasProtoMessage || body.length > 0) && (
        <RequestBodyToolbarButton
          onClick={addField}
          tooltip="Add request body field"
          aria-label="Add field"
        >
          <Plus className="h-3 w-3" />
          Add Field
        </RequestBodyToolbarButton>
      )}
    </div>
  ) : null;

  const toolbarPortalTarget = useToolbarPortalTarget(toolbarPortalRef);
  const toolbarPortalNode = (
    <div className="flex flex-1 min-w-0 items-center justify-end">
      <div className="flex items-center gap-1.5 pointer-events-auto flex-shrink-0">
        {toolbarActions}
      </div>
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
      {!showHeader && showToolbarWhenHeaderHidden && toolbarActions && (
        toolbarPortalTarget ? createPortal(toolbarPortalNode, toolbarPortalTarget) : (
          <div className="flex items-center justify-end">{toolbarActions}</div>
        )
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
      ) : !allowManualFieldAdd ? (
        <div className="space-y-2">
          {body.map((field, index) => (
            <div key={index} className="grid grid-cols-[1fr_1fr] gap-2">
              <div
                className="border border-border rounded-md px-3 py-2 text-sm font-mono bg-card/60 text-fg/80 truncate"
                title={field.path}
              >
                {field.path}
              </div>
              <div
                className="border border-border rounded-md px-3 py-2 text-sm bg-card/60 text-fg/80 truncate"
                title={String(field.value ?? '')}
              >
                {String(field.value ?? '')}
              </div>
            </div>
          ))}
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
                className="flex-1 border border-border rounded-md px-3 py-2 text-sm font-mono bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
              />
              <input
                type="text"
                value={field.value}
                onChange={(e) => updateField(index, 'value', e.target.value)}
                placeholder="Value (supports {{variables}})"
                className="flex-1 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
              />
              <button
                type="button"
                onClick={() => removeField(index)}
                className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded-sm transition-colors"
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
