import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { useScrollLock } from '../lib/useScrollLock';

interface RequestEditModalProps {
  isOpen: boolean;
  initial: { name: string } | null;
  isLoading?: boolean;
  onClose: () => void;
  onSave: (data: { name: string }) => Promise<void> | void;
}

export const RequestEditModal: React.FC<RequestEditModalProps> = ({
  isOpen,
  initial,
  isLoading = false,
  onClose,
  onSave,
}) => {
  useScrollLock(isOpen, 'RequestEditModal');
  const [name, setName] = useState('');

  useEffect(() => {
    setName(initial?.name || '');
  }, [initial]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave({ name: name.trim() });
  };

  const handleClose = () => {
    if (!isLoading) onClose();
  };

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-card text-fg rounded-lg shadow-xl max-w-md w-full mx-4">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-lg font-semibold text-fg">Edit Request</h2>
          <button onClick={handleClose} disabled={isLoading} className="text-muted hover:text-fg transition-colors disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label htmlFor="reqName" className="block text-sm font-medium text-fg mb-2">Request Name</label>
            <input
              id="reqName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My Request"
                              className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              required
            />
          </div>

          <div className="flex space-x-3 pt-4">
            <button
              type="button"
              onClick={handleClose}
              disabled={isLoading}
              className="flex-1 px-panel py-row border border-border rounded-md text-sm font-medium text-fg hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || !name.trim()}
              className="flex-1 px-panel py-row border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
