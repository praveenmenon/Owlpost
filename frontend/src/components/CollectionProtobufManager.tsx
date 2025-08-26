import React, { useState } from 'react';
import { Plus, Trash2, FileText, Globe, FolderOpen } from 'lucide-react';
import { collectionProtobufApi } from '../lib/api';
import { useCollectionMessageTypes } from '../lib/useData';
import { RegisterProtoModal } from './RegisterProtoModal';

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

  const { data: protobufs, refetch } = useCollectionMessageTypes(collectionId);

  const handleDelete = async (protoId: string) => {
    if (!confirm('Are you sure you want to delete this protobuf descriptor?')) return;
    
    setIsDeleting(protoId);
    try {
      await collectionProtobufApi.delete(collectionId, protoId);
      refetch();
    } catch (error) {
      console.error('Failed to delete protobuf:', error);
      alert('Failed to delete protobuf descriptor');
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
        <h3 className="text-lg font-medium text-gray-900 dark:text-white">
          Protobuf Descriptors for {collectionName}
        </h3>
        <button
          onClick={() => setShowRegisterModal(true)}
          className="inline-flex items-center px-3 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-primary-600 hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
        >
          <Plus className="h-4 w-4 mr-2" />
          Add Protobuf
        </button>
      </div>

      {/* Collection-specific protobufs */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center">
          <FolderOpen className="h-4 w-4 mr-2" />
          Collection-Specific ({collectionProtos.length})
        </h4>
        
        {collectionProtos.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 italic">
            No collection-specific protobuf descriptors. These will take precedence over global ones.
          </p>
        ) : (
          <div className="space-y-2">
            {collectionProtos.map((proto: any) => (
              <div
                key={proto.id}
                className="flex items-center justify-between p-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md"
              >
                <div className="flex items-center space-x-3">
                  <FileText className="h-5 w-5 text-primary-600" />
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">{proto.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Added {new Date(proto.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(proto.id.toString())}
                  disabled={isDeleting === proto.id.toString()}
                  className="p-2 text-gray-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 rounded transition-colors disabled:opacity-50"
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
        <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center">
          <Globe className="h-4 w-4 mr-2" />
          Global ({globalProtos.length})
        </h4>
        
        {globalProtos.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 italic">
            No global protobuf descriptors available.
          </p>
        ) : (
          <div className="space-y-2">
            {globalProtos.map((proto: any) => (
              <div
                key={proto.id}
                className="flex items-center p-3 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-md"
              >
                <FileText className="h-5 w-5 text-gray-400 mr-3" />
                <div>
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">{proto.name}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Available to all collections
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Info box */}
      <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-md">
        <div className="flex">
          <div className="flex-shrink-0">
            <FileText className="h-5 w-5 text-blue-400" />
          </div>
          <div className="ml-3">
            <h3 className="text-sm font-medium text-blue-800 dark:text-blue-200">
              How Collection Protobufs Work
            </h3>
            <div className="mt-2 text-sm text-blue-700 dark:text-blue-300">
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

      {/* Register Modal */}
      <RegisterProtoModal
        isOpen={showRegisterModal}
        onClose={() => setShowRegisterModal(false)}
        onRegister={() => {
          setShowRegisterModal(false);
          refetch();
        }}
        isLoading={false}
        messageTypes={[]}
        collectionId={collectionId}
      />
    </div>
  );
};
