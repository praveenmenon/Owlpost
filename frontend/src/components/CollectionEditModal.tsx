import React, { useEffect, useState } from 'react';
import { X, Save } from 'lucide-react';
import { useScrollLock } from '../lib/useScrollLock';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  isLoading?: boolean;
  initial: { name: string; description?: string } | null;
  onSave: (data: { name: string; description?: string }) => void | Promise<void>;
}

export const CollectionEditModal: React.FC<Props> = ({ isOpen, onClose, isLoading, initial, onSave }) => {
  useScrollLock(isOpen, 'CollectionEditModal');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (isOpen && initial) {
      setName(initial.name || '');
      setDescription(initial.description || '');
    }
  }, [isOpen, initial]);

  if (!isOpen || !initial) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({ name: name.trim(), description: description.trim() || undefined });
  };

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-card text-fg rounded-lg shadow-xl max-w-lg w-full mx-4">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-lg font-semibold text-fg">Edit Collection</h2>
          <button onClick={onClose} className="text-muted hover:text-fg">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-fg mb-1">Name</label>
                          <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                required
              />
          </div>
          <div>
            <label className="block text-sm font-medium text-fg mb-1">Description</label>
                          <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-panel py-row border border-border rounded-md text-sm text-fg hover:bg-accent/10"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || !name.trim()}
              className="inline-flex items-center px-panel py-row border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 disabled:opacity-50"
            >
              <Save className="h-4 w-4 mr-2" /> {isLoading ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};


