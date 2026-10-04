import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, Trash2, Save, Lock } from 'lucide-react';
import { Environment } from '../lib/types';
import { isSecretKey, resolveEnvironmentMeta, type VariableSecretMeta } from '../lib/secretVariables';
import { appPrimaryButtonClass, appSecondaryButtonClass } from './requestActionButton';
import { useScrollLock } from '../lib/useScrollLock';

type EnvRow = {
  key: string;
  value: string;
  isSecret: boolean;
  secretManual: boolean;
  revealSecret: boolean;
};

interface EnvironmentModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initial?: Environment | null;
  onClose: () => void;
  onSave: (env: Environment) => Promise<void> | void;
}

function buildRowsFromEnvironment(base: Environment): EnvRow[] {
  const meta = resolveEnvironmentMeta({
    variableMeta: base.variableMeta,
    secretKeys: base.secretKeys,
  });
  return Object.entries(base.variables || {}).map(([key, value]) => {
    const secret = isSecretKey(key, meta);
    return {
      key,
      value: String(value ?? ''),
      isSecret: secret,
      secretManual: meta[key]?.isSecret !== undefined,
      revealSecret: false,
    };
  });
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
  const [rows, setRows] = useState<EnvRow[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const base = initial ?? { name: '', variables: {} };
      setName(base.name || '');
      let entries = buildRowsFromEnvironment(base);
      try {
        const raw = localStorage.getItem('dh:lastEnvSuggestion');
        if (raw && !base.name && entries.length === 0) {
          const s = JSON.parse(raw);
          if (s && s.key) {
            const secret = isSecretKey(String(s.key), {});
            entries = [{
              key: String(s.key),
              value: String(s.value ?? ''),
              isSecret: secret,
              secretManual: false,
              revealSecret: false,
            }];
          }
        }
      } catch {}
      setRows(entries.length ? entries : [{ key: '', value: '', isSecret: false, secretManual: false, revealSecret: false }]);
    }
  }, [isOpen, initial]);

  const addRow = () => setRows((r) => [...r, { key: '', value: '', isSecret: false, secretManual: false, revealSecret: false }]);

  const updateRow = (i: number, field: 'key' | 'value', value: string) => {
    setRows((r) => {
      const copy = [...r];
      const row = { ...copy[i], [field]: value } as EnvRow;
      if (field === 'key' && !row.secretManual) {
        row.isSecret = isSecretKey(value, {});
      }
      copy[i] = row;
      return copy;
    });
  };

  const toggleSecret = (i: number) => {
    setRows((r) => {
      const copy = [...r];
      const row = { ...copy[i] };
      const nextSecret = !row.isSecret;
      if (!nextSecret && row.value.trim()) {
        return r;
      }
      row.isSecret = nextSecret;
      row.secretManual = true;
      copy[i] = row;
      return copy;
    });
  };

  const toggleReveal = (i: number) => {
    setRows((r) => {
      const copy = [...r];
      copy[i] = { ...copy[i], revealSecret: !copy[i].revealSecret };
      return copy;
    });
  };

  const removeRow = (i: number) => setRows((r) => r.filter((_, idx) => idx !== i));

  const canSave = useMemo(() => !!name.trim(), [name]);

  const handleClose = () => {
    try { window.dispatchEvent(new CustomEvent('dh:modal:environment:closed')); } catch {}
    onClose();
  };

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    const variables: Record<string, string> = {};
    const variableMeta: VariableSecretMeta = {};
    rows.forEach(({ key, value, isSecret, secretManual }) => {
      const k = key.trim();
      if (!k) return;
      variables[k] = value ?? '';
      if (isSecret || secretManual) {
        variableMeta[k] = { isSecret: isSecret };
      }
    });
    const payload: Environment = {
      name: name.trim(),
      variables,
      variableMeta,
      secretKeys: Object.entries(variableMeta)
        .filter(([, meta]) => meta.isSecret)
        .map(([k]) => k),
    };
    try {
      await Promise.resolve(onSave(payload));
      try { window.dispatchEvent(new CustomEvent('dh:firstRun:environment:saved')); } catch {}
      try { window.dispatchEvent(new CustomEvent('dh:modal:environment:closed')); } catch {}
      onClose();
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
      <div className="dh-modal-shell flex flex-col">
        <div className="dh-modal-header">
          <h2 className="text-lg font-semibold text-fg">
            {mode === 'create' ? 'Create Environment' : 'Edit Environment'}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            className="text-muted hover:text-fg transition-colors"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="dh-modal-body dh-stack">
          <div>
            <label className="block text-sm font-medium text-fg mb-1">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="local / staging / prod"
              className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-fg">Variables</label>
              <button
                type="button"
                onClick={addRow}
                className="inline-flex items-center text-xs text-accent hover:text-accent/90"
              >
                <Plus className="h-3 w-3 mr-1" /> Add Variable
              </button>
            </div>
            <p className="text-xs text-muted mb-2">
              Secret values (keys ending in _KEY, _TOKEN, etc.) stay on this device only.
            </p>
            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={row.key}
                    onChange={(e) => updateRow(idx, 'key', e.target.value)}
                    placeholder="key (e.g., BASE_URL)"
                    className="w-1/3 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                  <input
                    type={row.isSecret && !row.revealSecret ? 'password' : 'text'}
                    value={row.value}
                    onChange={(e) => updateRow(idx, 'value', e.target.value)}
                    onFocus={() => {
                      if (row.isSecret && !row.revealSecret) toggleReveal(idx);
                    }}
                    placeholder="value"
                    className="flex-1 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
                  />
                  <button
                    type="button"
                    onClick={() => toggleSecret(idx)}
                    className={`p-2 rounded-sm ${row.isSecret ? 'text-accent bg-accent/10' : 'text-muted hover:text-fg'}`}
                    title={row.isSecret ? 'Secret (stored locally)' : 'Mark as secret'}
                  >
                    <Lock className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeRow(idx)}
                    className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded-sm"
                    title="Remove"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="dh-modal-footer">
          <button type="button" onClick={handleClose} className={appSecondaryButtonClass}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave || saving}
            className={appPrimaryButtonClass}
          >
            <Save className="h-4 w-4" /> {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
