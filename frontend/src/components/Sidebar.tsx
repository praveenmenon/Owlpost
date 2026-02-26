import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ChevronDown, Folder, FileText, Plus, Trash2, Pencil, Archive, MoreHorizontal, Save } from 'lucide-react';
import { Collection, Environment, RPCMethod } from '../lib/types';
import { Tooltip } from './Tooltip';
import { cn } from '../lib/cn';
import {
  useCreateCollection,
  useDeleteCollection,
  useDeleteRequest,
  useCreateEnvironment,
  useUpdateEnvironment,
  useDeleteEnvironment,
  useUpdateCollection,
  useCollectionsRPCMethods
} from '../lib/useData';
import { EnvironmentModal } from './EnvironmentModal';
import { CollectionEditModal } from './CollectionEditModal';
import { CreateCollectionModal } from './CreateCollectionModal';
import { RegisterProtoWorkspace } from './RegisterProtoWorkspace';
import { preferencesApi } from '../lib/api';
import { useScrollLock } from '../lib/useScrollLock';
import { 
  trackCollectionSelection, 
  trackCollectionCreation, 
  trackCollectionDeletion, 
  trackCollectionEdit,
  trackCollectionProtobufManagement,
  trackCollectionUsage,
  trackEnvironmentCreation,
  trackProtobufManagement,
  trackActivationMilestone
} from '../analytics';

// Inline SVG icons for RPC method types — same height as row content (match delete button ~20px) for consistent row spacing
const iconClass = 'flex-shrink-0 w-6 h-6';
const ArrowRightLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>
);
const FlatRightDottedLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="M11 17H9"/><path d="M16 17h-2"/><path d="m16 3 4 4-4 4"/><path d="M20 17h-1.5"/><path d="M20 7H4"/><path d="M6 17H4"/><path d="m8 21-4-4 4-4"/></svg>
);
const DottedRightFlatLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M4 17h16"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></svg>
);
const DottedBidirectionalIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={iconClass} aria-hidden><path d="M 11 17 L 9 17"/><path d="M 16 17 L 14 17"/><path d="M 20 17 L 18.5 17"/><path d="M 6 17 L 4 17"/><path d="M11 7H9"/><path d="m16 3 4 4-4 4"/><path d="M16 7h-2"/><path d="M20 7h-1.5"/><path d="M6 7H4"/><path d="m8 21-4-4 4-4"/></svg>
);

/** Text color class for gRPC method type icon (matches RequestEditor badge colors). */
function getGrpcMethodTypeIconColorClass(methodType: string): string {
  switch (methodType) {
    case 'UNARY': return 'text-grpc-unary';
    case 'SERVER_STREAMING': return 'text-grpc-server-stream';
    case 'CLIENT_STREAMING': return 'text-grpc-client-stream';
    case 'BIDI_STREAMING': return 'text-grpc-bidi';
    default: return 'text-fg';
  }
}

const MethodTypeIcon: React.FC<{ methodType: string; className?: string }> = ({ methodType, className }) => {
  const wrapperClass = cn('inline-flex flex-shrink-0 items-center justify-center', getGrpcMethodTypeIconColorClass(methodType), className);
  const size = 24; // slightly larger for visibility (was 20)
  switch (methodType) {
    case 'UNARY':
      return <span className={wrapperClass} style={{ width: size, height: size }}><ArrowRightLeftIcon /></span>;
    case 'SERVER_STREAMING':
      return <span className={wrapperClass} style={{ width: size, height: size }}><FlatRightDottedLeftIcon /></span>;
    case 'CLIENT_STREAMING':
      return <span className={wrapperClass} style={{ width: size, height: size }}><DottedRightFlatLeftIcon /></span>;
    case 'BIDI_STREAMING':
      return <span className={wrapperClass} style={{ width: size, height: size }}><DottedBidirectionalIcon /></span>;
    default:
      return null;
  }
};

// Union type for sidebar display items
type SidebarItem =
  | { kind: 'request'; request: import('../lib/types').Request }
  | { kind: 'rpc'; rpc: RPCMethod };

const EXPANDED_COLLECTIONS_KEY = (userKey: string) => `expandedCollectionIds:${userKey}`;

interface SidebarProps {
  userKey: string;
  collections: Collection[];
  selectedCollection: Collection | null;
  selectedRequest: string | null;
  onRequestSelect: (collectionId: string, requestId: string) => void;
  onCollectionSelect: (collection: Collection | null) => void;
  environments?: Environment[];
  onEnvironmentCreated?: (name: string) => void;
  onCollapse?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  userKey,
  collections,
  selectedCollection,
  selectedRequest,
  onRequestSelect,
  onCollectionSelect,
  onEnvironmentCreated,
  onCollapse,
}) => {
  const navigate = useNavigate();
  const [expandedCollections, setExpandedCollections] = useState<Set<string>>(new Set());
  const hasRestoredExpandedRef = React.useRef(false);

  // Restore expanded collection IDs from localStorage once when we have userKey and collections
  useEffect(() => {
    if (!userKey || hasRestoredExpandedRef.current || collections.length === 0) return;
    hasRestoredExpandedRef.current = true;
    try {
      const raw = localStorage.getItem(EXPANDED_COLLECTIONS_KEY(userKey));
      if (raw) {
        const ids: string[] = JSON.parse(raw);
        const valid = new Set(ids.filter((id) => collections.some((c) => c.id === id)));
        if (valid.size > 0) setExpandedCollections(valid);
      }
    } catch {}
  }, [userKey, collections]);

  // Persist expanded collection IDs whenever they change
  useEffect(() => {
    if (!userKey) return;
    try {
      localStorage.setItem(EXPANDED_COLLECTIONS_KEY(userKey), JSON.stringify([...expandedCollections]));
    } catch {}
  }, [userKey, expandedCollections]);
  const [showCreateCollection, setShowCreateCollection] = useState(false);
  const [isFirstRunCollection, setIsFirstRunCollection] = useState(false);

  const createCollection = useCreateCollection();
  const deleteCollection = useDeleteCollection();
  const deleteRequest = useDeleteRequest();
  const updateCollection = useUpdateCollection();
  const createEnvironment = useCreateEnvironment();
  const updateEnvironment = useUpdateEnvironment();
  const deleteEnvironment = useDeleteEnvironment();
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [editingEnv, setEditingEnv] = useState<Environment | null>(null);
  const [editingCollectionId, setEditingCollectionId] = useState<string | null>(null);
  const [showProtobufManager, setShowProtobufManager] = useState<string | null>(null);

  // Fetch RPC methods for all collections so the request count (manual + auto-loaded gRPC)
  // is correct in the collection badge both when expanded and when collapsed.
  const allCollectionIds = collections.map((c) => c.id);
  const rpcMethodsByCollectionId = useCollectionsRPCMethods(allCollectionIds);

  // Delete confirmation modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ collectionId: string; requestId: string } | null>(null);
  const [confirmDeletePref, setConfirmDeletePref] = useState<boolean>(true);
  const [confirmDeleteCollection, setConfirmDeleteCollection] = useState<{ open: boolean; collectionId?: string; name?: string }>({ open: false });
  const [collectionMenu, setCollectionMenu] = useState<{ open: boolean; collectionId: string | null; x: number; y: number }>({
    open: false,
    collectionId: null,
    x: 0,
    y: 0,
  });
  const [rpcContextMenu, setRpcContextMenu] = useState<{
    open: boolean;
    collectionId: string;
    rpc: RPCMethod | null;
    x: number;
    y: number;
  }>({ open: false, collectionId: '', rpc: null, x: 0, y: 0 });

  useScrollLock(showDeleteModal || !!confirmDeleteCollection.open, 'SidebarConfirmModal');

  const pendingNames = React.useMemo(() => {
    if (!pendingDelete) return { collectionName: '', requestName: '' };
    const col = collections.find(c => c.id === pendingDelete.collectionId);
    const req = col?.requests.find(r => r.id === pendingDelete.requestId);
    return { collectionName: col?.name || '', requestName: req?.name || '' };
  }, [pendingDelete, collections]);

  // Ensure the currently selected collection is expanded so newly saved/selected
  // requests are immediately visible. Other expanded collections stay expanded.
  useEffect(() => {
    if (selectedCollection?.id) {
      setExpandedCollections(prev => {
        if (prev.has(selectedCollection.id)) return prev;
        return new Set([...Array.from(prev), selectedCollection.id]);
      });
    }
  }, [selectedCollection?.id]);

  useEffect(() => {
    (async () => {
      try {
        const p = await preferencesApi.get();
        if (typeof p.confirmDeleteRequest === 'boolean') setConfirmDeletePref(p.confirmDeleteRequest);
      } catch {}
    })();
  }, []);

  // Listen to app-level events to open modals from FirstRunChecklist
  useEffect(() => {
    const openCreateCollection = () => {
      setShowCreateCollection(true);
      setIsFirstRunCollection(true);
    };
    const openCreateRequest = () => {
      const col = selectedCollection || collections[0] || null;
      if (!col) return;
      onCollectionSelect(col);
      setExpandedCollections(prev => new Set([...Array.from(prev), col.id]));
      onRequestSelect(col.id, '');
    };
    const openCreateEnvironment = () => {
      setShowEnvModal(true);
      setEditingEnv(null);
    };
    const handleModalClosed = () => {
      setShowEnvModal(false);
      setEditingEnv(null);
    };
    window.addEventListener('dh:open:create-collection', openCreateCollection as any);
    window.addEventListener('dh:open:create-request', openCreateRequest as any);
    window.addEventListener('dh:open:create-environment', openCreateEnvironment as any);
    window.addEventListener('dh:modal:environment:closed', handleModalClosed as any);
    return () => {
      window.removeEventListener('dh:open:create-collection', openCreateCollection as any);
      window.removeEventListener('dh:open:create-request', openCreateRequest as any);
      window.removeEventListener('dh:open:create-environment', openCreateEnvironment as any);
      window.removeEventListener('dh:modal:environment:closed', handleModalClosed as any);
    };
  }, [selectedCollection]);

  const toggleCollection = (collectionId: string) => {
    const newExpanded = new Set(expandedCollections);
    const wasExpanded = newExpanded.has(collectionId);
    if (wasExpanded) {
      newExpanded.delete(collectionId);
    } else {
      newExpanded.add(collectionId);
    }
    setExpandedCollections(newExpanded);
    
    // Track collection expand/collapse
    const collection = collections.find(c => c.id === collectionId);
    if (collection) {
      trackCollectionUsage(
        collection.id,
        collection.name,
        wasExpanded ? 'collapse' : 'expand'
      );
    }
  };

  const handleCreateRequest = async (collectionId: string) => {
    const col = collections.find(c => c.id === collectionId) || null;
    onCollectionSelect(col);
    setExpandedCollections(prev => new Set([...Array.from(prev), collectionId]));
    onRequestSelect(collectionId, '');
    
    // Track collection usage for creating request
    if (col) {
      trackCollectionUsage(
        col.id,
        col.name,
        'create_request'
      );
    }
  };

  const handleCollectionDelete = async (collectionId: string) => {
    const col = collections.find(c => c.id === collectionId);
    setConfirmDeleteCollection({ open: true, collectionId, name: col?.name });
  };

  const confirmAndDeleteRequest = async (collectionId: string, requestId: string) => {
    await deleteRequest.mutateAsync({ collectionId, requestId });
    if (selectedRequest === requestId) onRequestSelect(collectionId, '');
  };

  const handleRequestDelete = async (collectionId: string, requestId: string) => {
    if (!confirmDeletePref) {
      await confirmAndDeleteRequest(collectionId, requestId);
      return;
    }
    setPendingDelete({ collectionId, requestId });
    setDontAskAgain(false);
    setShowDeleteModal(true);
  };

  const closeCollectionMenu = () => setCollectionMenu({ open: false, collectionId: null, x: 0, y: 0 });
  const closeRpcContextMenu = () => setRpcContextMenu({ open: false, collectionId: '', rpc: null, x: 0, y: 0 });

  useEffect(() => {
    if (!collectionMenu.open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCollectionMenu();
    };
    const handlePointer = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-collection-menu="1"]')) return;
      closeCollectionMenu();
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handlePointer);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handlePointer);
    };
  }, [collectionMenu.open]);

  useEffect(() => {
    if (!rpcContextMenu.open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRpcContextMenu();
    };
    const handlePointer = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-rpc-menu="1"]')) return;
      closeRpcContextMenu();
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handlePointer);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handlePointer);
    };
  }, [rpcContextMenu.open]);

  const openCollectionMenuAt = (collectionId: string, x: number, y: number) => {
    setCollectionMenu({ open: true, collectionId, x, y });
  };

  const getMethodPillClass = (method?: string) => {
    const m = (method || '').toUpperCase();
    if (m === 'GET') return 'bg-success/15 text-success-fg border border-success/15';
    if (m === 'POST') return 'bg-info/15 text-info-fg border border-info/15';
    if (m === 'PUT') return 'bg-warning/15 text-warning-fg border border-warning/15';
    if (m === 'PATCH') return 'bg-grpc/15 text-grpc-fg border border-grpc/40';
    if (m === 'DELETE') return 'bg-danger/15 text-danger-fg border border-danger/15';
    if (m === 'HEAD') return 'bg-grpc-server-stream/15 text-grpc-server-stream-fg border border-grpc-server-stream/40';
    if (m === 'OPTIONS') return 'bg-grpc-bidi/15 text-grpc-bidi-fg border border-grpc-bidi/40';
    if (m === 'GRPC') return 'bg-grpc/25 text-grpc border border-grpc/40';
    return 'bg-card text-muted border border-border';
  };

  return (
    <>
      <div className="w-full h-full bg-card flex flex-col text-fg transition-all duration-300 overflow-hidden">
        {/* Header */}
        <div className="p-4 pb-4 flex-shrink-0">
          <div className="flex items-center justify-between mb-0 min-w-0">
            <div className="flex items-center text-lg font-semibold text-fg min-w-0">
              <button
                type="button"
                onClick={() => onCollapse && onCollapse()}
                className="p-1 mr-2 rounded hover:bg-accent/10 flex-shrink-0"
                title="Collapse sidebar"
              >
                <Archive className="h-5 w-5 text-muted" />
              </button>
              <span className="truncate">Collections</span>
            </div>
            <Tooltip content="Create a new collection" position="bottom">
              <button
                data-tour="new-collection-btn"
                onClick={() => {
                  try { window.dispatchEvent(new CustomEvent('dh:open:create-collection')); } catch {}
                  setShowCreateCollection(true);
                  setIsFirstRunCollection(false);
                }}
                className="inline-flex items-center p-2 rounded-md transition-colors text-muted hover:text-accent hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-ring flex-shrink-0"
              >
                <Plus className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Collections List */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar pb-4 min-w-0">
          {collections.length === 0 ? (
            <div className="p-4 text-center text-muted">
              <Folder className="h-12 w-12 mx-auto mb-2 text-muted" />
              <p className="text-sm">No collections yet</p>
              <p className="text-xs mb-3">Create your first collection to get started.</p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  data-tour="new-collection-btn"
                  className="px-3 py-1.5 rounded-md text-sm bg-accent text-accent-contrast hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-accent/50"
                  onClick={() => {
                    try { window.dispatchEvent(new CustomEvent('dh:open:create-collection')); } catch {}
                    setShowCreateCollection(true);
                  }}
                >
                  New collection
                </button>
                <button
                  type="button"
                  className="text-xs text-muted hover:text-fg underline"
                  onClick={() => { navigate('/docs'); }}
                >
                  What is a collection?
                </button>
              </div>
            </div>
          ) : (
            <div className="p-2">
              {collections.map((collection) => {
                const isExpanded = expandedCollections.has(collection.id);
                const isSelected = selectedCollection?.id === collection.id;

                return (
                  <div key={collection.id} className="mb-2">
                    {/* Collection Header */}
                    <div
                      className={`group flex items-center justify-between p-2 rounded-md cursor-pointer transition-colors ${
                        isSelected ? 'bg-accent/10 text-fg border border-border' : 'hover:bg-accent/10'
                      }`}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openCollectionMenuAt(collection.id, e.clientX, e.clientY);
                      }}
                      onClick={() => {
                        onCollectionSelect(collection);
                        // Track collection selection from sidebar
                        trackCollectionSelection(
                          collection.id,
                          collection.name,
                          collection.requests?.length || 0,
                          'sidebar'
                        );
                      }}
                    >
                      <div className="flex items-center space-x-2 flex-1 min-w-0 overflow-hidden">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const wasExpanded = expandedCollections.has(collection.id);
                            toggleCollection(collection.id);
                            // When expanding, only auto-select if nothing is selected (so RPC methods load).
                            // Do not change selection when user already has a collection selected.
                            if (!wasExpanded && selectedCollection === null) {
                              onCollectionSelect(collection);
                            }
                          }}
                          className="p-1 hover:bg-accent/20 rounded transition-colors focus:bg-accent/10 flex-shrink-0"
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        <Folder className="h-4 w-4 text-muted flex-shrink-0" />
                        <span className="text-sm font-medium truncate min-w-0">{collection.name}</span>
                        {collection.isSample && (
                          <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-accent/10 text-accent border border-border">
                            Sample
                          </span>
                        )}
                        {(() => {
                          const plainReqCount = (collection.requests || []).filter((r) => !(r as { grpcFullMethod?: string }).grpcFullMethod).length;
                          const rpcCount = (rpcMethodsByCollectionId[collection.id] ?? []).length;
                          const total = plainReqCount + rpcCount;
                          return total > 0 ? (
                            <span className="text-xs text-muted bg-card border border-border px-2 py-1 rounded-full flex-shrink-0">
                              {total}
                            </span>
                          ) : null;
                        })()}
                      </div>

                      <div className="flex items-center space-x-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCreateRequest(collection.id);
                          }}
                          className="inline-flex items-center p-2 rounded-md transition-colors text-muted hover:text-accent hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-ring"
                          title="Add Request"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                            openCollectionMenuAt(collection.id, Math.round(rect.right), Math.round(rect.bottom));
                          }}
                          className="inline-flex items-center p-2 rounded-md transition-colors text-muted hover:text-accent hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-ring"
                          title="More"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Requests + RPC Methods List */}
                    {isExpanded && (() => {
                      // Build unified display list: RPC methods first, then only plain HTTP requests (exclude gRPC-backed saved rows)
                      const collectionRpc = rpcMethodsByCollectionId[collection.id] ?? [];
                      const plainRequests = (collection.requests || []).filter((r) => !(r as { grpcFullMethod?: string }).grpcFullMethod);
                      const items: SidebarItem[] = [
                        ...collectionRpc.map((rpc): SidebarItem => ({ kind: 'rpc', rpc })),
                        ...plainRequests.map((request): SidebarItem => ({ kind: 'request', request })),
                      ];
                      const totalItems = items.length;

                      if (totalItems === 0) {
                        return (
                          <div className="ml-6 mt-1 flex items-stretch gap-2">
                            <div className="relative w-4 shrink-0">
                              <div className="absolute left-1/2 top-0 bottom-1/2 w-px bg-border" />
                              <div className="absolute left-1/2 top-1/2 w-2 h-px bg-border" />
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCreateRequest(collection.id);
                              }}
                              className={cn(
                                'flex-1 min-w-0 rounded-lg border-2 border-dashed border-border bg-card/50 py-6 px-4',
                                'flex flex-col items-center justify-center gap-3 text-center',
                                'text-sm text-muted transition-all duration-150',
                                'hover:border-accent/50 hover:bg-accent/5 hover:text-fg hover:ring-2 hover:ring-accent/25 hover:ring-inset',
                                'focus:outline-none focus:ring-2 focus:ring-accent/40 focus:ring-offset-2 focus:ring-offset-card'
                              )}
                            >
                              <span className="font-medium">No requests yet</span>
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent/10 text-accent text-xs font-medium">
                                <Plus className="h-3.5 w-3.5" />
                                Add request
                              </span>
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div className="ml-6 mt-1">
                          {items.map((item, idx) => {
                            const isLast = idx === totalItems - 1;

                            if (item.kind === 'rpc') {
                              const rpc = item.rpc;
                              const syntheticId = `rpc::${rpc.fullMethod}`;
                              const isActive = selectedRequest === syntheticId;
                              return (
                                <div
                                  key={syntheticId}
                                  className={cn(
                                    'group flex items-stretch gap-2 rounded-md cursor-pointer transition-colors',
                                    isActive ? 'bg-accent/10 text-fg' : 'hover:bg-accent/10',
                                  )}
                                  onClick={() => onRequestSelect(collection.id, syntheticId)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setRpcContextMenu({
                                      open: true,
                                      collectionId: collection.id,
                                      rpc,
                                      x: e.clientX,
                                      y: e.clientY,
                                    });
                                  }}
                                >
                                  {/* Tree connector gutter */}
                                  <div className="relative w-4 shrink-0">
                                    <div
                                      className={cn(
                                        'absolute left-1/2 top-0 bottom-0 w-px bg-border',
                                        isLast && 'bottom-1/2',
                                      )}
                                    />
                                    <div className="absolute left-1/2 top-1/2 w-2 h-px bg-border" />
                                  </div>

                                  {/* Row content — same min-height as saved request row for consistent spacing */}
                                  <div className="flex items-center justify-between gap-2 flex-1 py-1.5 pr-2 min-w-0 min-h-[32px]">
                                    <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                                      <span
                                        className={cn(
                                          'inline-flex items-center justify-center px-2 py-0.5 rounded text-[10px] font-semibold tracking-wide w-[50px] flex-shrink-0',
                                          getMethodPillClass('gRPC'),
                                        )}
                                      >
                                        gRPC
                                      </span>
                                      {rpc.httpMethod && (
                                        <span
                                          className={cn(
                                            'inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[9px] font-semibold tracking-wide flex-shrink-0',
                                            getMethodPillClass(rpc.httpMethod),
                                          )}
                                        >
                                          {rpc.httpMethod.toUpperCase()}
                                        </span>
                                      )}
                                      <span className="text-sm truncate min-w-0 text-muted">{rpc.methodName}</span>
                                    </div>
                                    <MethodTypeIcon methodType={rpc.methodType} />
                                  </div>
                                </div>
                              );
                            }

                            // Saved request item
                            const request = item.request;
                            const isActive = selectedRequest === request.id;
                            return (
                              <div
                                key={request.id}
                                className={cn(
                                  'group flex items-stretch gap-2 rounded-md cursor-pointer transition-colors',
                                  isActive ? 'bg-accent/10 text-fg' : 'hover:bg-accent/10',
                                )}
                                onClick={() => onRequestSelect(collection.id, request.id)}
                              >
                                {/* Tree connector gutter */}
                                <div className="relative w-4 shrink-0">
                                  <div
                                    className={cn(
                                      'absolute left-1/2 top-0 bottom-0 w-px bg-border',
                                      isLast && 'bottom-1/2',
                                    )}
                                  />
                                  <div className="absolute left-1/2 top-1/2 w-2 h-px bg-border" />
                                </div>

                                {/* Row content — same min-height as RPC row for consistent spacing */}
                                <div className="flex items-center justify-between gap-2 flex-1 py-1.5 pr-2 min-w-0 min-h-[32px]">
                                  <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                                    <span
                                      className={cn(
                                        'inline-flex items-center justify-center px-2 py-0.5 rounded text-[10px] font-semibold tracking-wide w-[50px] flex-shrink-0',
                                        getMethodPillClass(request.method),
                                      )}
                                    >
                                      {(request.method || 'GET').toUpperCase()}
                                    </span>
                                    <span className="text-sm truncate min-w-0">{request.name}</span>
                                  </div>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRequestDelete(collection.id, request.id);
                                    }}
                                    className="p-1 text-muted hover:text-danger hover:bg-danger/10 focus:bg-danger/10 rounded transition-colors opacity-0 group-hover:opacity-100 transition-opacity"
                                    title="Delete Request"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Collection context menu */}
      {collectionMenu.open && collectionMenu.collectionId && (() => {
        const col = collections.find(c => c.id === collectionMenu.collectionId);
        if (!col) return null;
        const isExpanded = expandedCollections.has(col.id);
        const x = Math.max(8, Math.min(window.innerWidth - 240, collectionMenu.x));
        const y = Math.max(8, Math.min(window.innerHeight - 280, collectionMenu.y));
        return (
          <div
            className="fixed z-50"
            style={{ left: x, top: y }}
            data-collection-menu="1"
            role="menu"
            aria-label="Collection actions"
          >
            <div className="w-56 rounded-md border border-border bg-card shadow-lg overflow-hidden">
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent/10"
                onClick={() => { closeCollectionMenu(); handleCreateRequest(col.id); }}
              >
                <Plus className="h-4 w-4 text-muted" />
                Add request
              </button>
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent/10"
                onClick={() => { closeCollectionMenu(); toggleCollection(col.id); }}
              >
                {isExpanded ? <ChevronDown className="h-4 w-4 text-muted" /> : <ChevronRight className="h-4 w-4 text-muted" />}
                {isExpanded ? 'Collapse' : 'Expand'}
              </button>
              <div className="h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent/10"
                onClick={() => {
                  closeCollectionMenu();
                  setEditingCollectionId(col.id);
                  trackCollectionEdit(col.id, col.name, ['open_edit_modal']);
                }}
              >
                <Pencil className="h-4 w-4 text-muted" />
                Rename / Edit collection
              </button>
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent/10"
                onClick={() => {
                  closeCollectionMenu();
                  setShowProtobufManager(col.id);
                  trackCollectionProtobufManagement(col.id, col.name, 'open');
                }}
              >
                <FileText className="h-4 w-4 text-muted" />
                Manage protos
              </button>
              <div className="h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-danger-fg hover:bg-danger/15"
                onClick={() => { closeCollectionMenu(); handleCollectionDelete(col.id); }}
              >
                <Trash2 className="h-4 w-4" />
                Delete collection
              </button>
            </div>
          </div>
        );
      })()}

      {/* RPC Method context menu */}
      {rpcContextMenu.open && rpcContextMenu.rpc && (() => {
        const x = Math.max(8, Math.min(window.innerWidth - 240, rpcContextMenu.x));
        const y = Math.max(8, Math.min(window.innerHeight - 120, rpcContextMenu.y));
        return (
          <div
            className="fixed z-50"
            style={{ left: x, top: y }}
            data-rpc-menu="1"
            role="menu"
            aria-label="RPC method actions"
          >
            <div className="w-52 rounded-md border border-border bg-card shadow-lg overflow-hidden">
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent/10"
                onClick={() => {
                  const rpc = rpcContextMenu.rpc!;
                  closeRpcContextMenu();
                  // Select the RPC method in the editor (pre-fill handled by editor when user saves)
                  onRequestSelect(rpcContextMenu.collectionId, `rpc::${rpc.fullMethod}`);
                }}
              >
                <Save className="h-4 w-4 text-muted" />
                Save as request
              </button>
              <div className="h-px bg-border" />
              <div className="px-3 py-2 text-xs text-muted">
                <span className="font-medium">gRPC method</span> — cannot be deleted
              </div>
            </div>
          </div>
        );
      })()}

      {/* Create Collection Modal */}
      <CreateCollectionModal
        isOpen={showCreateCollection}
        onClose={() => {
          setShowCreateCollection(false);
          setIsFirstRunCollection(false);
        }}
        onCreate={async (data) => {
          try {
            const created = await createCollection.mutateAsync(data);
            // IMPORTANT: when create succeeds we close the modal via state, but the tour overlay
            // only resumes on an explicit "modal closed" event. Emit it here.
            try { window.dispatchEvent(new CustomEvent('dh:modal:create-collection:closed')); } catch {}
            setShowCreateCollection(false);
            setIsFirstRunCollection(false);
            if (created?.id) {
              onCollectionSelect(created as any);
              setExpandedCollections(prev => new Set([...Array.from(prev), created.id]));
              // Track collection creation
              trackCollectionCreation(
                created.id,
                created.name || data.name,
                isFirstRunCollection ? 'first_run' : 'modal'
              );
              // Track activation milestone for first collection
              trackActivationMilestone('first_collection');
            }
          } catch (e) {
            console.error('Failed to create collection', e);
          }
        }}
        isLoading={createCollection.isLoading}
      />

      {/* Environment Modal (Create/Edit) */}
      <EnvironmentModal
        isOpen={showEnvModal}
        mode={editingEnv ? 'edit' : 'create'}
        initial={editingEnv || undefined as any}
        onClose={() => {
          setShowEnvModal(false);
          setEditingEnv(null);
        }}
        onSave={async (env) => {
          if (editingEnv) {
            if (env.name !== editingEnv.name) {
              await deleteEnvironment.mutateAsync(editingEnv.name);
              await createEnvironment.mutateAsync(env as any);
            } else {
              // Pass only fields that are meant to be updated to avoid server-side conflicts
              await updateEnvironment.mutateAsync({ name: editingEnv.name, data: { variables: env.variables } });
            }
          } else {
            await createEnvironment.mutateAsync(env as any);
            // Track environment creation from first-run flow
            trackEnvironmentCreation(env.name, Object.keys(env.variables || {}).length, 'first_run');
            // Track activation milestone for first environment
            trackActivationMilestone('first_environment');
            onEnvironmentCreated?.(env.name);
          }
          setShowEnvModal(false);
          setEditingEnv(null);
          // Emit event for checklist/progress
          try { window.dispatchEvent(new CustomEvent('dh:firstRun:environment:saved')); } catch {}
        }}
      />

      {/* Collection Edit Modal */}
      {(() => {
        const editingCollection = editingCollectionId ? collections.find(c => c.id === editingCollectionId) : null;
        return (
          <CollectionEditModal
            isOpen={!!editingCollectionId}
            onClose={() => setEditingCollectionId(null)}
            isLoading={updateCollection.isLoading}
            initial={editingCollection ? { name: editingCollection.name, description: (editingCollection as any).description } : null}
            onSave={async (data) => {
              if (!editingCollectionId) return;
              await updateCollection.mutateAsync({ id: editingCollectionId, data: { name: data.name, description: data.description } as any });
              setEditingCollectionId(null);
            }}
          />
        );
      })()}

      {/* Collection Protobuf Manager Modal (no wrapper) */}
      {showProtobufManager !== null && (() => {
        const managingCollection = collections.find(c => c.id === showProtobufManager);
        if (!managingCollection && showProtobufManager) return null;

        return (
          <RegisterProtoWorkspace
            isOpen
            onClose={() => {
              setShowProtobufManager(null);
              if (managingCollection) {
                trackProtobufManagement('close_workspace', 'collection', managingCollection.id);
              }
              // Notify checklist to clear any transient in-progress status
              try { window.dispatchEvent(new CustomEvent('dh:firstRun:protos:closed')); } catch {}
            }}
            {...(managingCollection ? { fixedScope: { type: 'collection', id: managingCollection.id } as any } : {})}
            showScopeSidebar={!managingCollection}
            readOnlyGlobalRows
            allowUploads
          />
        );
      })()}

      {/* Delete Request Confirm Modal */}
      {showDeleteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop-blur backdrop-blur-sm"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowDeleteModal(false);
            if (e.key === 'Enter') {
              const btn = document.getElementById('confirm-delete-btn') as HTMLButtonElement | null;
              btn?.click();
            }
          }}
        >
          <div className="bg-card rounded-lg shadow-lg w-[560px] p-5" role="dialog" aria-modal="true">
            <h3 className="text-base font-semibold text-fg mb-3">Delete request?</h3>
            <p className="text-sm text-muted mb-4">Are you sure you want to delete “{pendingNames.requestName}” from {pendingNames.collectionName}?</p>
            <label className="flex items-center gap-2 mb-4 text-sm text-fg">
              <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} />
              Skip confirmation next time
            </label>
            <div className="flex justify-end gap-2">
              <button
                autoFocus
                className="px-3 py-1.5 rounded border text-sm"
                onClick={() => setShowDeleteModal(false)}
              >
                Cancel
              </button>
              <button
                id="confirm-delete-btn"
                className="px-3 py-1.5 rounded bg-danger text-danger-contrast text-sm"
                onClick={async () => {
                  try {
                    if (dontAskAgain) {
                      await preferencesApi.update({ confirmDeleteRequest: false });
                      setConfirmDeletePref(false);
                    }
                    if (pendingDelete) {
                      await confirmAndDeleteRequest(pendingDelete.collectionId, pendingDelete.requestId);
                    }
                  } finally {
                    setShowDeleteModal(false);
                    setPendingDelete(null);
                  }
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Collection Confirm Modal */}
      {confirmDeleteCollection.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop-blur backdrop-blur-sm">
          <div className="bg-card rounded-lg shadow-lg w-[560px] p-5" role="dialog" aria-modal="true">
            <h3 className="text-base font-semibold text-fg mb-3">Delete collection?</h3>
            <p className="text-sm text-muted mb-4">Are you sure you want to delete “{confirmDeleteCollection.name}”? This will also delete all requests within it.</p>
            <div className="flex justify-end gap-2">
              <button className="px-3 py-1.5 rounded border text-sm" onClick={() => setConfirmDeleteCollection({ open: false })}>Cancel</button>
              <button
                className="px-3 py-1.5 rounded bg-danger text-danger-contrast text-sm"
                onClick={async () => {
                  try {
                    if (confirmDeleteCollection.collectionId) {
                      // Track collection deletion before deletion
                      const collection = collections.find(c => c.id === confirmDeleteCollection.collectionId);
                      if (collection) {
                        trackCollectionDeletion(
                          collection.id,
                          collection.name,
                          collection.requests?.length || 0
                        );
                      }
                      
                      await deleteCollection.mutateAsync(confirmDeleteCollection.collectionId);
                      if (selectedCollection?.id === confirmDeleteCollection.collectionId) {
                        onCollectionSelect(null);
                      }
                    }
                  } finally {
                    setConfirmDeleteCollection({ open: false });
                  }
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
