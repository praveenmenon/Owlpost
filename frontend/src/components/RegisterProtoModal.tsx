import React, { useState, useRef } from 'react';
import { X, FileText, Folder, Upload, FolderOpen, Globe, FolderOpen as CollectionIcon, ChevronRight, AlertCircle, ChevronDown, Copy, Trash2 } from 'lucide-react';

import { protoApi, collectionProtobufApi } from '../lib/api';
import { useQueryClient } from 'react-query';
import { useCollections } from '../lib/useData';

interface RegisterProtoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRegister: (data: { path: string; includePaths?: string[] }) => void;
  isLoading: boolean;
}

type Step = 'scope' | 'files' | 'review';

export const RegisterProtoModal: React.FC<RegisterProtoModalProps> = ({
  isOpen,
  onClose,
  onRegister,
  isLoading
}) => {
  const [currentStep, setCurrentStep] = useState<Step>('scope');
  const [path, setPath] = useState('');
  const [includePaths, setIncludePaths] = useState('');
  const [isDirectory, setIsDirectory] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadMethod, setUploadMethod] = useState<'path' | 'upload'>('upload');
  const [scope, setScope] = useState<'global' | 'collection'>('global');
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('');
  const [showCollectionDropdown, setShowCollectionDropdown] = useState(false);
  // Registered protos panel state
  const [registeredProtos, setRegisteredProtos] = useState<Array<{ id: number; name: string; updated_at?: string; updatedAt?: string }>>([]);
  const [registeredLoading, setRegisteredLoading] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [fileFilter, setFileFilter] = useState('');
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [showUpToDateFiles, setShowUpToDateFiles] = useState(false);
  const [validationResults, setValidationResults] = useState<{
    isValid: boolean;
    fileValidations: Array<{
      fileName: string;
      fileSize: number;
      status: 'success' | 'warning' | 'error';
      issues: Array<{
        type: 'error' | 'warning';
        message: string;
        location?: string;
        action?: string;
      }>;
      fileStatus: 'new' | 'up-to-date' | 'updating' | 'conflict';
      currentVersion?: string;
      proposedVersion?: string;
      contentHash?: string;
      existingProtoId?: number;
      compatibilityIssues?: Array<{
        type: 'blocking' | 'non-blocking';
        message: string;
        field?: string;
        service?: string;
      }>;
    }>;
  }>({
    isValid: false,
    fileValidations: []
  });
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [showAllIssueRows, setShowAllIssueRows] = useState<Set<string>>(new Set());
  const [isValidating, setIsValidating] = useState(false);
  const validationRunIdRef = useRef(0);
  const [protocError, setProtocError] = useState<{
    type: 'missing_dependencies' | 'generic' | 'simple_guidance';
    message: string;
    missingFiles?: string[];
    fullError: string;
  } | null>(null);

  const queryClient = useQueryClient();
  const { data: collections = [] } = useCollections();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const collectionDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (collectionDropdownRef.current && !collectionDropdownRef.current.contains(event.target as Node)) {
        setShowCollectionDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Lightweight relative time helper
  const fromNow = (iso?: string) => {
    if (!iso) return '-';
    const d = new Date(iso);
    const diff = Date.now() - d.getTime();
    const s = Math.floor(diff / 1000);
    if (s < 60) return `${s}s ago`;
    const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
    const days = Math.floor(h / 24); return `${days}d ago`;
  };

  // Fetch registered protos for the current scope/collection
  React.useEffect(() => {
    const run = async () => {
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
    };
    run();
  }, [scope, selectedCollectionId]);

  // Auto-validate files whenever selectedFiles changes
  React.useEffect(() => {
    validateProtoFiles(selectedFiles);
  }, [selectedFiles]);

  // Extract missing proto file dependencies from protoc error message
  const extractMissingDependencies = (errorMsg: string): string[] => {
    const missingFiles = new Set<string>();
    
    // Handle the full error message which might include "protoc failed: exit status 1, output: ..."
    let outputSection = errorMsg;
    if (errorMsg.includes('output: ')) {
      outputSection = errorMsg.split('output: ')[1] || errorMsg;
    }
    
    const lines = outputSection.split('\n');
    
    for (const line of lines) {
      // Look for "File not found" patterns (more flexible)
      const fileNotFoundMatch = line.match(/([^:\s]+\.proto): File not found\.?/);
      if (fileNotFoundMatch) {
        missingFiles.add(fileNotFoundMatch[1]);
      }
      
      // Look for Import patterns
      const importMatch = line.match(/Import "([^"]+\.proto)" was not found/);
      if (importMatch) {
        missingFiles.add(importMatch[1]);
      }
      
      // Look for import patterns in error messages like "payment3_orchestratorpb.proto:8:1: Import "common/conf.proto" was not found"
      const importErrorMatch = line.match(/Import "([^"]+\.proto)" was not found or had errors/);
      if (importErrorMatch) {
        missingFiles.add(importErrorMatch[1]);
      }
    }
    
    return Array.from(missingFiles);
  };



  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProtocError(null); // Clear any previous errors
    
    try {
      if (uploadMethod === 'upload') {
        if (selectedFiles.length === 0) return;

        // Debug what we're sending
        console.log('Submitting files:', selectedFiles.map(f => ({ 
          name: f.name, 
          webkitRelativePath: (f as any).webkitRelativePath,
          _relativePath: (f as any)._relativePath,
          relativePath: (f as any).webkitRelativePath || (f as any)._relativePath || f.name,
          type: f.type, 
          size: f.size 
        })));
        
        // Implement transactional upsert based on file status
        const newFiles = validationResults.fileValidations.filter(fv => fv.fileStatus === 'new');
        const updatingFiles = validationResults.fileValidations.filter(fv => fv.fileStatus === 'updating');
        const upToDateFiles = validationResults.fileValidations.filter(fv => fv.fileStatus === 'up-to-date');
        
        console.log(`Registration summary: ${newFiles.length} new, ${updatingFiles.length} updating, ${upToDateFiles.length} up-to-date`);
        
        // Process new files
        for (const fv of newFiles) {
          const file = selectedFiles.find(f => f.name === fv.fileName);
          if (file) {
            const content = await file.text();
            if (scope === 'collection' && selectedCollectionId) {
              await collectionProtobufApi.register({
                name: file.name,
                content,
                scope: 'collection',
                collectionId: selectedCollectionId
              });
            } else {
              // For global scope, use the existing API
              await protoApi.registerFromFiles([file]);
            }
          }
        }
        
        // Process updating files
        for (const fv of updatingFiles) {
          const file = selectedFiles.find(f => f.name === fv.fileName);
          if (file && fv.existingProtoId) {
            const content = await file.text();
            if (scope === 'collection' && selectedCollectionId) {
              // For collection scope, create new version
              await collectionProtobufApi.register({
                name: file.name,
                content,
                scope: 'collection',
                collectionId: selectedCollectionId
              });
            } else {
              // For global scope, create new version
              await protoApi.registerFromFiles([file]);
            }
          }
        }
        
        // Up-to-date files require no action (no-op)
        console.log(`${upToDateFiles.length} files are up-to-date and require no changes`);
        // Ensure dropdown updates immediately
        queryClient.invalidateQueries('messageTypes');
        queryClient.refetchQueries('messageTypes');
      } else {
        if (!path.trim()) return;

        const includePathsArray = includePaths.trim() 
          ? includePaths.split(',').map(p => p.trim()).filter(Boolean)
          : undefined;

        // Use the appropriate API based on scope
        if (scope === 'collection' && selectedCollectionId) {
          // For collection-scoped registration, we need to read file contents
          // This is a limitation of path-based registration - we can't easily get file contents
          // So we'll show an error suggesting to use file upload instead
          setProtocError({
            type: 'generic',
            message: 'Collection-scoped registration requires file upload. Please switch to File Upload mode.',
            fullError: 'Path-based registration cannot be used for collection scope'
          });
          return;
        } else {
          // Use the global path-based API
          onRegister({
            path: path.trim(),
            includePaths: includePathsArray
          });
        }
        // Invalidate list since the mutation lives outside this component for path mode
        queryClient.invalidateQueries('messageTypes');
        queryClient.refetchQueries('messageTypes');
      }

      // Reset form
      setPath('');
      setIncludePaths('');
      setIsDirectory(false);
      setSelectedFiles([]);
      setUploadMethod('upload');
      setCurrentStep('scope');
      setSelectedCollectionId('');
      setShowCollectionDropdown(false);
      
      // Close modal on success
      onClose();
    } catch (error: any) {
      console.error('Failed to register protobuf files:', error);
      
      // Handle specific protoc dependency errors
      if (error.message && error.message.includes('protoc failed')) {
        const errorMsg = error.message;
        if (errorMsg.includes('File not found') || errorMsg.includes('Import') || errorMsg.includes('was not found')) {
          // For upload mode, show simple guidance
          if (uploadMethod === 'upload') {
            setProtocError({
              type: 'simple_guidance',
              message: 'Couldn\'t resolve imports. Click Add Directory to upload the whole folder and try again.',
              fullError: errorMsg
            });
            return;
          }
          
          // For path mode, show detailed dependency info
          const missingFiles = extractMissingDependencies(errorMsg);
          console.log('Extracted missing files:', missingFiles);
          console.log('Full error for parsing:', errorMsg);
          
          setProtocError({
            type: 'missing_dependencies',
            message: 'Missing protobuf dependencies',
            missingFiles,
            fullError: errorMsg
          });
          return;
        }
      }
      
      // Generic error
      setProtocError({
        type: 'generic',
        message: error.message || 'Failed to register protobuf files',
        fullError: error.message
      });
    }
  };

  const handleClose = () => {
    if (!isLoading) {
      setPath('');
      setIncludePaths('');
      setIsDirectory(false);
      setSelectedFiles([]);
      setUploadMethod('upload');
      setCurrentStep('scope');
      setSelectedCollectionId('');
      setShowCollectionDropdown(false);
      setValidationResults({
        isValid: false,
        fileValidations: []
      });
      setExpandedRows(new Set());
      setProtocError(null);
      onClose();
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    console.log('handleFileSelect called - using traditional input');
    const rawFiles = Array.from(e.target.files || []).filter(f => f.name.endsWith('.proto'));
    console.log('Proto files selected:', rawFiles.map(f => f.name));
    
    // Just add files directly - backend will handle import resolution
    addFiles(rawFiles);
  };

  const handleDirectorySelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = Array.from(e.target.files || []).filter(f => f.name.endsWith('.proto'));
    console.log('Directory selected, proto files:', rawFiles.map(f => f.name));
    
    // Just add files directly - backend will handle import resolution
    addFiles(rawFiles);
    setIsDirectory(true);
  };

  // Add files to the existing collection (avoiding duplicates by relative path)
  const addFiles = (newFiles: File[]) => {
    setSelectedFiles(prev => {
      const byKey: Map<string, File> = new Map();
      const keyOf = (f: File) => ((f as any)._relativePath || (f as any).webkitRelativePath || f.name) as string;
      const nameOf = (f: File) => f.name as string;

      // Seed with existing files
      for (const f of prev) {
        byKey.set(keyOf(f), f);
      }

      // When adding, if another file with same base name exists but without a directory,
      // prefer the one that includes directories (more precise import path).
      for (const nf of newFiles) {
        const newKey = keyOf(nf);
        const newName = nameOf(nf);

        // Replace any existing entry whose base name matches but has a flat key
        for (const [k, existing] of Array.from(byKey.entries())) {
          if (nameOf(existing) === newName) {
            const hasDirExisting = k.includes('/');
            const hasDirNew = newKey.includes('/');
            if (!hasDirExisting && hasDirNew) {
              byKey.delete(k);
            }
          }
        }

        if (!byKey.has(newKey)) {
          byKey.set(newKey, nf);
        }
      }

      const next = Array.from(byKey.values());
      console.log(`Added ${Math.max(0, next.length - prev.length)} new files, ${Math.max(0, newFiles.length - (next.length - prev.length))} duplicates/updates handled`);
      // Trigger immediate re-validation
      validateProtoFiles(next);
      return next;
    });
  };

  // Validate proto files
  const validateProtoFiles = async (files: File[]) => {
    if (files.length === 0) {
      setValidationResults({
        isValid: false,
        fileValidations: []
      });
      return;
    }

    try {
      const runId = ++validationRunIdRef.current;
      setIsValidating(true);
      // Prefer backend validation for thorough checks
      const resp = await protoApi.validateFiles(files);

      // If another validation started since we awaited, ignore this result
      if (runId !== validationRunIdRef.current) return;

      const fileValidations = (resp.fileValidations || []).map(fv => {
        const mappedIssues = (fv.issues || []).map(issue => ({
          // Map 'info' to 'warning' for current UI which tracks error/warning
          type: (issue.type === 'error' ? 'error' : 'warning') as 'error' | 'warning',
          message: issue.message,
          location: issue.location || (issue.line ? `${issue.line}${issue.column ? ':' + issue.column : ''}` : undefined),
          action: issue.action,
        }));

        const hasErrors = mappedIssues.some(i => i.type === 'error');
        const hasWarnings = mappedIssues.some(i => i.type === 'warning');
        let status: 'success' | 'warning' | 'error' = 'success';
        if (hasErrors) status = 'error'; else if (hasWarnings) status = 'warning';

        return {
          fileName: fv.fileName || '',
          fileSize: fv.fileSize || 0,
          status,
          issues: mappedIssues,
          fileStatus: 'new' as const,
          currentVersion: undefined,
          proposedVersion: undefined,
          contentHash: undefined,
          existingProtoId: undefined,
          compatibilityIssues: undefined
        };
      });

      const isValid = fileValidations.every(fv => fv.status === 'success');

      setValidationResults({ isValid, fileValidations });
      
      // Check file status after validation
      await checkFileStatus(files);
      
      setIsValidating(false);
    } catch (error) {
      // Fallback: lightweight client-side heuristics if backend validation fails
      try {
        const fileValidations = await Promise.all(files.map(async (file) => {
          const issues: Array<{ type: 'error' | 'warning'; message: string; location?: string; action?: string }>=[];
          try {
            const text = await file.text();
            if (!/syntax\s*=\s*"proto(2|3)"/i.test(text)) {
              issues.push({ type: 'warning', message: 'Missing syntax declaration (proto2/proto3)' });
            }
            if (!/package\s+[^;]+;/i.test(text)) {
              issues.push({ type: 'warning', message: 'Missing package declaration' });
            }
            if (!/message\s+\w+/i.test(text) && !/service\s+\w+/i.test(text)) {
              issues.push({ type: 'warning', message: 'No messages or services defined' });
            }
          } catch {}

          const hasErrors = issues.some(i => i.type === 'error');
          const hasWarnings = issues.some(i => i.type === 'warning');
          let status: 'success' | 'warning' | 'error' = 'success';
          if (hasErrors) status = 'error'; else if (hasWarnings) status = 'warning';
          return { 
          fileName: file.name, 
          fileSize: file.size, 
          status, 
          issues,
          fileStatus: 'new' as const,
          currentVersion: undefined,
          proposedVersion: undefined,
          contentHash: undefined,
          existingProtoId: undefined,
          compatibilityIssues: undefined
        };
        }));

        const isValid = fileValidations.every(fv => fv.status === 'success');
        setValidationResults({ isValid, fileValidations });
      } catch {
        setValidationResults({ isValid: false, fileValidations: [] });
      }
      setIsValidating(false);
    }
  };

  // Load existing files from the selected scope to show in Step 2
  const loadExistingFiles = async () => {
    if (scope === 'global' || (scope === 'collection' && selectedCollectionId)) {
      try {
        let existingProtos: Array<{ id: number; name: string; content: string; version: string }> = [];
        
        if (scope === 'global') {
          const res = await collectionProtobufApi.listGlobal();
          existingProtos = (res.global || []).map((p: any) => ({
            id: p.id,
            name: p.name,
            content: p.content,
            version: p.version || 'v1.0.0'
          }));
        } else if (scope === 'collection' && selectedCollectionId) {
          const res = await collectionProtobufApi.listForCollection(selectedCollectionId);
          existingProtos = (res.collection || []).map((p: any) => ({
            id: p.id,
            name: p.name,
            content: p.content,
            version: p.version || 'v1.0.0'
          }));
        }

        // Convert existing protos to File objects for display
        const existingFiles = existingProtos.map(proto => {
          const file = new File([proto.content], proto.name, { type: 'text/plain' });
          (file as any)._relativePath = proto.name;
          (file as any)._existingProtoId = proto.id;
          (file as any)._currentVersion = proto.version;
          (file as any)._isExisting = true;
          return file;
        });

        // Add existing files to the selected files list
        if (existingFiles.length > 0) {
          setSelectedFiles(prev => {
            const combined = [...prev, ...existingFiles];
            // Validate the combined files
            validateProtoFiles(combined);
            return combined;
          });
        }
      } catch (error) {
        console.error('Failed to load existing files:', error);
      }
    }
  };

  // Check file status against existing protos and determine versioning
  const checkFileStatus = async (files: File[]) => {
    if (files.length === 0) return;
    
    try {
      // Get existing protos for the current scope
      let existingProtos: Array<{ id: number; name: string; content: string; version: string }> = [];
      
      if (scope === 'global') {
        const res = await collectionProtobufApi.listGlobal();
        existingProtos = (res.global || []).map((p: any) => ({
          id: p.id,
          name: p.name,
          content: p.content,
          version: p.version || 'v1.0.0'
        }));
      } else if (scope === 'collection' && selectedCollectionId) {
        const res = await collectionProtobufApi.listForCollection(selectedCollectionId);
        existingProtos = (res.collection || []).map((p: any) => ({
          id: p.id,
          name: p.name,
          content: p.content,
          version: p.version || 'v1.0.0'
        }));
      }

                      // Update validation results with file status
        setValidationResults(prev => {
          const updatedValidations = prev.fileValidations.map(fv => {
            // Check if this is an existing file that was loaded
            const file = files.find(f => f.name === fv.fileName);
            const isExisting = file && (file as any)._isExisting;
            
            if (isExisting) {
              // This is an existing file - mark as up-to-date
              return {
                ...fv,
                fileStatus: 'up-to-date' as const,
                currentVersion: (file as any)._currentVersion || 'v1.0.0',
                proposedVersion: (file as any)._currentVersion || 'v1.0.0',
                contentHash: undefined,
                existingProtoId: (file as any)._existingProtoId,
                compatibilityIssues: undefined
              };
            }

            // Check if this file exists in the registry
            const existingProto = existingProtos.find(p => p.name === fv.fileName);
            
            if (!existingProto) {
              // New file
              return {
                ...fv,
                fileStatus: 'new' as const,
                currentVersion: undefined,
                proposedVersion: 'v1.0.0',
                contentHash: undefined,
                existingProtoId: undefined,
                compatibilityIssues: undefined
              };
            }

            // File exists in registry - mark as updating
            const versionParts = existingProto.version.split('.');
            const major = parseInt(versionParts[0]?.replace('v', '') || '1');
            const minor = parseInt(versionParts[1] || '0');
            const patch = parseInt(versionParts[2] || '0');
            const newPatch = patch + 1;
            const proposedVersion = `v${major}.${minor}.${newPatch}`;
            
            return {
              ...fv,
              fileStatus: 'updating' as const,
              currentVersion: existingProto.version,
              proposedVersion,
              contentHash: undefined,
              existingProtoId: existingProto.id,
              compatibilityIssues: undefined
            };
          });

          return {
            ...prev,
            fileValidations: updatedValidations
          };
        });
    } catch (error) {
      console.error('Failed to check file status:', error);
    }
  };

  // Remove a specific file
  const removeFile = (fileToRemove: File) => {
    const isExisting = (fileToRemove as any)._isExisting;
    
    if (isExisting) {
      // Show confirmation for existing files
      if (window.confirm(`Are you sure you want to remove "${fileToRemove.name}"? This will delete it from the registry.`)) {
        // TODO: In a real implementation, you would call an API to delete the proto
        console.log(`Would delete existing proto: ${fileToRemove.name} (ID: ${(fileToRemove as any)._existingProtoId})`);
      } else {
        // User cancelled deletion
        return;
      }
    }
    
    setSelectedFiles(prev => {
      const next = prev.filter(f => f !== fileToRemove);
      validateProtoFiles(next);
      return next;
    });
  };

  // Clear all files
  const clearAllFiles = () => {
    const existingFiles = selectedFiles.filter(f => (f as any)._isExisting);
    
    if (existingFiles.length > 0) {
      const message = `This will remove ${existingFiles.length} existing file${existingFiles.length !== 1 ? 's' : ''} from the registry. Are you sure?`;
      if (!window.confirm(message)) {
        return;
      }
    }
    
    setSelectedFiles([]);
    setIsDirectory(false);
    setProtocError(null);
    setValidationResults({
      isValid: false,
      fileValidations: []
    });
  };

  // Modern file picker (Chrome) with fallback
  const openFilePicker = async () => {
    console.log('openFilePicker called');
    // Try modern File System Access API first (Chrome)
    if ('showOpenFilePicker' in window) {
      console.log('Using modern File System Access API');
      try {
        const fileHandles = await (window as any).showOpenFilePicker({
          multiple: true,
          types: [{
            description: 'Protobuf files',
            accept: { 'text/plain': ['.proto'] }
          }]
        });
        
        const files: File[] = [];
        for (const handle of fileHandles) {
          const file = await handle.getFile();
          files.push(file);
          console.log(`Selected file: ${file.name}`);
        }
        
        console.log('Modern file picker selected:', files);
        console.log('File details:', files.map(f => ({ name: f.name, type: f.type, size: f.size })));
        addFiles(files);
        return;
      } catch (error) {
        console.log('Modern file picker cancelled or failed:', error);
        return;
      }
    } else {
      console.log('showOpenFilePicker not available, using traditional file input');
    }
    
    // Fallback to traditional input (Safari)
    if (fileInputRef.current) {
      console.log('Clicking traditional file input');
      fileInputRef.current.click();
    }
  };

  // Modern directory picker (Chrome) with fallback
  const openDirectoryPicker = async () => {
    // Try modern File System Access API first (Chrome)
    if ('showDirectoryPicker' in window) {
      try {
        const dirHandle = await (window as any).showDirectoryPicker();
        const files: File[] = [];
        
        // Recursively collect .proto files
        async function collectFiles(dirHandle: any, relativePath = '') {
          for await (const [name, handle] of dirHandle.entries()) {
            const currentPath = relativePath ? `${relativePath}/${name}` : name;
            
            if (handle.kind === 'file' && name.endsWith('.proto')) {
              const file = await handle.getFile();
              // Attach a stable relative path so backend can resolve imports
              (file as any)._relativePath = currentPath;
              files.push(file);
              console.log(`Collected file: ${file.name}`);
            } else if (handle.kind === 'directory') {
              console.log(`Entering directory: ${name}`);
              await collectFiles(handle, currentPath);
            }
          }
        }
        
        await collectFiles(dirHandle);
        console.log(`📁 Collected ${files.length} proto files`);
        
        console.log('Modern directory picker selected:', files);
        console.log('Directory file details:', files.map(f => ({ 
          name: f.name, 
          relativePath: (f as any)._relativePath,
          type: f.type, 
          size: f.size 
        })));
        addFiles(files);
        setIsDirectory(true);
        return;
      } catch (error) {
        console.log('Modern directory picker cancelled or failed:', error);
        return;
      }
    }
    
    // Fallback to traditional input (Safari)
    if (directoryInputRef.current) {
      directoryInputRef.current.click();
    }
  };

  // Step navigation
  const canProceedToFiles = () => {
    if (scope === 'collection') {
      return selectedCollectionId.trim().length > 0;
    }
    return true; // Global scope is always valid
  };

  const canProceedToReview = () => {
    if (uploadMethod === 'upload') {
      return selectedFiles.length > 0;
    } else {
      return path.trim().length > 0;
    }
  };

  const nextStep = () => {
    if (currentStep === 'scope' && canProceedToFiles()) {
      setCurrentStep('files');
      // Load existing files and validate when moving to Step 2
      loadExistingFiles();
    } else if (currentStep === 'files' && canProceedToReview()) {
      setCurrentStep('review');
    }
  };

  const prevStep = () => {
    if (currentStep === 'files') {
      setCurrentStep('scope');
    } else if (currentStep === 'review') {
      setCurrentStep('files');
    }
  };

  // Reset collection selection when scope changes
  const handleScopeChange = (newScope: 'global' | 'collection') => {
    setScope(newScope);
    if (newScope === 'global') {
      setSelectedCollectionId('');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-[var(--modal-backdrop)] flex items-center justify-center z-50">
      <div className="bg-[var(--modal-bg)] border border-[var(--modal-border)] text-[var(--modal-text)] rounded-lg shadow-[var(--modal-shadow)] max-w-4xl w-full mx-4 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-modal-border flex-shrink-0">
          <h2 className="text-lg font-semibold text-modal-text">
            Register Protobuf Files
          </h2>
          <button
            onClick={handleClose}
            disabled={isLoading}
            className="text-modal-text-muted hover:text-modal-text transition-colors disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Progress Steps */}
        <div className="px-6 py-4 border-b border-[var(--modal-border)] flex-shrink-0">
          <div className="flex items-center justify-center space-x-8">
            <div className={`flex items-center space-x-2 ${currentStep === 'scope' ? 'text-[var(--modal-accent)]' : 'text-[var(--modal-text-muted)]'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                currentStep === 'scope' ? 'bg-[var(--modal-accent)] text-white' : 'bg-[var(--modal-card-bg)] text-[var(--modal-text-muted)]'
              }`}>
                1
              </div>
              <span className="text-sm font-medium">Scope</span>
            </div>
            <ChevronRight className="w-5 h-5 text-[var(--modal-text-muted)]" />
            <div className={`flex items-center space-x-2 ${currentStep === 'files' ? 'text-[var(--modal-accent)]' : 'text-[var(--modal-text-muted)]'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                currentStep === 'files' ? 'bg-[var(--modal-accent)] text-white' : 'bg-[var(--modal-card-bg)] text-[var(--modal-text-muted)]'
              }`}>
                2
              </div>
              <span className="text-sm font-medium">Files</span>
            </div>
            <ChevronRight className="w-5 h-5 text-[var(--modal-text-muted)]" />
            <div className={`flex items-center space-x-2 ${currentStep === 'review' ? 'text-[var(--modal-accent)]' : 'text-[var(--modal-text-muted)]'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                currentStep === 'review' ? 'bg-[var(--modal-accent)] text-white' : 'bg-[var(--modal-card-bg)] text-[var(--modal-text-muted)]'
              }`}>
                3
              </div>
              <span className="text-sm font-medium">Review</span>
            </div>
          </div>
        </div>

        {/* Step Content */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto flex-1 custom-scrollbar">
          {/* Step 1: Choose Scope */}
          {currentStep === 'scope' && (
            <div className="space-y-6">
              <div className="text-center">
                <h3 className="text-lg font-medium text-modal-text mb-2">
                  Choose Where to Register Your Protobuf Files
                </h3>
                <p className="text-modal-text-muted">
                  Select whether these protobuf definitions should be available globally or just for a specific collection.
                </p>
              </div>

              <div className="space-y-4">
                <label className={`flex items-center p-4 border-2 rounded-lg cursor-pointer transition-colors ${
                  scope === 'global' 
                    ? 'bg-modal-card-selected border-[var(--modal-accent)] shadow-[0_0_0_3px_var(--modal-ring)]' 
                    : 'bg-[var(--modal-card-bg)] border-[var(--modal-card-border)] hover:border-[color-mix(in_oklab,var(--modal-accent)_20%,transparent)]'
                }`}>
                  <input
                    type="radio"
                    checked={scope === 'global'}
                    onChange={() => handleScopeChange('global')}
                    className={`mr-3 ${
                      scope === 'global' 
                        ? 'text-[var(--modal-accent)] focus:ring-[var(--modal-ring)]' 
                        : 'text-[color-mix(in_oklab,var(--modal-accent)_20%,transparent)] focus:ring-[var(--modal-ring)]'
                    }`}
                  />
                  <div className="flex items-center space-x-3">
                    <Globe className="h-6 w-6 text-[var(--modal-accent)]" />
                    <div>
                      <div className="font-medium text-[var(--modal-text)]">Global (All Collections)</div>
                      <div className="text-sm text-[var(--modal-text-muted)]">Available across all collections and requests</div>
                    </div>
                  </div>
                </label>

                <label className={`flex items-center p-4 border-2 rounded-lg cursor-pointer transition-colors ${
                  scope === 'collection' 
                    ? 'bg-modal-card-selected border-[var(--modal-accent)] shadow-[0_0_0_3px_var(--modal-ring)]' 
                    : 'bg-[var(--modal-card-bg)] border-[var(--modal-card-border)] hover:border-[color-mix(in_oklab,var(--modal-accent)_20%,transparent)]'
                }`}>
                  <input
                    type="radio"
                    checked={scope === 'collection'}
                    onChange={() => handleScopeChange('collection')}
                    className={`mr-3 ${
                      scope === 'collection' 
                        ? 'text-[var(--modal-accent)] focus:ring-[var(--modal-ring)]' 
                        : 'text-[color-mix(in_oklab,var(--modal-accent)_20%,transparent)] focus:ring-[var(--modal-ring)]'
                    }`}
                  />
                  <div className="flex items-center space-x-3">
                    <CollectionIcon className="h-6 w-6 text-[var(--modal-success)]" />
                    <div>
                      <div className="font-medium text-[var(--modal-text)]">Collection Only</div>
                      <div className="text-sm text-[var(--modal-text-muted)]">Only available within a specific collection</div>
                    </div>
                  </div>
                </label>

                {/* Collection Selection Dropdown - Only show when Collection Only is selected */}
                {scope === 'collection' && (
                  <div ref={collectionDropdownRef} className="ml-8 p-3 bg-[var(--modal-card-bg)] border-l-2 border-[var(--modal-accent)] rounded-r-lg">
                    <label className="block text-sm font-medium text-[var(--modal-text)] mb-2">
                      Select Collection
                    </label>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowCollectionDropdown(!showCollectionDropdown)}
                        className="w-full border border-[var(--modal-card-border)] rounded-md px-3 py-2 text-left text-sm bg-[var(--modal-card-bg)] text-[var(--modal-text)] focus:outline-none focus:ring-1 focus:ring-[var(--modal-accent)] focus:border-[var(--modal-accent)]"
                      >
                        <span className={!selectedCollectionId ? 'text-[var(--modal-text-muted)]' : 'text-[var(--modal-text)]'}>
                          {selectedCollectionId ? collections.find(c => c.id === selectedCollectionId)?.name : 'Choose a collection...'}
                        </span>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
                          <svg className="h-4 w-4 text-[var(--modal-text-muted)]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                            <path
                              fillRule="evenodd"
                              d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.25 8.29a.75.75 0 01-.02-1.08z"
                              clipRule="evenodd"
                            />
                          </svg>
                        </span>
                      </button>
                      
                      {/* Collection Dropdown Menu */}
                      {showCollectionDropdown && (
                        <div className="absolute top-full left-0 right-0 mt-1 bg-modal-bg border border-modal-card-border rounded-md shadow-lg z-50">
                          <div className="max-h-48 overflow-y-auto custom-scrollbar">
                            {collections.map((collection) => (
                              <div key={collection.id} className="flex items-center justify-between px-3 py-2 hover:bg-modal-card-bg">
                                <button
                                  type="button"
                                  className="text-left flex-1 text-sm text-modal-text"
                                  onClick={() => {
                                    setSelectedCollectionId(collection.id);
                                    setShowCollectionDropdown(false);
                                  }}
                                >
                                  {collection.name}
                                </button>
                              </div>
                            ))}
                          </div>
                          {collections.length === 0 && (
                            <div className="px-3 py-2 text-sm text-modal-text-muted">
                              No collections available. Create a collection first.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Registered Protos Panel */}
              <div className="mt-4">
                <div className="bg-[var(--modal-card-bg)] border border-[var(--modal-card-border)] rounded-lg">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--modal-border)]">
                    <div>
                      <h4 className="text-sm font-medium text-[var(--modal-text)]">Currently Registered in this Scope</h4>
                      <p className="text-xs text-[var(--modal-text-muted)]">See what's already available before adding new files.</p>
                    </div>
                    <div className="ml-4">
                      <input
                        type="text"
                        placeholder="Filter by filename…"
                        value={searchTerm}
                        onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                        className="px-2 py-1 text-sm border border-[var(--modal-card-border)] rounded bg-[var(--modal-card-bg)] text-[var(--modal-text)] placeholder-[var(--modal-text-muted)] focus:ring-1 focus:ring-[var(--modal-accent)] focus:border-[var(--modal-accent)]"
                      />
                    </div>
                  </div>
                  <div className="p-3">
                    {scope === 'collection' && !selectedCollectionId ? (
                      <div className="text-sm text-modal-text-muted">Select a collection to view its protos.</div>
                    ) : registeredLoading ? (
                      <div className="text-sm text-modal-text-muted">Loading…</div>
                    ) : registeredProtos.length === 0 ? (
                      <div className="text-sm text-modal-text-muted">No protos registered in this scope yet.</div>
                    ) : (
                      <div className="overflow-auto">
                        <table className="min-w-full text-sm">
                          <thead>
                            <tr className="text-left">
                              <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-[var(--modal-text-muted)]">Filename</th>
                              <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-[var(--modal-text-muted)]">Version</th>
                              <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-[var(--modal-text-muted)]">Status</th>
                              <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-[var(--modal-text-muted)]">Updated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {registeredProtos
                              .filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase()))
                              .slice((page-1)*pageSize, (page-1)*pageSize + pageSize)
                              .map((p) => (
                                <tr key={p.id} className="border-t border-[var(--modal-card-border)] hover:bg-[color-mix(in_oklab,var(--modal-card-bg)_60%,transparent)]">
                                  <td className="py-2 pr-4 max-w-[260px] truncate text-[var(--modal-text)]" title={p.name}>{p.name}</td>
                                  <td className="py-2 pr-4"><span className="px-2 py-0.5 rounded bg-[var(--modal-card-bg)] text-[var(--modal-text)] text-xs">v1.0.0</span></td>
                                  <td className="py-2 pr-4"><span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--modal-success-bg)] text-[var(--modal-success-text)] text-xs">Active</span></td>
                                  <td className="py-2 pr-4 text-[var(--modal-text)]">{fromNow(p.updatedAt || p.updated_at)}</td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                        {/* Pagination */}
                        <div className="flex items-center justify-end mt-2 space-x-2">
                          <button type="button" disabled={page === 1} onClick={() => setPage(p => Math.max(1, p-1))} className="px-2 py-1 text-xs border border-[var(--modal-card-border)] rounded disabled:opacity-50 text-[var(--modal-text-muted)] disabled:text-[var(--modal-text-muted)]/50">Prev</button>
                          <span className="text-xs text-[var(--modal-text-muted)]">Page {page}</span>
                          <button type="button" disabled={page*pageSize >= registeredProtos.filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase())).length} onClick={() => setPage(p => p+1)} className="px-2 py-1 text-xs border border-[var(--modal-card-border)] rounded disabled:opacity-50 text-[var(--modal-text-muted)] disabled:text-[var(--modal-text-muted)]/50">Next</button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={nextStep}
                  disabled={!canProceedToFiles()}
                  className="px-6 py-2 bg-[var(--modal-accent)] hover:bg-[var(--modal-accent-hover)] text-white rounded-lg h-10 focus:outline-none focus:ring-1 focus:ring-[var(--modal-ring)] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Continue to Files
                  <ChevronRight className="w-4 h-4 ml-2 inline" />
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Add Proto Files */}
          {currentStep === 'files' && (
            <div className="space-y-6">
              <div className="text-center">
                <h3 className="text-lg font-medium text-modal-text mb-2">
                  Add Your Protobuf Files
                </h3>
                <p className="text-modal-text-muted">
                  Upload your .proto files or specify a file path. We'll automatically resolve imports.
                </p>
              </div>

              {/* Upload Method Toggle */}
              <div className="bg-modal-card-bg border border-modal-card-border rounded-lg p-4">
                <div className="flex space-x-4 mb-4">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      checked={uploadMethod === 'upload'}
                      onChange={() => setUploadMethod('upload')}
                      className="text-modal-accent focus:ring-modal-accent"
                    />
                    <Upload className="h-4 w-4 text-modal-text-muted" />
                    <span className="text-sm font-medium text-modal-text">File Upload (Recommended)</span>
                  </label>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      checked={uploadMethod === 'path'}
                      onChange={() => setUploadMethod('path')}
                      className="text-modal-accent focus:ring-modal-accent"
                    />
                    <FileText className="h-4 w-4 text-modal-text-muted" />
                    <span className="text-sm font-medium text-modal-text">File Path (Advanced)</span>
                  </label>
                </div>

                {uploadMethod === 'upload' ? (
                  <div className="space-y-4">
                    {/* Drag & Drop Zone */}
                    <div className="border-2 border-dashed border-modal-card-border rounded-lg p-8 text-center hover:border-modal-accent transition-colors">
                      <Upload className="w-12 h-12 text-modal-text-muted mx-auto mb-4" />
                      <p className="text-lg font-medium text-modal-text mb-2">
                        Drag & drop your .proto files here
                      </p>
                      <p className="text-modal-text-muted mb-4">
                        Or use the buttons below to select files or directories
                      </p>
                      <div className="flex gap-3 justify-center">
                        <button
                          type="button"
                          onClick={openFilePicker}
                          className="flex items-center space-x-2 px-4 py-2 bg-[var(--modal-accent)] hover:bg-[var(--modal-accent-hover)] text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--modal-ring)]"
                        >
                          <FileText className="h-4 w-4" />
                          Select Files
                        </button>
                        <button
                          type="button"
                          onClick={openDirectoryPicker}
                          className="flex items-center space-x-2 px-4 py-2 border border-modal-card-border text-modal-text rounded-lg hover:bg-modal-card-bg focus:outline-none focus:ring-1 focus:ring-modal-accent/50"
                        >
                          <FolderOpen className="h-4 w-4" />
                          Select Directory
                        </button>
                      </div>
                    </div>

                    {/* Hidden inputs for fallback */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".proto"
                      onChange={handleFileSelect}
                      style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                    />
                    <input
                      ref={directoryInputRef}
                      type="file"
                      multiple
                      onChange={handleDirectorySelect}
                      style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                      {...({ webkitdirectory: '', directory: '' } as any)}
                    />


                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Path Type Selection */}
                    <div className="flex space-x-4">
                      <label className="flex items-center space-x-2 cursor-pointer">
                        <input
                          type="radio"
                          checked={!isDirectory}
                          onChange={() => setIsDirectory(false)}
                          className="text-modal-accent focus:ring-modal-accent"
                        />
                        <FileText className="h-4 w-4 text-modal-text-muted" />
                        <span className="text-sm text-modal-text">Single File</span>
                      </label>
                      <label className="flex items-center space-x-2 cursor-pointer">
                        <input
                          type="radio"
                          checked={isDirectory}
                          onChange={() => setIsDirectory(true)}
                          className="text-modal-accent focus:ring-modal-accent"
                        />
                        <Folder className="h-4 w-4 text-modal-text-muted" />
                        <span className="text-sm text-modal-text">Directory</span>
                      </label>
                    </div>

                    {/* Path Input */}
                    <div>
                      <label htmlFor="path" className="block text-sm font-medium text-modal-text mb-2">
                        {isDirectory ? 'Directory Path' : 'File Path'}
                      </label>
                      <input
                        type="text"
                        id="path"
                        value={path}
                        onChange={(e) => setPath(e.target.value)}
                        placeholder={isDirectory ? "/path/to/proto/directory" : "/path/to/file.proto"}
                        className="w-full border border-[var(--modal-card-border)] rounded-lg px-3 py-2 text-sm bg-[var(--modal-card-bg)] text-[var(--modal-text)] placeholder-[var(--modal-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--modal-accent)] focus:border-[var(--modal-accent)]"
                        required
                      />
                    </div>

                    {/* Include Paths */}
                    <div>
                      <label htmlFor="includePaths" className="block text-sm font-medium text-modal-text mb-2">
                        Include Paths (optional)
                      </label>
                      <input
                        type="text"
                        id="includePaths"
                        value={includePaths}
                        onChange={(e) => setIncludePaths(e.target.value)}
                        placeholder="path1,path2,path3"
                        className="w-full border border-[var(--modal-card-border)] rounded-lg px-3 py-2 text-sm bg-[var(--modal-card-bg)] text-[var(--modal-text)] placeholder-[var(--modal-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--modal-accent)] focus:border-[var(--modal-accent)]"
                      />
                      <p className="text-xs text-modal-text-muted mt-1">
                        Comma-separated list of additional include paths for protoc
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Files Ready for Registration - Combined with file management */}
              {uploadMethod === 'upload' && selectedFiles.length > 0 && (
                <div className="bg-modal-card-bg border border-modal-card-border rounded-lg p-4">
                  <div className="mb-3">
                    <h4 className="font-medium text-modal-text">
                      📋 Files Ready for Registration
                    </h4>
                  </div>
                  <p className="text-sm text-modal-text-muted mb-3">
                    {selectedFiles.length} .proto file{selectedFiles.length !== 1 ? 's' : ''} selected. 
                    Message types will be compiled and displayed after registration.
                  </p>
                  
                  {/* Bulk Controls */}
                  <div className="flex items-center justify-between mb-4 p-3 bg-modal-card-bg border border-modal-card-border rounded-lg">
                    <div className="flex items-center space-x-4">
                      <button
                        type="button"
                        onClick={clearAllFiles}
                        className="text-sm text-[var(--modal-danger)] hover:text-[var(--modal-danger-text)] underline"
                      >
                        Clear All
                      </button>
                      <button
                        type="button"
                        onClick={() => validateProtoFiles(selectedFiles)}
                        disabled={isValidating}
                        className="text-sm text-modal-accent hover:text-modal-accent-hover underline disabled:opacity-50"
                      >
                        Re-Validate All
                      </button>
                    </div>
                    <div className="flex items-center space-x-2">
                      <input
                        type="text"
                        placeholder="Filter files..."
                        value={fileFilter}
                        onChange={(e) => setFileFilter(e.target.value)}
                        className="px-2 py-1 text-sm border border-[var(--modal-card-border)] rounded bg-[var(--modal-card-bg)] text-[var(--modal-text)] placeholder-[var(--modal-text-muted)] focus:ring-1 focus:ring-[var(--modal-accent)] focus:border-[var(--modal-accent)]"
                      />
                    </div>
                  </div>

                  {/* Inline File Validation */}
                  {validationResults.fileValidations.length > 0 && (
                    <div className="bg-modal-bg border border-modal-card-border rounded-lg overflow-hidden">
                      <div className="px-4 py-3 bg-modal-card-bg border-b border-modal-card-border">
                        <div className="flex items-center justify-between">
                          <h5 className="text-sm font-medium text-modal-text">
                            File Validation Status {isValidating ? '(validating...)' : ''}
                          </h5>
                        </div>
                      </div>
                      
                      <div className="divide-y divide-gray-200 dark:divide-gray-600">
                        {(() => {
                          const filteredFiles = validationResults.fileValidations
                            .filter(fv => !fileFilter || fv.fileName.toLowerCase().includes(fileFilter.toLowerCase()));
                          
                          const displayFiles = showAllFiles ? filteredFiles : filteredFiles.slice(0, 5);
                          const hasMoreFiles = filteredFiles.length > 5;
                          
                          return (
                            <>
                              {displayFiles.map((fileValidation, index) => {
                                const isExpanded = expandedRows.has(fileValidation.fileName);
                                const hasIssues = fileValidation.issues.length > 0;
                                const errorCount = fileValidation.issues.filter(i => i.type === 'error').length;
                                const warningCount = fileValidation.issues.filter(i => i.type === 'warning').length;
                                
                                return (
                                  <div key={index} className="bg-[var(--modal-bg)]">
                                    {/* File Row - Clickable */}
                                    <div
                                      role="button"
                                      tabIndex={0}
                                      aria-expanded={isExpanded}
                                      aria-controls={`validation-details-${index}`}
                                      onClick={() => {
                                        if (hasIssues) {
                                          setExpandedRows(prev => {
                                            const newSet = new Set(prev);
                                            if (newSet.has(fileValidation.fileName)) {
                                              newSet.delete(fileValidation.fileName);
                                            } else {
                                              newSet.add(fileValidation.fileName);
                                            }
                                            return newSet;
                                          });
                                        }
                                      }}
                                      className={`px-4 py-3 cursor-pointer transition-colors ${
                                        hasIssues ? 'hover:bg-modal-card-bg' : ''
                                      } ${isExpanded ? 'bg-modal-card-bg' : ''}`}
                                    >
                                      <div className="flex items-center justify-between">
                                        <div className="flex items-center space-x-3 flex-1">
                                          {/* Status Icon */}
                                          <div className="flex-shrink-0">
                                            {fileValidation.status === 'success' && (
                                              <span className="text-modal-success text-lg">✅</span>
                                            )}
                                            {fileValidation.status === 'warning' && (
                                              <span className="text-[var(--modal-warning)] text-lg">⚠️</span>
                                            )}
                                            {fileValidation.status === 'error' && (
                                              <span className="text-[var(--modal-danger)] text-lg">❌</span>
                                            )}
                                          </div>
                                          
                                                                              {/* File Info */}
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center space-x-2">
                                        <div className="text-sm font-medium text-modal-text truncate">
                                          {fileValidation.fileName}
                                        </div>
                                        {/* Existing file indicator */}
                                        {(() => {
                                          const file = selectedFiles.find(f => f.name === fileValidation.fileName);
                                          const isExisting = file && (file as any)._isExisting;
                                          return isExisting ? (
                                            <span className="text-xs text-modal-text-muted bg-modal-card-bg px-2 py-0.5 rounded">
                                              Existing
                                            </span>
                                          ) : null;
                                        })()}
                                      </div>
                                            <div className="flex items-center space-x-2 mt-1">
                                              <div className="text-xs text-modal-text-muted">
                                                {(fileValidation.fileSize / 1024).toFixed(1)} KB
                                              </div>
                                              {/* File Status Badge */}
                                              {fileValidation.fileStatus && (
                                                <div className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                                                  fileValidation.fileStatus === 'new' 
                                                    ? 'bg-modal-success-bg text-modal-success-text'
                                                    : fileValidation.fileStatus === 'up-to-date'
                                                    ? 'bg-modal-success-bg text-modal-success-text'
                                                    : fileValidation.fileStatus === 'updating'
                                                    ? 'bg-[var(--modal-accent)] text-white'
                                                    : 'bg-[var(--modal-warning-bg)] text-[var(--modal-warning-text)]'
                                                }`}>
                                                  {fileValidation.fileStatus === 'new' && 'New'}
                                                  {fileValidation.fileStatus === 'up-to-date' && 'Up-to-date'}
                                                  {fileValidation.fileStatus === 'updating' && 'Updating'}
                                                  {fileValidation.fileStatus === 'conflict' && 'Conflict'}
                                                </div>
                                              )}
                                            </div>
                                            
                                            {/* Status Subtext - Explains what will happen */}
                                            {fileValidation.fileStatus && (
                                              <div className="mt-1 text-xs text-modal-text-muted">
                                                {fileValidation.fileStatus === 'new' && (
                                                  <span>Will create new proto with version v1.0.0</span>
                                                )}
                                                {fileValidation.fileStatus === 'up-to-date' && fileValidation.currentVersion && (
                                                  <span>No changes vs {fileValidation.currentVersion}</span>
                                                )}
                                                {fileValidation.fileStatus === 'updating' && fileValidation.currentVersion && fileValidation.proposedVersion && (
                                                  <span>{fileValidation.currentVersion} → {fileValidation.proposedVersion}</span>
                                                )}
                                                {fileValidation.fileStatus === 'conflict' && (
                                                  <span>Compatibility issues detected - review required</span>
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                        
                                        {/* Right Side - Status & Expand */}
                                        <div className="flex items-center space-x-3">
                                          {/* Issue Count Pill */}
                                          {hasIssues && (
                                            <div className={`px-2 py-1 rounded-full text-xs font-medium ${
                                              errorCount > 0 
                                                ? 'bg-[var(--modal-danger-bg)] text-[var(--modal-danger-text)]'
                                                : 'bg-[var(--modal-warning-bg)] text-[var(--modal-warning-text)]'
                                            }`}>
                                              {errorCount > 0 && warningCount > 0 
                                                ? `${errorCount} errors · ${warningCount} warnings`
                                                : errorCount > 0 
                                                  ? `${errorCount} error${errorCount !== 1 ? 's' : ''}`
                                                  : `${warningCount} warning${warningCount !== 1 ? 's' : ''}`
                                              }
                                            </div>
                                          )}
                                          
                                          {/* Spacer for consistent alignment when no issues */}
                                          {!hasIssues && (
                                            <div className="w-20"></div>
                                          )}
                                          
                                          {/* Delete Button - Always in same position */}
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              const fileToRemove = selectedFiles.find(f => f.name === fileValidation.fileName);
                                              if (fileToRemove) {
                                                removeFile(fileToRemove);
                                              }
                                            }}
                                            className="text-[var(--modal-danger)] hover:text-[var(--modal-danger-text)] p-1 hover:bg-[var(--modal-danger-bg)] rounded flex-shrink-0"
                                            title="Remove file"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                          
                                          {/* Expand/Collapse Chevron - Always present for consistent spacing */}
                                          <div className="w-4 h-4 flex-shrink-0">
                                            {hasIssues && (
                                              <ChevronDown 
                                                className={`w-4 h-4 text-[var(--modal-text-muted)] transition-transform ${
                                                  isExpanded ? 'rotate-180' : ''
                                                }`}
                                              />
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                    
                                    {/* Expanded Details */}
                                    {isExpanded && hasIssues && (
                                      <div 
                                        id={`validation-details-${index}`}
                                        className="px-4 pb-3 bg-[var(--modal-card-bg)] border-t border-[var(--modal-card-border)]"
                                      >
                                        <div className="pt-3 space-y-3">
                                          {/* Errors First */}
                                          {(showAllIssueRows.has(fileValidation.fileName)
                                            ? fileValidation.issues.filter(i => i.type === 'error')
                                            : fileValidation.issues.filter(i => i.type === 'error').slice(0, 2)
                                          ).map((issue, issueIndex) => (
                                            <div key={issueIndex} className="flex items-start space-x-3">
                                              <span className="text-[var(--modal-danger)] text-sm mt-0.5">❌</span>
                                              <div className="flex-1 min-w-0">
                                                <div className="text-sm text-[var(--modal-danger-text)] font-medium">
                                                  {issue.message}
                                                </div>
                                                {issue.location && (
                                                  <div className="text-xs text-[var(--modal-danger-text)] font-mono mt-1">
                                                    {issue.location}
                                                  </div>
                                                )}
                                                {issue.action && (
                                                  <div className="mt-2">
                                                    <button className="inline-flex items-center px-2 py-1 text-xs font-medium bg-[var(--modal-danger-bg)] text-[var(--modal-danger-text)] rounded hover:bg-[var(--modal-danger)]">
                                                      {issue.action}
                                                    </button>
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          ))}
                                          
                                          {/* Warnings */}
                                          {(showAllIssueRows.has(fileValidation.fileName)
                                            ? fileValidation.issues.filter(i => i.type === 'warning')
                                            : fileValidation.issues.filter(i => i.type === 'warning').slice(0, 2)
                                          ).map((issue, issueIndex) => (
                                            <div key={issueIndex} className="flex items-start space-x-3">
                                              <span className="text-[var(--modal-warning)] text-sm mt-0.5">⚠️</span>
                                              <div className="flex-1 min-w-0">
                                                <div className="text-sm text-[var(--modal-warning-text)] font-medium">
                                                  {issue.message}
                                                </div>
                                                {issue.location && (
                                                  <div className="text-xs text-[var(--modal-warning-text)] font-mono mt-1">
                                                    {issue.location}
                                                  </div>
                                                )}
                                                {issue.action && (
                                                  <div className="mt-2">
                                                    <button className="inline-flex items-center px-2 py-1 text-xs font-medium bg-[var(--modal-warning-bg)] text-[var(--modal-warning-text)] rounded hover:bg-[var(--modal-warning)]">
                                                      {issue.action}
                                                    </button>
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          ))}
                                          
                                          {/* Show All Link if more than 4 total issues */}
                                          {fileValidation.issues.length > 4 && (
                                            <div className="pt-2 border-t border-[var(--modal-card-border)]">
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setShowAllIssueRows(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(fileValidation.fileName)) next.delete(fileValidation.fileName);
                                                    else next.add(fileValidation.fileName);
                                                    return next;
                                                  });
                                                }}
                                                className="text-xs text-[var(--modal-accent)] hover:text-[var(--modal-accent-hover)]"
                                              >
                                                {showAllIssueRows.has(fileValidation.fileName)
                                                  ? 'Show fewer issues'
                                                  : `Show all ${fileValidation.issues.length} issues`}
                                              </button>
                                            </div>
                                          )}
                                          
                                          {/* Copy Log Button */}
                                          <div className="pt-2 border-t border-[var(--modal-card-border)]">
                                            <button type="button" className="inline-flex items-center px-3 py-1 text-xs font-medium bg-[var(--modal-card-bg)] text-[var(--modal-text)] rounded hover:bg-[var(--modal-card-border)]">
                                              <Copy className="w-3 h-3 mr-1" />
                                              Copy validation log
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                              
                              {/* Show All Files Toggle */}
                              {hasMoreFiles && (
                                <div className="px-4 py-3 border-t border-[var(--modal-card-border)] bg-[var(--modal-card-bg)]">
                                  <button
                                    type="button"
                                    onClick={() => setShowAllFiles(!showAllFiles)}
                                    className="text-sm text-[var(--modal-accent)] hover:text-[var(--modal-accent-hover)] underline"
                                  >
                                    {showAllFiles ? 'Show fewer files' : `Show all ${filteredFiles.length} files`}
                                  </button>
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Validation Summary */}
              {validationResults.fileValidations.length > 0 && (
                <div className="sticky bottom-0 bg-modal-bg border border-modal-card-border rounded-lg p-4 shadow-lg">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-3">
                      {validationResults.isValid ? (
                        <span className="text-modal-success text-lg">✅</span>
                      ) : (
                        <span className="text-[var(--modal-warning)] text-lg">⚠️</span>
                      )}
                      <div>
                        {validationResults.isValid ? (
                          <div className="text-sm font-medium text-modal-success-text">
                            All files parsed successfully. Ready to review.
                          </div>
                        ) : (
                          <div className="text-sm font-medium text-[var(--modal-warning-text)]">
                            {(() => {
                              const errorCount = validationResults.fileValidations.filter(fv => 
                                fv.issues.some(i => i.type === 'error')
                              ).length;
                              const warningCount = validationResults.fileValidations.filter(fv => 
                                fv.issues.some(i => i.type === 'warning')
                              ).length;
                              
                              if (errorCount > 0) {
                                return `Blocking errors present. Fix before continuing.`;
                              } else if (warningCount > 0) {
                                return `${warningCount} file${warningCount !== 1 ? 's' : ''} with warnings.`;
                              }
                              return 'Some issues detected.';
                            })()}
                          </div>
                        )}
                      </div>
                    </div>
                    {!validationResults.isValid && (
                      <button
                        type="button"
                        onClick={() => {
                          // Scroll to first file with issues
                          const firstFileWithIssues = validationResults.fileValidations.find(fv => fv.issues.length > 0);
                          if (firstFileWithIssues) {
                            // TODO: Implement scroll to element
                          }
                        }}
                        className="text-sm text-modal-accent hover:text-modal-accent-hover underline"
                      >
                        View Issues
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Navigation */}
              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={prevStep}
                  className="px-4 py-2 border border-[var(--modal-card-border)] text-[var(--modal-text-muted)] rounded-lg hover:text-[var(--modal-text)] focus:outline-none focus:ring-1 focus:ring-[var(--modal-ring)]"
                >
                  ← Back to Scope
                </button>
                <button
                  type="button"
                  onClick={nextStep}
                  disabled={!canProceedToReview()}
                  className="px-6 py-2 bg-[var(--modal-accent)] hover:bg-[var(--modal-accent-hover)] text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--modal-ring)] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Review & Register
                  <ChevronRight className="w-4 h-4 ml-2 inline" />
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Review & Confirm */}
          {currentStep === 'review' && (
            <div className="space-y-6">
              {/* Dynamic Header with Counts */}
              {(() => {
                const newCount = validationResults.fileValidations.filter(fv => fv.fileStatus === 'new').length;
                const updatingCount = validationResults.fileValidations.filter(fv => fv.fileStatus === 'updating').length;
                const upToDateCount = validationResults.fileValidations.filter(fv => fv.fileStatus === 'up-to-date').length;
                
                return (
                  <div className="text-center">
                    <h3 className="text-lg font-medium text-modal-text mb-2">
                      Review Changes — {newCount} New, {updatingCount} Updating, {upToDateCount} Up-to-date
                    </h3>
                    <p className="text-modal-text-muted">
                      Confirm the details before registering your protobuf files.
                    </p>
                  </div>
                );
              })()}

              {/* Blocking Errors Banner */}
              {!validationResults.isValid && (
                <div className="bg-[var(--modal-danger-bg)] border border-[var(--modal-danger)] rounded-lg p-4">
                  <div className="flex items-center">
                    <AlertCircle className="h-5 w-5 text-[var(--modal-danger)] mr-2" />
                    <span className="font-medium text-[var(--modal-danger-text)]">
                      Blocking errors detected. Fix in Step 2.
                    </span>
                  </div>
                </div>
              )}

              {/* Scope Summary */}
              <div className="bg-modal-card-bg border border-modal-card-border rounded-lg p-4 space-y-4">
                <div className="flex items-center space-x-2">
                  <Globe className="h-5 w-5 text-modal-accent" />
                  <span className="font-medium text-modal-text">
                    Scope: {scope === 'global' ? 'Global (All Collections)' : `Collection Only (${collections.find(c => c.id === selectedCollectionId)?.name || 'Unknown'})`}
                  </span>
                </div>


              </div>

              {/* Grouped File Review */}
              {uploadMethod === 'upload' && validationResults.fileValidations.length > 0 && (
                <div className="space-y-4">
                  {/* New Files */}
                  {(() => {
                    const newFiles = validationResults.fileValidations.filter(fv => fv.fileStatus === 'new');
                    if (newFiles.length === 0) return null;
                    
                    return (
                      <div className="bg-modal-bg border border-modal-card-border rounded-lg overflow-hidden">
                        <div className="px-4 py-3 bg-modal-success-bg border-b border-modal-success rounded-lg">
                          <h4 className="font-medium text-modal-success-text">
                            New Files ({newFiles.length})
                          </h4>
                        </div>
                        <div className="divide-y divide-modal-card-border">
                          {newFiles.map((fv, index) => (
                            <div key={index} className="px-4 py-3">
                              <div className="flex items-center justify-between">
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-medium text-modal-text truncate" title={fv.fileName}>
                                    {fv.fileName}
                                  </div>
                                  <div className="text-xs text-modal-success-text">
                                    v1.0.0
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Updating Files */}
                  {(() => {
                    const updatingFiles = validationResults.fileValidations.filter(fv => fv.fileStatus === 'updating');
                    if (updatingFiles.length === 0) return null;
                    
                    return (
                      <div className="bg-modal-bg border border-modal-card-border rounded-lg overflow-hidden">
                        <div className="px-4 py-3 bg-modal-accent/10 border-b border-modal-accent rounded-lg">
                          <h4 className="font-medium text-modal-accent">
                            Updating Files ({updatingFiles.length})
                          </h4>
                        </div>
                        <div className="divide-y divide-modal-card-border">
                          {updatingFiles.map((fv, index) => (
                            <div key={index} className="px-4 py-3">
                              <div className="flex items-center justify-between">
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-medium text-modal-text truncate" title={fv.fileName}>
                                    {fv.fileName}
                                  </div>
                                  <div className="text-xs text-modal-accent">
                                    {fv.currentVersion} → {fv.proposedVersion}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    // TODO: Implement diff view
                                    console.log('View diff for:', fv.fileName);
                                  }}
                                  className="text-xs text-modal-accent hover:text-modal-accent-hover underline"
                                >
                                  View diff
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Up-to-date Files */}
                  {(() => {
                    const upToDateFiles = validationResults.fileValidations.filter(fv => fv.fileStatus === 'up-to-date');
                    if (upToDateFiles.length === 0) return null;
                    
                    return (
                      <div className="bg-modal-bg border border-modal-card-border rounded-lg overflow-hidden">
                        <div className="px-4 py-3 bg-modal-card-bg border-b border-modal-card-border">
                          <div className="flex items-center justify-between">
                            <h4 className="font-medium text-modal-text-muted">
                              Up-to-date Files ({upToDateFiles.length})
                            </h4>
                            <button
                              type="button"
                              onClick={() => setShowUpToDateFiles(!showUpToDateFiles)}
                              className="text-xs text-modal-text-muted hover:text-modal-text"
                            >
                              {showUpToDateFiles ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        </div>
                        {showUpToDateFiles && (
                          <div className="divide-y divide-modal-card-border">
                            {upToDateFiles.map((fv, index) => (
                              <div key={index} className="px-4 py-3">
                                <div className="flex items-center justify-between">
                                  <div className="flex-1 min-w-0">
                                    <div className="text-sm font-medium text-modal-text truncate" title={fv.fileName}>
                                      {fv.fileName}
                                    </div>
                                    <div className="text-xs text-modal-text-muted">
                                      No changes vs {fv.currentVersion}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Error Display */}
              {protocError && (
                <div className="bg-[var(--modal-danger-bg)] border border-[var(--modal-danger)] rounded-lg p-4">
                  <div className="flex items-center mb-2">
                    <AlertCircle className="h-5 w-5 text-[var(--modal-danger)] mr-2" />
                    <span className="font-medium text-[var(--modal-danger-text)]">
                      {protocError.type === 'missing_dependencies' ? 'Missing Dependencies' : 'Registration Error'}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--modal-danger-text)] mb-3">
                    {protocError.message}
                  </p>
                  {protocError.type === 'missing_dependencies' && protocError.missingFiles && (
                    <div className="space-y-2 mb-3">
                      {protocError.missingFiles.map((file, index) => (
                        <div key={index} className="text-xs text-[var(--modal-danger-text)] font-mono bg-[var(--modal-danger-bg)] px-2 py-1 rounded">
                          {file}
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setProtocError(null)}
                    className="text-xs text-[var(--modal-danger)] hover:text-[var(--modal-danger-text)] underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Navigation */}
              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={prevStep}
                  className="px-4 py-2 border border-[var(--modal-card-border)] text-[var(--modal-text-muted)] rounded-lg hover:text-[var(--modal-text)] focus:outline-none focus:ring-1 focus:ring-[var(--modal-ring)]"
                >
                  ← Back to Files
                </button>
                <button
                  type="submit"
                  disabled={isLoading || !validationResults.isValid}
                  className="px-6 py-2 bg-[var(--modal-accent)] hover:bg-[var(--modal-accent-hover)] text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--modal-ring)] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isLoading ? 'Registering...' : 'Confirm Registration'}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
