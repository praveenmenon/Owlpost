import React, { useState } from 'react';
import { Plus, Trash2, FileText, Globe, FolderOpen } from 'lucide-react';
import { collectionProtobufApi } from '../lib/api';
import { useCollectionProtobufs } from '../lib/useData';
import { RegisterProtoWorkspace } from './RegisterProtoWorkspace';
import { trackProtobufDeletion, trackProtobufError } from '../analytics';

interface CollectionProtobufManagerProps {
  collectionId: string;
  collectionName: string;
}

export const CollectionProtobufManager: React.FC<CollectionProtobufManagerProps> = ({
  collectionId,
  collectionName
}) => {
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState<string | null>(null);

  const { data: protobufs, refetch } = useCollectionProtobufs(collectionId);

  const handleDelete = async (protoId: string) => {
    if (!confirm('Are you sure you want to delete this protobuf descriptor?')) return;
    
    setIsDeleting(protoId);
    try {
      await collectionProtobufApi.delete(collectionId, protoId);
      
      // Track successful deletion
      trackProtobufDeletion(protoId, 'collection', collectionId);
      
      refetch();
    } catch (error) {
      console.error('Failed to delete protobuf:', error);
      alert('Failed to delete protobuf descriptor');
      
      // Track deletion error
      trackProtobufError('deletion', 'Failed to delete protobuf descriptor', 'collection', collectionId);
    } finally {
      setIsDeleting(null);
    }
  };

  const collectionProtos = protobufs?.collection || [];
  const globalProtos = protobufs?.global || [];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-medium text-fg">
          Protobuf Descriptors for {collectionName}
        </h3>
        <button
          onClick={() => setShowRegisterModal(true)}
          className="inline-flex items-center px-3 py-2 border border-transparent text-sm font-medium rounded-md text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring transition-colors"
        >
          <Plus className="h-4 w-4 mr-2" />
          Add Protobuf
        </button>
      </div>

      {/* Collection-specific protobufs */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-muted flex items-center">
          <FolderOpen className="h-4 w-4 mr-2" />
          Collection-Specific ({collectionProtos.length})
        </h4>
        
        {collectionProtos.length === 0 ? (
          <p className="text-sm text-muted italic">
            No collection-specific protobuf descriptors. These will take precedence over global ones.
          </p>
        ) : (
          <div className="space-y-2">
            {collectionProtos.map((proto: any) => (
              <div
                key={proto.id}
                className="flex items-center justify-between p-3 bg-card border border-border rounded-md"
              >
                <div className="flex items-center space-x-3">
                  <FileText className="h-5 w-5 text-accent" />
                  <div>
                    <p className="text-sm font-medium text-fg">{proto.name}</p>
                    <p className="text-xs text-muted">
                      Added {new Date(proto.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(proto.id.toString())}
                  disabled={isDeleting === proto.id.toString()}
                  className="p-2 text-muted hover:text-danger hover:bg-danger/10 rounded transition-colors disabled:opacity-50"
                  title="Delete protobuf descriptor"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Global protobufs */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-muted flex items-center">
          <Globe className="h-4 w-4 mr-2" />
          Global ({globalProtos.length})
        </h4>
        
        {globalProtos.length === 0 ? (
          <p className="text-sm text-muted italic">
            No global protobuf descriptors available.
          </p>
        ) : (
          <div className="space-y-2">
            {globalProtos.map((proto: any) => (
              <div
                key={proto.id}
                className="flex items-center p-3 bg-card/50 border border-border rounded-md"
              >
                <FileText className="h-5 w-5 text-muted mr-3" />
                <div>
                  <p className="text-sm font-medium text-fg">{proto.name}</p>
                                      <p className="text-xs text-muted">
                      Available to all collections
                    </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Info box */}
      <div className="p-4 bg-accent/10 border border-accent/30 rounded-md">
        <div className="flex">
          <div className="flex-shrink-0">
            <FileText className="h-5 w-5 text-accent" />
          </div>
          <div className="ml-3">
            <h3 className="text-sm font-medium text-accent-fg">
              How Collection Protobufs Work
            </h3>
            <div className="mt-2 text-sm text-accent-fg">
              <p>
                <strong>Collection-specific protobufs</strong> take precedence over global ones. 
                When both define the same message type, the collection version is used.
              </p>
              <p className="mt-1">
                This allows you to have collection-specific API definitions while still 
                benefiting from shared global protobufs.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Register Workspace */}
      <RegisterProtoWorkspace
        isOpen={showRegisterModal}
        onClose={() => {
          setShowRegisterModal(false);
          refetch();
        }}
      />
    </div>
  );
};
