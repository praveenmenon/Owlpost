import React from 'react';
import { X, FileText, FolderOpen, Upload } from 'lucide-react';
import { useQueryClient } from 'react-query';
import { collectionProtobufApi, protoApi } from '../lib/api';
import { useCollections } from '../lib/useData';

interface RegisterProtoWorkspaceProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RegisterProtoWorkspace: React.FC<RegisterProtoWorkspaceProps> = ({ isOpen, onClose }) => {
  const queryClient = useQueryClient();
  const { data: collections = [] } = useCollections();

  const [scope, setScope] = React.useState<'global' | 'collection'>('global');
  const [selectedCollectionId, setSelectedCollectionId] = React.useState<string>('');
  const [showCollectionDropdown, setShowCollectionDropdown] = React.useState(false);
  const collectionDropdownRef = React.useRef<HTMLDivElement>(null);

  const [registeredProtos, setRegisteredProtos] = React.useState<Array<{ id: number; name: string; updated_at?: string; updatedAt?: string }>>([]);
  const [registeredLoading, setRegisteredLoading] = React.useState<boolean>(false);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [page, setPage] = React.useState(1);
  const pageSize = 10;
  const [collectionSearch, setCollectionSearch] = React.useState('');
  const [depStatus, setDepStatus] = React.useState<{ ok: boolean; missing?: string[]; issues?: Array<{ File?: string; Type: string; Message?: string; Missing?: string; Location?: string; ConflictWith?: string }> } | null>(null);
  const [expandedIssueRows, setExpandedIssueRows] = React.useState<Record<string, boolean>>({});

  const [isActivityOpen, setIsActivityOpen] = React.useState(false);
  const [runningMessage, setRunningMessage] = React.useState<string | null>(null);
  const [activity, setActivity] = React.useState<Array<{ id: number; ts: number; type: 'info'|'success'|'error'; message: string }>>([]);
  const activityIdRef = React.useRef(0);
  const [banner, setBanner] = React.useState<{ type: 'success' | 'error' | 'warning' | 'info'; message: string } | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const directoryInputRef = React.useRef<HTMLInputElement>(null);

  const pushActivity = (type: 'info'|'success'|'error', message: string) => {
    setActivity(prev => [{ id: ++activityIdRef.current, ts: Date.now(), type, message }, ...prev].slice(0, 200));
  };

  const showBanner = (type: 'success' | 'error' | 'warning' | 'info', message: string, timeoutMs = 5000) => {
    setBanner({ type, message });
    if (timeoutMs > 0) {
      window.setTimeout(() => setBanner(null), timeoutMs);
    }
  };

  const fromNow = (iso?: string | number) => {
    if (!iso) return '-';
    const d = new Date(iso);
    const diff = Date.now() - d.getTime();
    const s = Math.floor(diff / 1000);
    if (s < 60) return `${s}s ago`;
    const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
    const days = Math.floor(h / 24); return `${days}d ago`;
  };

  const refreshRegisteredProtos = React.useCallback(async () => {
    try {
      setRegisteredLoading(true);
      if (scope === 'global') {
        const res = await collectionProtobufApi.listGlobal();
        setRegisteredProtos((res.global || []).map((p: any) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt || p.updated_at })));
      } else if (scope === 'collection' && selectedCollectionId) {
        const res = await collectionProtobufApi.listForCollection(selectedCollectionId);
        setRegisteredProtos((res.collection || []).map((p: any) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt || p.updated_at })));
      } else {
        setRegisteredProtos([]);
      }
    } finally {
      setRegisteredLoading(false);
      setPage(1);
    }
  }, [scope, selectedCollectionId]);

  React.useEffect(() => {
    if (!isOpen) return;
    refreshRegisteredProtos();
  }, [isOpen, refreshRegisteredProtos]);

  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (collectionDropdownRef.current && !collectionDropdownRef.current.contains(event.target as Node)) {
        setShowCollectionDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const openFilePicker = async () => {
    if ('showOpenFilePicker' in window) {
      try {
        const fileHandles = await (window as any).showOpenFilePicker({
          multiple: true,
          types: [{ description: 'Protobuf files', accept: { 'text/plain': ['.proto'] } }]
        });
        const files: File[] = [];
        for (const handle of fileHandles) {
          const file = await handle.getFile();
          files.push(file);
        }
        await handleRegisterFiles(files);
        return;
      } catch {
        // User canceled or picker failed; do not trigger fallback
        return;
      }
    }
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const openDirectoryPicker = async () => {
    if ('showDirectoryPicker' in window) {
      try {
        const dirHandle = await (window as any).showDirectoryPicker();
        const files: File[] = [];
        async function collectFiles(dirHandle: any, relativePath = '') {
          for await (const [name, handle] of dirHandle.entries()) {
            const currentPath = relativePath ? `${relativePath}/${name}` : name;
            if (handle.kind === 'file' && name.endsWith('.proto')) {
              const file = await handle.getFile();
              (file as any)._relativePath = currentPath;
              files.push(file);
            } else if (handle.kind === 'directory') {
              await collectFiles(handle, currentPath);
            }
          }
        }
        await collectFiles(dirHandle);
        await handleRegisterFiles(files);
        return;
      } catch {
        // User canceled or picker failed; do not trigger fallback
        return;
      }
    }
    if (directoryInputRef.current) directoryInputRef.current.click();
  };

  const handleRegisterFiles = async (files: File[]) => {
    if (files.length === 0) return;
    if (scope === 'collection' && !selectedCollectionId) {
      pushActivity('error', 'Select a collection before adding files');
      showBanner('error', 'Select a collection before adding files');
      return;
    }
    setRunningMessage(`Uploading ${files.length} file${files.length !== 1 ? 's' : ''}…`);
    pushActivity('info', `Uploading ${files.length} file${files.length !== 1 ? 's' : ''}…`);
    try {
      const extra: Record<string, string> | undefined = (scope === 'collection' && selectedCollectionId) ? { collectionId: selectedCollectionId } : undefined;
      const validation = await protoApi.validateFiles(files, extra);
      const anyErrors = (validation.fileValidations || []).some((fv: any) => (fv.issues || []).some((i: any) => i.type === 'error'));
      if (anyErrors) {
        // Still attempt registration for files without blocking errors
        pushActivity('error', 'Some files have blocking errors; registering valid files only');
        showBanner('warning', 'Some files have blocking errors; registering valid files only');
      }

      let registeredCount = 0;
      if (scope === 'global') {
        // For global, proceed with all files; server will dedupe/handle
        await protoApi.registerFromFiles(files);
        registeredCount = files.length;
      } else if (scope === 'collection' && selectedCollectionId) {
        // Only register files that validated without blocking errors
        const okList: string[] = (validation.fileValidations || [])
          .filter((fv: any) => !fv.issues || !fv.issues.some((i: any) => i.type === 'error'))
          .map((fv: any) => fv.fileName || '');
        const okNames = new Set(okList);
        const okBases = new Set(okList.map((n: string) => (n.split('/')?.pop() || n).split('\\')?.pop() || n));
        const toRegister = files.filter(f => {
          const rel = (f as any)._relativePath as string | undefined;
          if (okNames.size === 0) return true;
          if (rel && okNames.has(rel)) return true;
          if (okNames.has(f.name)) return true;
          if (rel) {
            const base = (rel.split('/')?.pop() || rel).split('\\')?.pop() || rel;
            if (okBases.has(base)) return true;
          }
          return okBases.has(f.name);
        });
        for (const f of toRegister) {
          const content = await f.text();
          const nameForStorage = ((f as any)._relativePath as string) || f.name;
          await collectionProtobufApi.register({ name: nameForStorage, content, scope: 'collection', collectionId: selectedCollectionId });
          registeredCount++;
        }
      }

      pushActivity('success', `Registered ${files.length} file${files.length !== 1 ? 's' : ''}`);
      showBanner('success', `Registered ${registeredCount} file${registeredCount !== 1 ? 's' : ''}`);
      setRunningMessage(null);
      await refreshRegisteredProtos();
      queryClient.invalidateQueries('messageTypes');
      queryClient.refetchQueries('messageTypes');
      // Auto re-check dependencies if in collection scope
      if (scope === 'collection' && selectedCollectionId) {
        try {
          const res: any = await collectionProtobufApi.checkForCollection(selectedCollectionId);
          setDepStatus(res && typeof res.ok === 'boolean' ? { ok: !!res.ok, missing: res.missing, issues: res.issues } : null);
          if (res?.ok) {
            pushActivity('success', 'All dependencies resolved');
          } else if (res?.missing?.length) {
            pushActivity('error', `Still missing: ${res.missing.join(', ')}`);
          }
        } catch {
          pushActivity('error', 'Dependency check failed');
        }
      }
    } catch (e: any) {
      pushActivity('error', e?.message || 'Registration failed');
      showBanner('error', e?.message || 'Registration failed');
      setRunningMessage(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-[var(--modal-bg)] border border-border text-fg rounded-lg shadow-[var(--modal-shadow)] max-w-5xl w-full mx-4 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-border flex-shrink-0">
          <h2 className="text-lg font-semibold text-fg">Protobuf Registry</h2>
          <button onClick={onClose} className="text-muted hover:text-fg transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Workspace */}
        <div className="flex-1 grid grid-cols-12">
          {/* Top banner */}
          {banner && (
            <div className={`col-span-12 px-4 py-2 ${banner.type === 'success' ? 'bg-success/15 border border-success/30 text-success-fg' : banner.type === 'error' ? 'bg-danger/15 border border-danger/30 text-danger-fg' : banner.type === 'warning' ? 'bg-warning/15 border border-warning/30 text-warning-fg' : 'bg-accent/10 border border-accent/30 text-accent'}`}> 
              <div className="flex items-center justify-between">
                <span className="text-sm">{banner.message}</span>
                <button type="button" className="text-xs underline" onClick={() => setBanner(null)}>Dismiss</button>
              </div>
            </div>
          )}
          {/* Sidebar */}
          <aside className="col-span-4 lg:col-span-3 border-r border-border p-4 space-y-4">
            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={() => { setScope('global'); refreshRegisteredProtos(); }}
                className={`px-3 py-1.5 rounded-md text-sm border ${scope === 'global' ? 'bg-accent text-accent-contrast border-accent' : 'bg-card text-fg border-border'}`}
              >
                Global
              </button>
              <button
                type="button"
                onClick={() => { setScope('collection'); }}
                className={`px-3 py-1.5 rounded-md text-sm border ${scope === 'collection' ? 'bg-accent text-accent-contrast border-accent' : 'bg-card text-fg border-border'}`}
              >
                Collections
              </button>
            </div>
            {scope === 'global' ? (
              <div className="bg-card border border-border rounded-lg p-3">
                <div className="text-sm font-medium text-fg mb-1">Global Registry</div>
                <div className="text-xs text-muted">{registeredProtos.length} files · {registeredLoading ? 'Loading…' : 'Ready'}</div>
              </div>
            ) : (
              <div className="space-y-2" ref={collectionDropdownRef}>
                <label className="block text-sm font-medium text-fg">Collection</label>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowCollectionDropdown(!showCollectionDropdown)}
                    className="w-full border border-border rounded-md px-3 py-2 text-left text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent"
                  >
                    <span className={!selectedCollectionId ? 'text-muted' : 'text-fg'}>
                      {selectedCollectionId ? collections.find(c => c.id === selectedCollectionId)?.name : 'Choose a collection…'}
                    </span>
                  </button>
                  {showCollectionDropdown && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-bg border border-border rounded-md shadow-lg z-50">
                      <div className="p-2 border-b border-border">
                        <input
                          type="text"
                          autoFocus
                          placeholder="Search collections…"
                          value={collectionSearch}
                          onChange={(e) => setCollectionSearch(e.target.value)}
                          className="w-full px-2 py-1 text-sm border border-border rounded bg-card text-fg placeholder:text-muted focus:ring-2 focus:ring-accent/50 focus:border-accent"
                        />
                      </div>
                      <div className="max-h-48 overflow-y-auto custom-scrollbar">
                        {(collections.filter(c => c.name.toLowerCase().includes(collectionSearch.toLowerCase()))).map((collection) => (
                          <div key={collection.id} className="flex items-center justify-between px-3 py-2 hover:bg-accent/10">
                            <button
                              type="button"
                              className="text-left flex-1 text-sm text-fg"
                              onClick={async () => {
                                setSelectedCollectionId(collection.id);
                                setShowCollectionDropdown(false);
                                await refreshRegisteredProtos();
                                try {
                                  const res: any = await collectionProtobufApi.checkForCollection(collection.id);
                                  setDepStatus(res && typeof res.ok === 'boolean' ? { ok: !!res.ok, missing: res.missing, issues: res.issues } : null);
                                  if (res && res.ok === false && res.missing && res.missing.length) {
                                    pushActivity('error', `Missing: ${res.missing.join(', ')}`);
                                  }
                                } catch {
                                  setDepStatus(null);
                                }
                              }}
                            >
                              {collection.name}
                            </button>
                          </div>
                        ))}
                        {collections.filter(c => c.name.toLowerCase().includes(collectionSearch.toLowerCase())).length === 0 && (
                          <div className="px-3 py-2 text-sm text-muted">No matches</div>
                        )}
                      </div>
                      {collections.length === 0 && (
                        <div className="px-3 py-2 text-sm text-muted">No collections available. Create a collection first.</div>
                      )}
                    </div>
                  )}
                </div>
                {selectedCollectionId && (
                  <div className="bg-card border border-border rounded-lg p-3">
                    <div className="text-xs text-muted">{`${registeredProtos.length} files`}</div>
                  </div>
                )}
              </div>
            )}
          </aside>

          {/* Right Pane */}
          <section
            className="col-span-8 lg:col-span-9 flex flex-col"
            onDragOver={(e) => { e.preventDefault(); }}
            onDrop={async (e) => {
              e.preventDefault();
              const dt = e.dataTransfer;
              if (!dt) return;
              const fileList: File[] = [];
              if (dt.items) {
                for (const item of Array.from(dt.items)) {
                  if (item.kind === 'file') {
                    const file = item.getAsFile();
                    if (file && file.name.endsWith('.proto')) fileList.push(file);
                  }
                }
              } else {
                for (const f of Array.from(dt.files)) {
                  if (f.name.endsWith('.proto')) fileList.push(f);
                }
              }
              if (fileList.length > 0) {
                await handleRegisterFiles(fileList);
              }
            }}
          >
            {/* Header */}
            <div className="p-4 border-b border-border flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${scope === 'global' ? 'bg-accent/10 text-accent border-accent/20' : 'bg-success/15 text-success-fg border-success/30'}`}>
                  {scope === 'global' ? '🌐 Global' : `📁 Collection`}
                </span>
                {scope === 'collection' && selectedCollectionId && (
                  <span className="text-sm text-muted">{collections.find(c => c.id === selectedCollectionId)?.name}</span>
                )}
              </div>
              <div className="flex items-center space-x-2">
                <input
                  type="text"
                  placeholder="Search files…"
                  value={searchTerm}
                  onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                  className="px-2 py-1 text-sm border border-border rounded bg-card text-fg placeholder:text-muted focus:ring-2 focus:ring-accent/50 focus:border-accent"
                />
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="flex items-center space-x-2 px-3 py-1.5 bg-accent hover:bg-accent/90 text-accent-contrast rounded-md focus:outline-none focus:ring-2 focus:ring-accent/50"
                >
                  <FileText className="h-4 w-4" />
                  <span className="text-sm">Add files</span>
                </button>
                <button
                  type="button"
                  onClick={openDirectoryPicker}
                  className="flex items-center space-x-2 px-3 py-1.5 border border-border text-fg rounded-md hover:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-accent/50"
                >
                  <FolderOpen className="h-4 w-4" />
                  <span className="text-sm">Add directory</span>
                </button>
                {/* Hidden inputs for fallback */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".proto"
                  onChange={async (e) => {
                    const rawFiles = Array.from(e.target.files || []).filter(f => f.name.endsWith('.proto'));
                    await handleRegisterFiles(rawFiles);
                  }}
                  style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                />
                <input
                  ref={directoryInputRef}
                  type="file"
                  multiple
                  onChange={async (e) => {
                    const rawFiles = Array.from(e.target.files || []).filter(f => f.name.endsWith('.proto'));
                    await handleRegisterFiles(rawFiles);
                  }}
                  style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                  {...({ webkitdirectory: '', directory: '' } as any)}
                />
              </div>
            </div>

            {/* Table */}
            <div className="flex-1 overflow-auto p-4">
              {scope === 'collection' && selectedCollectionId && depStatus && depStatus.ok === false && (
                <div className="mb-3 p-3 border border-warning bg-warning/15 rounded text-warning-fg text-sm">
                  Dependency issues detected
                </div>
              )}
              {scope === 'collection' && !selectedCollectionId ? (
                <div className="text-sm text-muted">Select a collection to view and manage its protos.</div>
              ) : registeredLoading ? (
                <div className="text-sm text-muted">Loading…</div>
              ) : registeredProtos.length === 0 ? (
                <div className="border-2 border-dashed border-border rounded-lg p-12 text-center">
                  <Upload className="w-12 h-12 text-muted mx-auto mb-3" />
                  <div className="text-fg font-medium mb-1">No files yet</div>
                  <div className="text-sm text-muted">Add files or drop a folder here. We resolve imports automatically.</div>
                </div>
              ) : (
                <div className="overflow-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="text-left">
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Filename</th>
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Status</th>
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Version</th>
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Updated</th>
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const base = (s: string) => {
                          if (!s) return s;
                          const parts = s.split('/');
                          return parts[parts.length - 1] || s;
                        };
                        const shortFile = (s?: string) => {
                          if (!s) return '';
                          const parts = s.split(/[\\\/]/);
                          return parts[parts.length - 1] || s;
                        };
                        const matchRow = (issue: any, name: string) => {
                          if (!issue || !name) return false;
                          const f = issue.File || '';
                          if (!f) return false;
                          const fb = base(f);
                          return fb === name || f.endsWith('/' + name);
                        };
                        const hasIssue = (name: string) => !!(depStatus?.issues?.some(i => matchRow(i, name)));
                        const filtered = registeredProtos
                          .filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase()));
                        filtered.sort((a, b) => (hasIssue(b.name) ? 1 : 0) - (hasIssue(a.name) ? 1 : 0));
                        const paged = filtered.slice((page-1)*pageSize, (page-1)*pageSize + pageSize);
                        const anyMissing = !!(depStatus?.missing && depStatus.missing.length);
                        return paged.map((p) => (
                          <React.Fragment key={p.id}>
                          <tr className="border-t border-border hover:bg-accent/10">
                            <td
                              className={`py-2 pr-4 max-w-[420px] truncate text-fg ${(depStatus?.issues?.some(i => matchRow(i, p.name)) || anyMissing) ? 'cursor-pointer' : ''}`}
                              title={p.name}
                              onClick={() => {
                                if ((depStatus?.issues?.some(i => matchRow(i, p.name)) || anyMissing)) {
                                  setExpandedIssueRows(prev => ({ ...prev, [p.name]: !prev[p.name] }));
                                }
                              }}
                              role={(depStatus?.issues?.some(i => matchRow(i, p.name)) || anyMissing) ? 'button' : undefined}
                              aria-expanded={!!expandedIssueRows[p.name]}
                            >
                              {p.name}
                              {/* Warning badge if this row has an issue */}
                              {(depStatus?.issues?.some(i => matchRow(i, p.name)) || anyMissing) && (() => {
                                const iss = depStatus.issues && depStatus.issues.find(i => matchRow(i, p.name));
                                const title = iss && (iss.Missing ? `Missing: ${shortFile(iss.Missing)}` : (iss.Message || 'Dependency issue'))
                                  || (depStatus.missing ? `Missing: ${depStatus.missing.map(shortFile).join(', ')}` : 'Dependency issue');
                                return (
                                  <span title={title} className="ml-2 inline-block align-middle text-warning" aria-label="Dependency issue">⚠️</span>
                                );
                              })()}
                            </td>
                            <td className="py-2 pr-4">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-success/20 text-success-fg border border-success/30 text-xs font-medium">Active</span>
                            </td>
                            <td className="py-2 pr-4"><span className="px-2 py-0.5 rounded bg-card text-fg text-xs">—</span></td>
                            <td className="py-2 pr-4 text-fg">{fromNow(p.updatedAt || p.updated_at)}</td>
                            <td className="py-2 pr-4">
                              <div className="flex items-center gap-2">
                                {/* Expand issues toggle when applicable */}
                                {(depStatus?.issues?.some(i => matchRow(i, p.name)) || anyMissing) && (
                                  <button
                                    type="button"
                                    className="text-xs px-2 py-1 border border-border rounded hover:bg-accent/10"
                                    onClick={() => setExpandedIssueRows(prev => ({ ...prev, [p.name]: !prev[p.name] }))}
                                    title="Show dependency issues"
                                  >Details</button>
                                )}
                                <button
                                  type="button"
                                  className="text-xs px-2 py-1 border border-border rounded hover:bg-accent/10"
                                  onClick={async () => {
                                    const input = document.createElement('input');
                                    input.type = 'file';
                                    input.accept = '.proto';
                                    input.onchange = async () => {
                                      const f = (input.files && input.files[0]) || null;
                                      if (!f) return;
                                      await handleRegisterFiles([f]);
                                    };
                                    input.click();
                                  }}
                                >Replace</button>
                                <button
                                  type="button"
                                  className="text-xs px-2 py-1 border border-border rounded hover:bg-danger/10 text-danger"
                                  onClick={async () => {
                                    if (scope === 'collection') {
                                      if (!selectedCollectionId) return;
                                      if (window.confirm(`Delete ${p.name}?`)) {
                                        try {
                                          const res: any = await collectionProtobufApi.delete(selectedCollectionId, String(p.id));
                                          // Show dependency check results if present
                                          if (res && res.dependencyCheck && res.dependencyCheck.ok === false) {
                                            const missing = Array.isArray(res.dependencyCheck.missing) && res.dependencyCheck.missing.length > 0
                                              ? `Missing: ${res.dependencyCheck.missing.join(', ')}`
                                              : 'Dependencies may be broken';
                                            pushActivity('error', missing);
                                          } else {
                                            pushActivity('success', `Deleted ${p.name}`);
                                          }
                                          await refreshRegisteredProtos();
                                          // Re-check dependencies after delete
                                          try {
                                            const chk: any = await collectionProtobufApi.checkForCollection(selectedCollectionId);
                                            setDepStatus(chk && typeof chk.ok === 'boolean' ? { ok: !!chk.ok, missing: chk.missing, issues: chk.issues } : null);
                                            if (chk?.ok) {
                                              pushActivity('success', 'All dependencies resolved');
                                            } else if (chk?.missing?.length) {
                                              pushActivity('error', `Still missing: ${chk.missing.join(', ')}`);
                                            }
                                          } catch {}
                                        } catch (e: any) {
                                          pushActivity('error', e?.message || 'Delete failed');
                                        }
                                      }
                                    } else {
                                      // Global delete: soft delete all versions by filename
                                      if (window.confirm(`Delete global proto ${p.name}?`)) {
                                        try {
                                          await collectionProtobufApi.deleteGlobal(p.name);
                                          pushActivity('success', `Deleted global ${p.name}`);
                                          await refreshRegisteredProtos();
                                          queryClient.invalidateQueries('messageTypes');
                                          queryClient.refetchQueries('messageTypes');
                                        } catch (e: any) {
                                          pushActivity('error', e?.message || 'Global delete failed');
                                        }
                                      }
                                    }
                                  }}
                                >Delete</button>
                              </div>
                            </td>
                          </tr>
                          {/* Inline expandable issues row */}
                          {expandedIssueRows[p.name] && (depStatus?.issues?.some(i => matchRow(i, p.name)) || anyMissing) && (
                            <tr className="bg-card/50">
                              <td colSpan={5} className="px-4 py-3">
                                <div className="space-y-2">
                                  {((depStatus.issues || []).filter(i => matchRow(i, p.name))).map((iss, idx) => (
                                    <div key={idx} className={`text-xs ${iss.Type === 'error' ? 'text-danger-fg' : iss.Type === 'warning' ? 'text-warning-fg' : 'text-muted'}`}>
                                      {iss.Missing ? `Missing import: ${shortFile(iss.Missing)}` : (iss.Message || 'Issue')}
                                      {iss.Location ? ` (${iss.Location})` : ''}
                                      {iss.ConflictWith ? ` — conflicts with ${shortFile(iss.ConflictWith)}` : ''}
                                    </div>
                                  ))}
                                  {(!depStatus?.issues || !(depStatus.issues || []).some(i => matchRow(i, p.name))) && anyMissing && (
                                    <div className="text-xs text-warning-fg">
                                      {`Missing imports: ${depStatus.missing!.map(shortFile).join(', ')}`}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        ));
                      })()}
                    </tbody>
                  </table>
                  <div className="flex items-center justify-end mt-2 space-x-2">
                    <button type="button" disabled={page === 1} onClick={() => setPage(p => Math.max(1, p-1))} className="px-2 py-1 text-xs border border-border rounded disabled:opacity-50 text-muted disabled:text-muted/50">Prev</button>
                    <span className="text-xs text-muted">Page {page}</span>
                    <button type="button" disabled={page*pageSize >= registeredProtos.filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase())).length} onClick={() => setPage(p => p+1)} className="px-2 py-1 text-xs border border-border rounded disabled:opacity-50 text-muted disabled:text-muted/50">Next</button>
                  </div>
                </div>
              )}
            </div>

            {/* Activity */}
            <div className="border-t border-border p-3 flex items-center justify-between">
              <div className="text-sm text-muted">
                {runningMessage ? (<span>{runningMessage}</span>) : (<span>Idle</span>)}
              </div>
              <button
                type="button"
                onClick={() => setIsActivityOpen(!isActivityOpen)}
                className="text-sm text-accent hover:text-accent/90"
              >
                {isActivityOpen ? 'Hide Activity' : 'Show Activity'}
              </button>
            </div>
            {isActivityOpen && (
              <div className="border-t border-border p-3 max-h-40 overflow-auto">
                <ul className="space-y-1 text-xs">
                  {activity.map(a => (
                    <li key={a.id} className="flex items-center justify-between">
                      <span className={`${a.type === 'error' ? 'text-danger-fg' : a.type === 'success' ? 'text-success-fg' : 'text-muted'}`}>{a.message}</span>
                      <span className="text-muted">{fromNow(a.ts)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};


