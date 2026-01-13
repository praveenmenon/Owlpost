import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, Trash2, Save } from 'lucide-react';
import { Environment } from '../lib/types';
import { useScrollLock } from '../lib/useScrollLock';

interface EnvironmentModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initial?: Environment | null;
  onClose: () => void;
  onSave: (env: Environment) => Promise<void> | void;
}

export const EnvironmentModal: React.FC<EnvironmentModalProps> = ({
  isOpen,
  mode,
  initial,
  onClose,
  onSave,
}) => {
  useScrollLock(isOpen, 'EnvironmentModal');
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Array<{ key: string; value: string }>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const base = initial ?? { name: '', variables: {} };
      setName(base.name || '');
      let entries = Object.entries(base.variables || {}).map(([k, v]) => ({ key: k, value: v as string }));
      // Prefill from last suggestion if available (from Variables Preview ghost rows)
      try {
        const raw = localStorage.getItem('dh:lastEnvSuggestion');
        if (raw && !base.name && (!entries || entries.length === 0 || (entries.length === 1 && !entries[0].key))) {
          const s = JSON.parse(raw);
          if (s && s.key) {
            entries = [{ key: s.key, value: String(s.value ?? '') }];
          }
        }
      } catch {}
      setRows(entries.length ? entries : [{ key: '', value: '' }]);
    }
  }, [isOpen, initial]);

  const addRow = () => setRows((r) => [...r, { key: '', value: '' }]);
  const updateRow = (i: number, field: 'key' | 'value', value: string) => {
    setRows((r) => {
      const copy = [...r];
      copy[i] = { ...copy[i], [field]: value } as any;
      return copy;
    });
  };
  const removeRow = (i: number) => setRows((r) => r.filter((_, idx) => idx !== i));

  const canSave = useMemo(() => {
    // Name must be present; allow blank variable rows (we filter them on save)
    return !!name.trim();
  }, [name]);

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    const variables: Record<string, string> = {};
    rows.forEach(({ key, value }) => {
      const k = key.trim();
      if (k) variables[k] = value ?? '';
    });
    const payload: Environment = { name: name.trim(), variables };
    try {
      await Promise.resolve(onSave(payload));
      try { window.dispatchEvent(new CustomEvent('dh:firstRun:environment:saved')); } catch {}

      // Close the modal after a successful save so the tour can resume.
      try { window.dispatchEvent(new CustomEvent('dh:modal:environment:closed')); } catch {}
      onClose();
    } catch (e: unknown) {
      throw e;
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-[var(--modal-bg)] border border-border text-fg rounded-lg shadow-[var(--modal-shadow)] max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto custom-scrollbar">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-border">
          <h2 className="text-lg font-semibold text-fg">
            {mode === 'create' ? 'Create Environment' : `Edit Environment`}
          </h2>
          <button onClick={() => { try { window.dispatchEvent(new CustomEvent('dh:modal:environment:closed')); } catch {} onClose(); }} className="text-muted hover:text-fg">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Name */}
          <div>
            <label className="block text-sm font-medium text-fg mb-1">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="local / staging / prod"
              className={`w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent`}
            />
          </div>

          {/* Variables */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-fg">Variables</label>
              <button
                onClick={addRow}
                className="inline-flex items-center text-xs text-accent hover:text-accent/90"
              >
                <Plus className="h-3 w-3 mr-1" /> Add Variable
              </button>
            </div>
            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={row.key}
                    onChange={(e) => updateRow(idx, 'key', e.target.value)}
                    placeholder="key (e.g., base_url)"
                    className="w-1/3 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                  <input
                    type="text"
                    value={row.value}
                    onChange={(e) => updateRow(idx, 'value', e.target.value)}
                    placeholder="value"
                    className="flex-1 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                  <button
                    onClick={() => removeRow(idx)}
                    className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded"
                    title="Remove"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-border flex items-center justify-end gap-2">
          <button
            onClick={() => { try { window.dispatchEvent(new CustomEvent('dh:modal:environment:closed')); } catch {} onClose(); }}
            className="px-4 py-2 border border-border rounded-md text-sm text-fg hover:bg-accent/10"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!canSave || saving}
            className="inline-flex items-center px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 disabled:opacity-50"
          >
            <Save className="h-4 w-4 mr-2" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};


