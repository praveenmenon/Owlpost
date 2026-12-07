import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ChevronDown, Folder, FileText, Plus, Trash2, Pencil, Archive, MoreHorizontal, Save, FolderPlus, Upload, Download } from 'lucide-react';
import { Collection, Environment, RPCMethod } from '../lib/types';
import { Tooltip } from './Tooltip';
import { cn } from '../lib/cn';
import { appPrimaryButtonClass, appSecondaryButtonClass } from './requestActionButton';
import {
  useCreateCollection,
  useDeleteCollection,
  useDeleteRequest,
  useDeleteEnvironment,
  useCreateEnvironment,
  useUpdateEnvironment,
  useUpdateCollection,
  useCollectionsRPCMethods
} from '../lib/useData';
import { loadEnvironmentForEditor } from '../lib/persistEnvironment';
import { saveEnvironmentFromModal } from '../lib/saveEnvironmentFromModal';
import { useQueryClient } from 'react-query';
import { hasProtoCompileIssue } from '../lib/protoIssueUtils';
import { getCollectionItemCount } from '../lib/collectionStats';
import { buildCollectionDisplayItems } from '../lib/collectionDisplayItems';
import { ProtoDependencyWarning } from './ProtoDependencyWarning';
import { PanelChrome } from './PanelChrome';
import { EnvironmentModal } from './EnvironmentModal';
import { CollectionEditModal } from './CollectionEditModal';
import { CreateCollectionModal } from './CreateCollectionModal';
import { preferencesApi } from '../lib/api';
import { ConfirmDialog } from './ConfirmDialog';
import { ShareModal } from './ShareModal';
import { 
  trackCollectionSelection, 
  trackCollectionCreation, 
  trackCollectionDeletion, 
  trackCollectionEdit,
  trackCollectionProtobufManagement,
  trackCollectionUsage,
  trackEnvironmentCreation,
  trackActivationMilestone,
  trackRequestCreation,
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
  ownerSub?: string;
  collections: Collection[];
  selectedCollection: Collection | null;
  selectedRequest: string | null;
  onRequestSelect: (collectionId: string, requestId: string) => void;
  onCollectionSelect: (collection: Collection | null) => void;
  environments?: Environment[];
  onEnvironmentCreated?: (name: string) => void;
  onCollapse?: () => void;
  onOpenProtoRegistry?: (collectionId: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  userKey,
  ownerSub = '',
  collections,
  selectedCollection,
  selectedRequest,
  onRequestSelect,
  onCollectionSelect,
  onEnvironmentCreated,
  onCollapse,
  onOpenProtoRegistry,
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
  const deleteEnvironment = useDeleteEnvironment();
  const createEnvironment = useCreateEnvironment();
  const updateEnvironment = useUpdateEnvironment();
  const queryClient = useQueryClient();
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [editingEnv, setEditingEnv] = useState<Environment | null>(null);
  const [hydratedEditingEnv, setHydratedEditingEnv] = useState<Environment | null>(null);

  useEffect(() => {
    if (!editingEnv) {
      setHydratedEditingEnv(null);
      return;
    }
    if (!ownerSub?.trim()) {
      setHydratedEditingEnv(editingEnv);
      return;
    }
    loadEnvironmentForEditor(ownerSub, editingEnv).then(setHydratedEditingEnv).catch(() => {
      setHydratedEditingEnv(editingEnv);
    });
  }, [editingEnv, ownerSub]);
  const [editingCollectionId, setEditingCollectionId] = useState<string | null>(null);

  // Fetch RPC methods for selected + expanded collections only (avoid fan-out across all collections).
  const rpcDiscoveryCollectionIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedCollection?.id) ids.add(selectedCollection.id);
    for (const id of expandedCollections) ids.add(id);
    return Array.from(ids);
  }, [selectedCollection?.id, expandedCollections]);
  const { methodsByCollectionId, protoIssuesByCollectionId } = useCollectionsRPCMethods(rpcDiscoveryCollectionIds);

  // Delete confirmation modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ collectionId: string; requestId: string } | null>(null);
  const [confirmDeletePref, setConfirmDeletePref] = useState<boolean>(true);
  const [confirmDeleteCollection, setConfirmDeleteCollection] = useState<{ open: boolean; collectionId?: string; name?: string }>({ open: false });
  const [shareModal, setShareModal] = useState<{
    open: boolean;
    mode: 'export-one' | 'export-all' | 'import';
    collectionId?: string;
  }>({ open: false, mode: 'export-one' });
  const [importedHighlightIds, setImportedHighlightIds] = useState<Set<string>>(new Set());
  const [importLiveAnnounce, setImportLiveAnnounce] = useState('');
  const importHighlightGenRef = React.useRef(0);
  const addMenuBtnRef = React.useRef<HTMLButtonElement>(null);
  const addMenuRef = React.useRef<HTMLDivElement>(null);
  const addMenuOpenedByKeyboardRef = React.useRef(false);
  const [addMenu, setAddMenu] = useState<{
    open: boolean;
    left: number;
    top: number;
    focusIndex: number;
  }>({ open: false, left: 0, top: 0, focusIndex: -1 });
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

  useEffect(() => {
    const onExportAll = () => setShareModal({ open: true, mode: 'export-all' });
    const onImportBundle = () => setShareModal({ open: true, mode: 'import' });
    window.addEventListener('dh:export:all', onExportAll);
    window.addEventListener('dh:import:owlpost', onImportBundle);
    return () => {
      window.removeEventListener('dh:export:all', onExportAll);
      window.removeEventListener('dh:import:owlpost', onImportBundle);
    };
  }, []);

  const closeAddMenu = React.useCallback((opts?: { restoreFocus?: boolean }) => {
    setAddMenu((m) => ({ ...m, open: false }));
    if (opts?.restoreFocus) {
      requestAnimationFrame(() => addMenuBtnRef.current?.focus());
    }
  }, []);

  const openAddMenu = React.useCallback((focusIndex: number) => {
    const btn = addMenuBtnRef.current;
    if (!btn) {
      setAddMenu({ open: true, left: 8, top: 8, focusIndex });
      return;
    }
    const rect = btn.getBoundingClientRect();
    setAddMenu({
      open: true,
      left: rect.left,
      top: rect.bottom + 4,
      focusIndex,
    });
  }, []);

  // After the menu paints: clamp horizontally to the viewport; flip up if needed.
  React.useLayoutEffect(() => {
    if (!addMenu.open) return;
    const btn = addMenuBtnRef.current;
    const menu = addMenuRef.current;
    if (!btn || !menu) return;
    const rect = btn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const menuW = menuRect.width;
    const menuH = menuRect.height;
    let left = rect.left;
    if (left + menuW > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - 8 - menuW);
    }
    let top = rect.bottom + 4;
    if (top + menuH > window.innerHeight - 8) {
      top = Math.max(8, rect.top - menuH - 4);
    }
    setAddMenu((m) => {
      if (!m.open) return m;
      if (m.top === top && m.left === left) return m;
      return { ...m, top, left };
    });
  }, [addMenu.open]);

  useEffect(() => {
    if (!addMenu.open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (addMenuRef.current?.contains(t) || addMenuBtnRef.current?.contains(t)) return;
      closeAddMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAddMenu({ restoreFocus: true });
        return;
      }
      const exportDisabled = collections.length === 0;
      const enabledIndexes = [0, 1, ...(exportDisabled ? [] : [2])];
      const curPos = enabledIndexes.indexOf(addMenu.focusIndex);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        let next: number;
        if (curPos < 0) {
          next =
            e.key === 'ArrowDown'
              ? enabledIndexes[0]
              : enabledIndexes[enabledIndexes.length - 1];
        } else {
          const delta = e.key === 'ArrowDown' ? 1 : -1;
          next =
            enabledIndexes[
              (curPos + delta + enabledIndexes.length) % enabledIndexes.length
            ];
        }
        setAddMenu((m) => ({ ...m, focusIndex: next }));
        return;
      }
      if (e.key === 'Enter') {
        const target = e.target as Node | null;
        if (target && addMenuRef.current?.contains(target)) {
          return;
        }
        e.preventDefault();
        const idx = addMenu.focusIndex;
        if (idx < 0) return;
        if (idx === 0) {
          closeAddMenu();
          try { window.dispatchEvent(new CustomEvent('dh:open:create-collection')); } catch {}
          setShowCreateCollection(true);
          setIsFirstRunCollection(false);
        } else if (idx === 1) {
          closeAddMenu();
          setShareModal({ open: true, mode: 'import' });
        } else if (idx === 2 && !exportDisabled) {
          closeAddMenu();
          setShareModal({ open: true, mode: 'export-all' });
        }
      }
    };
    const onResize = () => closeAddMenu();
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [addMenu.open, addMenu.focusIndex, collections.length, closeAddMenu]);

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
    
    trackRequestCreation(collectionId, 'unspecified', false, false, false, 'sidebar_plus');
    trackActivationMilestone('first_request_created');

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
      <PanelChrome className="w-full bg-card text-fg transition-all duration-300">
        <PanelChrome.TitleBar>
          <div className="flex items-center text-lg font-semibold text-fg min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onCollapse && onCollapse()}
              className="p-1 mr-2 rounded-sm hover:bg-accent/10 flex-shrink-0"
              title="Collapse sidebar"
            >
              <Archive className="h-5 w-5 text-muted" />
            </button>
            <span className="truncate">Collections</span>
          </div>
          <Tooltip content="New or import" position="bottom" disabled={addMenu.open}>
            <button
              ref={addMenuBtnRef}
              type="button"
              data-tour="collections-add-menu"
              id="collections-add-menu-btn"
              aria-haspopup="menu"
              aria-expanded={addMenu.open}
              aria-controls="collections-add-menu"
              aria-activedescendant={
                !addMenu.open || addMenu.focusIndex < 0
                  ? undefined
                  : addMenu.focusIndex === 0
                    ? 'collections-add-menu-new'
                    : addMenu.focusIndex === 1
                      ? 'collections-add-menu-import'
                      : collections.length === 0
                        ? undefined
                        : 'collections-add-menu-export-all'
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  addMenuOpenedByKeyboardRef.current = true;
                }
              }}
              onClick={() => {
                if (addMenu.open) {
                  closeAddMenu();
                  return;
                }
                const byKeyboard = addMenuOpenedByKeyboardRef.current;
                addMenuOpenedByKeyboardRef.current = false;
                openAddMenu(byKeyboard ? 0 : -1);
              }}
              className={cn(
                'inline-flex items-center p-2 rounded-md transition-colors flex-shrink-0',
                'outline-none border-0 focus:outline-none focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50',
                addMenu.open
                  ? 'bg-accent/10 text-accent'
                  : 'text-muted hover:text-accent hover:bg-accent/10',
              )}
            >
              <Plus className="h-4 w-4" />
            </button>
          </Tooltip>
        </PanelChrome.TitleBar>

        <PanelChrome.Body className="overflow-y-auto custom-scrollbar">
          <div className="sr-only" aria-live="polite">
            {importLiveAnnounce}
          </div>
          {collections.length === 0 ? (
            <div className="dh-panel-padding text-center text-muted">
              <Folder className="h-12 w-12 mx-auto mb-2 text-muted" />
              <p className="text-sm">No collections yet</p>
              <p className="text-xs mb-3">Create a collection, or import one someone shared.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  data-tour="new-collection-empty"
                  className={appPrimaryButtonClass}
                  onClick={() => {
                    try { window.dispatchEvent(new CustomEvent('dh:open:create-collection')); } catch {}
                    setShowCreateCollection(true);
                  }}
                >
                  New collection
                </button>
                <button
                  type="button"
                  data-testid="sidebar-empty-import"
                  className={appSecondaryButtonClass}
                  onClick={() => setShareModal({ open: true, mode: 'import' })}
                >
                  Import from file…
                </button>
              </div>
              <button
                type="button"
                className="mt-2 text-xs text-muted hover:text-fg underline"
                onClick={() => { navigate('/docs'); }}
              >
                What is a collection?
              </button>
            </div>
          ) : (
            <div className="px-row pb-4 pt-0">
              {collections.map((collection, collectionIndex) => {
                const isExpanded = expandedCollections.has(collection.id);
                const isSelected = selectedCollection?.id === collection.id;
                const justImported = importedHighlightIds.has(collection.id);

                return (
                  <div key={collection.id} className="mb-2" data-collection-id={collection.id}>
                    {/* Collection Header */}
                    <div
                      className={cn(
                        'group flex items-center justify-between rounded-md cursor-pointer transition-colors',
                        collectionIndex === 0
                          ? 'px-row min-h-(--panel-toolbar-min-h)'
                          : 'p-row',
                        justImported
                          ? 'bg-accent/15 text-fg border border-border'
                          : isSelected
                            ? 'bg-accent/10 text-fg border border-border'
                            : 'hover:bg-accent/10',
                      )}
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
                          className="p-1 hover:bg-accent/20 rounded-sm transition-colors focus:bg-accent/10 flex-shrink-0"
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        <Folder className="h-4 w-4 text-muted flex-shrink-0" />
                        <span className="text-sm font-medium truncate min-w-0">{collection.name}</span>
                        {justImported && (
                          <span className="text-xs text-muted shrink-0">Imported</span>
                        )}
                        {hasProtoCompileIssue(protoIssuesByCollectionId[collection.id]) && (
                          <ProtoDependencyWarning
                            check={protoIssuesByCollectionId[collection.id]!}
                            interactive
                            tooltipPosition="right"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenProtoRegistry?.(collection.id);
                              trackCollectionProtobufManagement(collection.id, collection.name, 'open');
                            }}
                          />
                        )}
                        {collection.isSample && (
                          <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-accent/10 text-accent border border-border">
                            Sample
                          </span>
                        )}
                        {(() => {
                          const total = getCollectionItemCount(collection);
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
                          className="inline-flex items-center p-2 rounded-md transition-colors text-muted hover:text-accent hover:bg-accent/10 focus:outline-hidden focus:ring-2 focus:ring-ring"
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
                          className="inline-flex items-center p-2 rounded-md transition-colors text-muted hover:text-accent hover:bg-accent/10 focus:outline-hidden focus:ring-2 focus:ring-ring"
                          title="More"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Requests + RPC Methods List */}
                    {isExpanded && (() => {
                      // Build unified display list: RPC methods first, then only plain HTTP requests (exclude gRPC-backed saved rows)
                      const collectionRpc = methodsByCollectionId[collection.id] ?? [];
                      const items = buildCollectionDisplayItems(collection, collectionRpc) as SidebarItem[];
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
                                'focus:outline-hidden focus:ring-2 focus:ring-accent/40 focus:ring-offset-2 focus:ring-offset-card'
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
                              const isActive = selectedCollection?.id === collection.id && selectedRequest === syntheticId;
                              return (
                                <div
                                  key={`${collection.id}::${syntheticId}`}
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
                                  <div className="flex items-center justify-between gap-2 flex-1 py-row pr-2 min-w-0 min-h-[32px]">
                                    <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                                      <span
                                        className={cn(
                                          'inline-flex items-center justify-center px-2 py-0.5 rounded-sm text-[10px] font-semibold tracking-wide w-[50px] flex-shrink-0',
                                          getMethodPillClass('gRPC'),
                                        )}
                                      >
                                        gRPC
                                      </span>
                                      {rpc.httpMethod && (
                                        <span
                                          className={cn(
                                            'inline-flex items-center justify-center px-1.5 py-0.5 rounded-sm text-[9px] font-semibold tracking-wide flex-shrink-0',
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
                                <div className="flex items-center justify-between gap-2 flex-1 py-row pr-2 min-w-0 min-h-[32px]">
                                  <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                                    <span
                                      className={cn(
                                        'inline-flex items-center justify-center px-2 py-0.5 rounded-sm text-[10px] font-semibold tracking-wide w-[50px] flex-shrink-0',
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
                                    className="p-1 text-muted hover:text-danger hover:bg-danger/10 focus:bg-danger/10 rounded-sm transition-colors opacity-0 group-hover:opacity-100 transition-opacity"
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
        </PanelChrome.Body>
      </PanelChrome>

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
                  onOpenProtoRegistry?.(col.id);
                  trackCollectionProtobufManagement(col.id, col.name, 'open');
                }}
              >
                <FileText className="h-4 w-4 text-muted" />
                Manage protos
              </button>
              <button
                type="button"
                role="menuitem"
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent/10"
                onClick={() => {
                  closeCollectionMenu();
                  setShareModal({ open: true, mode: 'export-one', collectionId: col.id });
                }}
              >
                <Archive className="h-4 w-4 text-muted" />
                Export…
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
        initial={hydratedEditingEnv ?? editingEnv ?? undefined}
        onClose={() => {
          setShowEnvModal(false);
          setEditingEnv(null);
        }}
        onSave={async (env) => {
          await saveEnvironmentFromModal(ownerSub, env, editingEnv?.name ?? null, {
            create: createEnvironment,
            update: updateEnvironment,
            delete: deleteEnvironment,
          });
          if (!editingEnv) {
            trackEnvironmentCreation(env.name, Object.keys(env.variables || {}).length, 'first_run');
            trackActivationMilestone('first_environment');
            onEnvironmentCreated?.(env.name);
          }
          await queryClient.invalidateQueries('environments');
          setShowEnvModal(false);
          setEditingEnv(null);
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

      <ConfirmDialog
        open={showDeleteModal}
        title="Delete request?"
        description={`Are you sure you want to delete “${pendingNames.requestName}” from ${pendingNames.collectionName}?`}
        confirmLabel="Delete"
        variant="danger"
        focusTarget="cancel"
        onCancel={() => setShowDeleteModal(false)}
        onConfirm={async () => {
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
        <label className="flex items-center gap-2 text-sm text-fg">
          <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} />
          Skip confirmation next time
        </label>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDeleteCollection.open}
        title="Delete collection?"
        description={`Are you sure you want to delete “${confirmDeleteCollection.name}”? This will also delete all requests within it.`}
        confirmLabel="Delete"
        variant="danger"
        focusTarget="cancel"
        onCancel={() => setConfirmDeleteCollection({ open: false })}
        onConfirm={async () => {
          try {
            if (confirmDeleteCollection.collectionId) {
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
          } catch (e) {
            console.error('Failed to delete collection', e);
            // Refetch so a self-healed disk id replaces a stale "undefined" id.
            queryClient.invalidateQueries('collections');
          } finally {
            setConfirmDeleteCollection({ open: false });
          }
        }}
      />

      {addMenu.open && (
        <div
          ref={addMenuRef}
          id="collections-add-menu"
          role="menu"
          aria-label="Collections actions"
          data-testid="collections-add-menu"
          className="fixed z-50"
          style={{ left: addMenu.left, top: addMenu.top }}
        >
          <div className="w-56 rounded-md border border-border bg-card shadow-lg overflow-hidden">
            <button
              type="button"
              id="collections-add-menu-new"
              role="menuitem"
              className={cn(
                'w-full flex items-center gap-2 px-3 py-2 text-sm',
                addMenu.focusIndex === 0 ? 'bg-accent/10' : 'hover:bg-accent/10',
              )}
              onClick={() => {
                closeAddMenu();
                try { window.dispatchEvent(new CustomEvent('dh:open:create-collection')); } catch {}
                setShowCreateCollection(true);
                setIsFirstRunCollection(false);
              }}
            >
              <FolderPlus className="h-4 w-4 text-muted" />
              New collection
            </button>
            <button
              type="button"
              id="collections-add-menu-import"
              role="menuitem"
              data-testid="collections-add-import"
              className={cn(
                'w-full flex items-center gap-2 px-3 py-2 text-sm',
                addMenu.focusIndex === 1 ? 'bg-accent/10' : 'hover:bg-accent/10',
              )}
              onClick={() => {
                closeAddMenu();
                setShareModal({ open: true, mode: 'import' });
              }}
            >
              <Upload className="h-4 w-4 text-muted" />
              Import from file…
            </button>
            <div className="h-px bg-border" />
            <button
              type="button"
              id="collections-add-menu-export-all"
              role="menuitem"
              data-testid="collections-add-export-all"
              aria-disabled={collections.length === 0}
              title={collections.length === 0 ? 'No collections yet.' : undefined}
              disabled={collections.length === 0}
              className={cn(
                'w-full flex items-center gap-2 px-3 py-2 text-sm',
                collections.length === 0
                  ? 'text-muted cursor-not-allowed opacity-60'
                  : addMenu.focusIndex === 2
                    ? 'bg-accent/10'
                    : 'hover:bg-accent/10',
              )}
              onClick={() => {
                if (collections.length === 0) return;
                closeAddMenu();
                setShareModal({ open: true, mode: 'export-all' });
              }}
            >
              <Download className="h-4 w-4 text-muted" />
              <span className="grow text-left">Export all collections…</span>
              {collections.length === 0 && (
                <span className="text-xs text-muted shrink-0">No collections yet.</span>
              )}
            </button>
          </div>
        </div>
      )}

      <ShareModal
        open={shareModal.open}
        mode={shareModal.mode}
        collectionId={shareModal.collectionId}
        onClose={() => setShareModal((s) => ({ ...s, open: false }))}
        onDone={async (result) => {
          const ids = result?.importedCollectionIds || [];
          // invalidateQueries already refetches active queries — avoid a second fetch.
          await Promise.all([
            queryClient.invalidateQueries('collections'),
            queryClient.invalidateQueries('environments'),
          ]);
          if (ids.length === 0) return;
          const firstId = ids[0];
          const list =
            (queryClient.getQueryData('collections') as Collection[] | undefined) || collections;
          const first = list.find((c) => c.id === firstId) || null;
          if (first) onCollectionSelect(first);
          setExpandedCollections((prev) => new Set([...Array.from(prev), ...ids]));
          const gen = ++importHighlightGenRef.current;
          setImportedHighlightIds(new Set(ids));
          const announce =
            ids.length === 1
              ? `Imported ${first?.name || 'collection'}`
              : `Imported ${ids.length} collections`;
          setImportLiveAnnounce(announce);
          requestAnimationFrame(() => {
            document
              .querySelector(`[data-collection-id="${firstId}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          });
          window.setTimeout(() => {
            // Only clear if this is still the latest import highlight.
            if (importHighlightGenRef.current !== gen) return;
            setImportedHighlightIds(new Set());
            setImportLiveAnnounce('');
          }, 2000);
        }}
      />
    </>
  );
};
