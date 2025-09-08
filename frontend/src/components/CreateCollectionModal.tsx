import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CreateCollectionRequest } from '../lib/types';

interface CreateCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (data: CreateCollectionRequest) => void;
  isLoading: boolean;
}

export const CreateCollectionModal: React.FC<CreateCollectionModalProps> = ({
  isOpen,
  onClose,
  onCreate,
  isLoading
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [protoRoots, setProtoRoots] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const protoRootsArray = protoRoots.trim() 
      ? protoRoots.split(',').map(p => p.trim()).filter(Boolean)
      : [];

    onCreate({
      name: name.trim(),
      description: description.trim() || undefined,
      protoRoots: protoRootsArray
    });

    // Reset form
    setName('');
    setDescription('');
    setProtoRoots('');
  };

  const handleClose = () => {
    if (!isLoading) {
      setName('');
      setDescription('');
      setProtoRoots('');
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-[var(--modal-bg)] border border-border text-fg rounded-lg shadow-[var(--modal-shadow)] max-w-md w-full mx-4">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-lg font-semibold text-fg">
            Create New Collection
          </h2>
          <button
            onClick={handleClose}
            disabled={isLoading}
            className="text-muted hover:text-fg transition-colors disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Name */}
          <div>
            <label htmlFor="name" className="block text-sm font-medium text-fg mb-2">
              Collection Name *
            </label>
                          <input
                type="text"
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My API Collection"
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                required
              />
          </div>

          {/* Description */}
          <div>
            <label htmlFor="description" className="block text-sm font-medium text-fg mb-2">
              Description
            </label>
                          <textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional description of this collection"
                rows={3}
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
          </div>

          {/* Proto Roots */}
          <div>
            <label htmlFor="protoRoots" className="block text-sm font-medium text-fg mb-2">
              Proto File Paths
            </label>
                          <input
                type="text"
                id="protoRoots"
                value={protoRoots}
                onChange={(e) => setProtoRoots(e.target.value)}
                placeholder="/path/to/proto1,/path/to/proto2"
                className="w-full border border-border rounded-md px-3 py-2 text-sm bg-card text-fg focus:outline-none focus:ring-ring focus:border-transparent"
              />
            <p className="text-xs text-muted mt-1">
              Comma-separated list of .proto file paths for this collection
            </p>
          </div>

          {/* Actions */}
          <div className="flex space-x-3 pt-4">
            <button
              type="button"
              onClick={handleClose}
              disabled={isLoading}
              className="flex-1 px-4 py-2 border border-border rounded-md text-sm font-medium text-fg hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || !name.trim()}
              className="flex-1 px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? 'Creating...' : 'Create Collection'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
