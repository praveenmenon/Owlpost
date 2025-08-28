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
        
        // Use the appropriate API based on scope
        if (scope === 'collection' && selectedCollectionId) {
          // For collection-scoped registration, we need to read file contents and register individually
          for (const file of selectedFiles) {
            const content = await file.text();
            await collectionProtobufApi.register({
              name: file.name,
              content,
              scope: 'collection',
              collectionId: selectedCollectionId
            });
          }
        } else {
          // Use the global file upload API
          await protoApi.registerFromFiles(selectedFiles);
        }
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
        };
      });

      const isValid = fileValidations.every(fv => fv.status === 'success');

      setValidationResults({ isValid, fileValidations });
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
          return { fileName: file.name, fileSize: file.size, status, issues };
        }));

        const isValid = fileValidations.every(fv => fv.status === 'success');
        setValidationResults({ isValid, fileValidations });
      } catch {
        setValidationResults({ isValid: false, fileValidations: [] });
      }
      setIsValidating(false);
    }
  };

  // Remove a specific file
  const removeFile = (fileToRemove: File) => {
    setSelectedFiles(prev => {
      const next = prev.filter(f => f !== fileToRemove);
      validateProtoFiles(next);
      return next;
    });
  };

  // Clear all files
  const clearAllFiles = () => {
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
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
              <div className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white rounded-lg shadow-xl max-w-4xl w-full mx-4 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200 flex-shrink-0">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
            Register Protobuf Files
          </h2>
          <button
            onClick={handleClose}
            disabled={isLoading}
            className="text-gray-400 hover:text-gray-600 transition-colors disabled:opacity-50">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Progress Steps */}
        <div className="px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center justify-center space-x-8">
            <div className={`flex items-center space-x-2 ${currentStep === 'scope' ? 'text-primary-600' : 'text-gray-400'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                currentStep === 'scope' ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-400'
              }`}>
                1
              </div>
              <span className="text-sm font-medium">Scope</span>
            </div>
            <ChevronRight className="w-5 h-5 text-gray-300" />
            <div className={`flex items-center space-x-2 ${currentStep === 'files' ? 'text-primary-600' : currentStep === 'review' ? 'text-green-600' : 'text-gray-400'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                currentStep === 'files' ? 'bg-primary-100 text-primary-600' : 
                currentStep === 'review' ? 'bg-green-100 text-green-600' : 'bg-gray-100 text-gray-400'
              }`}>
                2
              </div>
              <span className="text-sm font-medium">Files</span>
            </div>
            <ChevronRight className="w-5 h-5 text-gray-300" />
            <div className={`flex items-center space-x-2 ${currentStep === 'review' ? 'text-primary-600' : 'text-gray-400'}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                currentStep === 'review' ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-400'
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
                <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
                  Choose Where to Register Your Protobuf Files
                </h3>
                <p className="text-gray-600 dark:text-gray-300">
                  Select whether these protobuf definitions should be available globally or just for a specific collection.
                </p>
              </div>

              <div className="space-y-4">
                <label className="flex items-center p-4 border-2 border-gray-200 rounded-lg cursor-pointer hover:border-primary-300 transition-colors">
                  <input
                    type="radio"
                    checked={scope === 'global'}
                    onChange={() => handleScopeChange('global')}
                    className="text-primary-600 focus:ring-primary-500 mr-3"
                  />
                  <div className="flex items-center space-x-3">
                    <Globe className="h-6 w-6 text-blue-500" />
                    <div>
                      <div className="font-medium text-gray-900 dark:text-white">Global (All Collections)</div>
                      <div className="text-sm text-gray-500">Available across all collections and requests</div>
                    </div>
                  </div>
                </label>

                <label className="flex items-center p-4 border-2 border-gray-200 rounded-lg cursor-pointer hover:border-primary-300 transition-colors">
                  <input
                    type="radio"
                    checked={scope === 'collection'}
                    onChange={() => handleScopeChange('collection')}
                    className="text-primary-600 focus:ring-primary-500 mr-3"
                  />
                  <div className="flex items-center space-x-3">
                    <CollectionIcon className="h-6 w-6 text-green-500" />
                    <div>
                      <div className="font-medium text-gray-900 dark:text-white">Collection Only</div>
                      <div className="text-sm text-gray-500">Only available within a specific collection</div>
                    </div>
                  </div>
                </label>

                {/* Collection Selection Dropdown - Only show when Collection Only is selected */}
                {scope === 'collection' && (
                  <div ref={collectionDropdownRef} className="ml-8 p-4 bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg">
                    <label className="block text-sm font-medium text-gray-700 dark:text-white mb-2">
                      Select Collection
                    </label>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowCollectionDropdown(!showCollectionDropdown)}
                        className="w-full border border-gray-300 dark:border-gray-700 rounded-md px-3 py-2 text-left text-sm bg-white dark:bg-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                      >
                        <span className={!selectedCollectionId ? 'text-gray-400' : 'text-gray-700 dark:text-white'}>
                          {selectedCollectionId ? collections.find(c => c.id === selectedCollectionId)?.name : 'Choose a collection...'}
                        </span>
                        <span className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
                          <svg className="h-4 w-4 text-gray-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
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
                        <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md shadow-lg z-50">
                          <div className="max-h-48 overflow-y-auto custom-scrollbar">
                            {collections.map((collection) => (
                              <div key={collection.id} className="flex items-center justify-between px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/40">
                                <button
                                  type="button"
                                  className="text-left flex-1 text-sm text-gray-700 dark:text-gray-200"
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
                            <div className="px-3 py-2 text-sm text-gray-400 dark:text-gray-500">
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
                <div className="bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-lg">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-600">
                    <div>
                      <h4 className="text-sm font-medium text-gray-900 dark:text-white">Currently Registered in this Scope</h4>
                      <p className="text-xs text-gray-500">See what's already available before adding new files.</p>
                    </div>
                    <div className="ml-4">
                      <input
                        type="text"
                        placeholder="Filter by filename…"
                        value={searchTerm}
                        onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                        className="px-2 py-1 text-sm border border-gray-300 dark:border-gray-500 rounded bg-white dark:bg-gray-800"
                      />
                    </div>
                  </div>
                  <div className="p-3">
                    {scope === 'collection' && !selectedCollectionId ? (
                      <div className="text-sm text-gray-500">Select a collection to view its protos.</div>
                    ) : registeredLoading ? (
                      <div className="text-sm text-gray-500">Loading…</div>
                    ) : registeredProtos.length === 0 ? (
                      <div className="text-sm text-gray-500">No protos registered in this scope yet.</div>
                    ) : (
                      <div className="overflow-auto">
                        <table className="min-w-full text-sm">
                          <thead>
                            <tr className="text-left text-gray-600 dark:text-gray-300">
                              <th className="py-2 pr-4">Filename</th>
                              <th className="py-2 pr-4">Version</th>
                              <th className="py-2 pr-4">Status</th>
                              <th className="py-2 pr-4">Updated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {registeredProtos
                              .filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase()))
                              .slice((page-1)*pageSize, (page-1)*pageSize + pageSize)
                              .map((p) => (
                                <tr key={p.id} className="border-t border-gray-200 dark:border-gray-600">
                                  <td className="py-2 pr-4 max-w-xs truncate" title={p.name}>{p.name}</td>
                                  <td className="py-2 pr-4"><span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-600 text-gray-700 dark:text-gray-100">v1.0.0</span></td>
                                  <td className="py-2 pr-4"><span className="px-2 py-0.5 rounded-full bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300">Active</span></td>
                                  <td className="py-2 pr-4 text-gray-500">{fromNow(p.updatedAt || p.updated_at)}</td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                        {/* Pagination */}
                        <div className="flex items-center justify-end mt-2 space-x-2">
                          <button type="button" disabled={page === 1} onClick={() => setPage(p => Math.max(1, p-1))} className="px-2 py-1 text-xs border rounded disabled:opacity-50">Prev</button>
                          <span className="text-xs text-gray-500">Page {page}</span>
                          <button type="button" disabled={page*pageSize >= registeredProtos.filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase())).length} onClick={() => setPage(p => p+1)} className="px-2 py-1 text-xs border rounded disabled:opacity-50">Next</button>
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
                  className="px-6 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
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
                <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
                  Add Your Protobuf Files
                </h3>
                <p className="text-gray-600 dark:text-gray-300">
                  Upload your .proto files or specify a file path. We'll automatically resolve imports.
                </p>
              </div>

              {/* Upload Method Toggle */}
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4">
                <div className="flex space-x-4 mb-4">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      checked={uploadMethod === 'upload'}
                      onChange={() => setUploadMethod('upload')}
                      className="text-primary-600 focus:ring-primary-500"
                    />
                    <Upload className="h-4 w-4 text-gray-600" />
                    <span className="text-sm font-medium text-gray-700 dark:text-white">File Upload (Recommended)</span>
                  </label>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="radio"
                      checked={uploadMethod === 'path'}
                      onChange={() => setUploadMethod('path')}
                      className="text-primary-600 focus:ring-primary-500"
                    />
                    <FileText className="h-4 w-4 text-gray-600" />
                    <span className="text-sm font-medium text-gray-700 dark:text-white">File Path (Advanced)</span>
                  </label>
                </div>

                {uploadMethod === 'upload' ? (
                  <div className="space-y-4">
                    {/* Drag & Drop Zone */}
                    <div className="border-2 border-dashed border-gray-300 rounded-lg p-8 text-center hover:border-primary-400 transition-colors">
                      <Upload className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                      <p className="text-lg font-medium text-gray-900 dark:text-white mb-2">
                        Drag & drop your .proto files here
                      </p>
                      <p className="text-gray-500 mb-4">
                        Or use the buttons below to select files or directories
                      </p>
                      <div className="flex gap-3 justify-center">
                        <button
                          type="button"
                          onClick={openFilePicker}
                          className="flex items-center space-x-2 px-4 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500"
                        >
                          <FileText className="h-4 w-4" />
                          Select Files
                        </button>
                        <button
                          type="button"
                          onClick={openDirectoryPicker}
                          className="flex items-center space-x-2 px-4 py-2 border border-gray-300 text-gray-700 dark:text-gray-200 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500"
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
                          className="text-primary-600 focus:ring-primary-500"
                        />
                        <FileText className="h-4 w-4 text-gray-600" />
                        <span className="text-sm text-gray-700 dark:text-white">Single File</span>
                      </label>
                      <label className="flex items-center space-x-2 cursor-pointer">
                        <input
                          type="radio"
                          checked={isDirectory}
                          onChange={() => setIsDirectory(true)}
                          className="text-primary-600 focus:ring-primary-500"
                        />
                        <Folder className="h-4 w-4 text-gray-600" />
                        <span className="text-sm text-gray-700 dark:text-white">Directory</span>
                      </label>
                    </div>

                    {/* Path Input */}
                    <div>
                      <label htmlFor="path" className="block text-sm font-medium text-gray-700 mb-2 dark:text-white">
                        {isDirectory ? 'Directory Path' : 'File Path'}
                      </label>
                      <input
                        type="text"
                        id="path"
                        value={path}
                        onChange={(e) => setPath(e.target.value)}
                        placeholder={isDirectory ? "/path/to/proto/directory" : "/path/to/file.proto"}
                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                        required
                      />
                    </div>

                    {/* Include Paths */}
                    <div>
                      <label htmlFor="includePaths" className="block text-sm font-medium text-gray-700 mb-2 dark:text-white">
                        Include Paths (optional)
                      </label>
                      <input
                        type="text"
                        id="includePaths"
                        value={includePaths}
                        onChange={(e) => setIncludePaths(e.target.value)}
                        placeholder="path1,path2,path3"
                        className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                      />
                      <p className="text-xs text-gray-500 mt-1">
                        Comma-separated list of additional include paths for protoc
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Files Ready for Registration - Combined with file management */}
              {uploadMethod === 'upload' && selectedFiles.length > 0 && (
                <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-lg p-4">
                  <div className="mb-3">
                    <h4 className="font-medium text-blue-800 dark:text-blue-200">
                      📋 Files Ready for Registration
                    </h4>
                  </div>
                  <p className="text-sm text-blue-700 dark:text-blue-300 mb-3">
                    {selectedFiles.length} .proto file{selectedFiles.length !== 1 ? 's' : ''} selected. 
                    Message types will be compiled and displayed after registration.
                  </p>
                  

                  
                  {/* Inline File Validation */}
                  {validationResults.fileValidations.length > 0 && (
                    <div className="bg-white dark:bg-gray-800 border border-blue-200 dark:border-blue-600 rounded-lg overflow-hidden">
                      <div className="px-4 py-3 bg-blue-50 dark:bg-blue-900/20 border-b border-blue-200 dark:border-blue-600">
                        <div className="flex items-center justify-between">
                          <h5 className="text-sm font-medium text-blue-700 dark:text-blue-300">
                            File Validation Status {isValidating ? '(validating...)' : ''}
                          </h5>
                          <button
                            type="button"
                            onClick={clearAllFiles}
                            className="text-sm text-red-600 hover:text-red-800 underline"
                          >
                            Clear All
                          </button>
                        </div>
                      </div>
                      <div className="divide-y divide-gray-200 dark:divide-gray-600">
                        {validationResults.fileValidations.map((fileValidation, index) => {
                          const isExpanded = expandedRows.has(fileValidation.fileName);
                          const hasIssues = fileValidation.issues.length > 0;
                          const errorCount = fileValidation.issues.filter(i => i.type === 'error').length;
                          const warningCount = fileValidation.issues.filter(i => i.type === 'warning').length;
                          
                          return (
                            <div key={index} className="bg-white dark:bg-gray-800">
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
                                  hasIssues ? 'hover:bg-gray-50 dark:hover:bg-gray-700' : ''
                                } ${isExpanded ? 'bg-gray-50 dark:bg-gray-700' : ''}`}
                              >
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center space-x-3 flex-1">
                                    {/* Status Icon */}
                                    <div className="flex-shrink-0">
                                      {fileValidation.status === 'success' && (
                                        <span className="text-green-500 text-lg">✅</span>
                                      )}
                                      {fileValidation.status === 'warning' && (
                                        <span className="text-yellow-500 text-lg">⚠️</span>
                                      )}
                                      {fileValidation.status === 'error' && (
                                        <span className="text-red-500 text-lg">❌</span>
                                      )}
                                    </div>
                                    
                                    {/* File Info */}
                                    <div className="flex-1 min-w-0">
                                      <div className="text-sm font-medium text-gray-900 dark:text-white truncate">
                                        {fileValidation.fileName}
                                      </div>
                                      <div className="text-xs text-gray-500 dark:text-gray-400">
                                        {(fileValidation.fileSize / 1024).toFixed(1)} KB
                                      </div>
                                    </div>
                                  </div>
                                  
                                  {/* Right Side - Status & Expand */}
                                  <div className="flex items-center space-x-3">
                                    {/* Issue Count Pill */}
                                    {hasIssues && (
                                      <div className={`px-2 py-1 rounded-full text-xs font-medium ${
                                        errorCount > 0 
                                          ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
                                          : 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300'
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
                                      className="text-red-500 hover:text-red-700 p-1 hover:bg-red-50 dark:hover:bg-red-900/20 rounded flex-shrink-0"
                                      title="Remove file"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                    
                                    {/* Expand/Collapse Chevron - Always present for consistent spacing */}
                                    <div className="w-4 h-4 flex-shrink-0">
                                      {hasIssues && (
                                        <ChevronDown 
                                          className={`w-4 h-4 text-gray-400 transition-transform ${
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
                                  className="px-4 pb-3 bg-gray-50 dark:bg-gray-700 border-t border-gray-200 dark:border-gray-600"
                                >
                                  <div className="pt-3 space-y-3">
                                    {/* Errors First */}
                                    {(showAllIssueRows.has(fileValidation.fileName)
                                      ? fileValidation.issues.filter(i => i.type === 'error')
                                      : fileValidation.issues.filter(i => i.type === 'error').slice(0, 2)
                                    ).map((issue, issueIndex) => (
                                      <div key={issueIndex} className="flex items-start space-x-3">
                                        <span className="text-red-500 text-sm mt-0.5">❌</span>
                                        <div className="flex-1 min-w-0">
                                          <div className="text-sm text-red-700 dark:text-red-300 font-medium">
                                            {issue.message}
                                          </div>
                                          {issue.location && (
                                            <div className="text-xs text-red-600 dark:text-red-400 font-mono mt-1">
                                              {issue.location}
                                            </div>
                                          )}
                                          {issue.action && (
                                            <div className="mt-2">
                                              <button className="inline-flex items-center px-2 py-1 text-xs font-medium bg-red-100 text-red-700 rounded hover:bg-red-200 dark:bg-red-900/30 dark:text-red-300 dark:hover:bg-red-900/50">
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
                                        <span className="text-yellow-500 text-sm mt-0.5">⚠️</span>
                                        <div className="flex-1 min-w-0">
                                          <div className="text-sm text-yellow-700 dark:text-yellow-300 font-medium">
                                            {issue.message}
                                          </div>
                                          {issue.location && (
                                            <div className="text-xs text-yellow-600 dark:text-yellow-400 font-mono mt-1">
                                              {issue.location}
                                          </div>
                                          )}
                                          {issue.action && (
                                            <div className="mt-2">
                                              <button className="inline-flex items-center px-2 py-1 text-xs font-medium bg-yellow-100 text-yellow-700 rounded hover:bg-yellow-200 dark:bg-yellow-900/30 dark:text-yellow-300 dark:hover:bg-yellow-900/50">
                                                {issue.action}
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                    
                                    {/* Show All Link if more than 4 total issues */}
                                    {fileValidation.issues.length > 4 && (
                                      <div className="pt-2 border-t border-gray-200 dark:border-gray-600">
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
                                          className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
                                        >
                                          {showAllIssueRows.has(fileValidation.fileName)
                                            ? 'Show fewer issues'
                                            : `Show all ${fileValidation.issues.length} issues`}
                                        </button>
                                      </div>
                                    )}
                                    
                                    {/* Copy Log Button */}
                                    <div className="pt-2 border-t border-gray-200 dark:border-gray-600">
                                      <button type="button" className="inline-flex items-center px-3 py-1 text-xs font-medium bg-gray-100 text-gray-700 rounded hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600">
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
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Navigation */}
              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={prevStep}
                  className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  ← Back to Scope
                </button>
                <button
                  type="button"
                  onClick={nextStep}
                  disabled={!canProceedToReview()}
                  className="px-6 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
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
              <div className="text-center">
                <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
                  Review Your Selection
                </h3>
                <p className="text-gray-600 dark:text-gray-300">
                  Confirm the details before registering your protobuf files.
                </p>
              </div>

              {/* Summary */}
              <div className="bg-gray-50 dark:bg-gray-700 rounded-lg p-4 space-y-4">
                <div className="flex items-center space-x-2">
                  <Globe className="h-5 w-5 text-blue-500" />
                  <span className="font-medium text-gray-900 dark:text-white">
                    Scope: {scope === 'global' ? 'Global (All Collections)' : `Collection Only (${collections.find(c => c.id === selectedCollectionId)?.name || 'Unknown'})`}
                  </span>
                </div>

                <div className="flex items-center space-x-2">
                  <Upload className="h-5 w-5 text-green-500" />
                  <span className="font-medium text-gray-900 dark:text-white">
                    Method: {uploadMethod === 'upload' ? 'File Upload' : 'File Path'}
                  </span>
                </div>

                {uploadMethod === 'upload' ? (
                  <div className="flex items-center space-x-2">
                    <FileText className="h-5 w-5 text-purple-500" />
                    <span className="font-medium text-gray-900 dark:text-white">
                      Files: {selectedFiles.length} .proto file{selectedFiles.length !== 1 ? 's' : ''} selected
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center space-x-2">
                    <FileText className="h-5 w-5 text-purple-500" />
                    <span className="font-medium text-gray-900 dark:text-white">
                      Path: {path}
                    </span>
                  </div>
                )}
              </div>

              {/* File Selection Preview - Show current files in Step 3 */}
              {uploadMethod === 'upload' && selectedFiles.length > 0 && (
                <div className="bg-white dark:bg-gray-700 border border-gray-200 rounded-lg p-4">
                  <h4 className="font-medium text-gray-900 dark:text-white mb-3">
                    📁 Files to be Registered ({selectedFiles.length})
                  </h4>
                  <div className="max-h-32 overflow-y-auto space-y-2 custom-scrollbar">
                    {selectedFiles.map((file, index) => (
                      <div key={index} className="flex items-center space-x-2 p-2 bg-gray-50 dark:bg-gray-600 rounded">
                        <FileText className="h-4 w-4 text-gray-500" />
                        <span className="text-sm font-mono text-gray-700 dark:text-gray-200">
                          {(file as any)._relativePath || (file as any).webkitRelativePath || file.name}
                        </span>
                        <span className="text-xs text-gray-500">
                          ({(file.size / 1024).toFixed(1)} KB)
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                    These files will be processed and their message types will be made available for use.
                  </p>
                </div>
              )}

              {/* Error Display */}
              {protocError && (
                <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
                  <div className="flex items-center mb-2">
                    <AlertCircle className="h-5 w-5 text-red-500 mr-2" />
                    <span className="font-medium text-red-800 dark:text-red-200">
                      {protocError.type === 'missing_dependencies' ? 'Missing Dependencies' : 'Registration Error'}
                    </span>
                  </div>
                  <p className="text-sm text-red-700 dark:text-red-300 mb-3">
                    {protocError.message}
                  </p>
                  {protocError.type === 'missing_dependencies' && protocError.missingFiles && (
                    <div className="space-y-2 mb-3">
                      {protocError.missingFiles.map((file, index) => (
                        <div key={index} className="text-xs text-red-600 dark:text-red-400 font-mono bg-red-100 dark:bg-red-800/30 px-2 py-1 rounded">
                          {file}
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setProtocError(null)}
                    className="text-xs text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-200 underline"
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
                  className="px-4 py-2 border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  ← Back to Files
                </button>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="px-6 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isLoading ? 'Registering...' : 'Register Files'}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
