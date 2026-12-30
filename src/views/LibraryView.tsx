import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Download,
  FileText,
  FolderPlus,
  MessageSquare,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { api, formatBytes, formatRelativeDate, resolveDocumentFileUrl } from '../lib/api.ts';
import type { DocumentChunk, FolderItem, StudyDocument, Workspace } from '../types.ts';

interface LibraryViewProps {
  initialOpenDocId?: string | null;
  onClearInitialDoc?: () => void;
  onAskAboutDoc: (docId: string) => void;
  onSaveSectionAsNote: (payload: { title: string; content: string; subject: string; docId: string; page: number | null }) => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

interface UploadTask {
  id: string;
  name: string;
  percent: number;
  label: string;
  error?: string;
}

const ACCEPTED_TYPES = '.pdf,.docx,.pptx,.txt,.md,.markdown,.csv,.jpg,.jpeg,.png,.webp';

export function LibraryView({
  initialOpenDocId,
  onClearInitialDoc,
  onAskAboutDoc,
  onSaveSectionAsNote,
  onNotify,
}: LibraryViewProps) {
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [docs, setDocs] = useState<StudyDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSubject, setActiveSubject] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const [uploadSubject, setUploadSubject] = useState('General Knowledge');
  const [uploadWorkspaceId, setUploadWorkspaceId] = useState('');
  const [uploadTags, setUploadTags] = useState('');
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [previewDoc, setPreviewDoc] = useState<StudyDocument | null>(null);
  const [previewFileUrl, setPreviewFileUrl] = useState<string>('');
  const [previewChunks, setPreviewChunks] = useState<DocumentChunk[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewTab, setPreviewTab] = useState<'sections' | 'original'>('sections');
  const [renameDraft, setRenameDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [subjectDraft, setSubjectDraft] = useState('');
  const [workspaceDraft, setWorkspaceDraft] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<StudyDocument | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [fld, ws, docList] = await Promise.all([
        api.listFolders(),
        api.listWorkspaces(),
        api.listDocuments({ q: searchQuery || undefined, subject: activeSubject }),
      ]);
      setFolders(fld);
      setWorkspaces(ws);
      setDocs(docList);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load library.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeSubject, searchQuery, onNotify]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Poll documents while any are actively processing in the background queue
  useEffect(() => {
    const hasActive = docs.some((d) => ['pending', 'extracting', 'chunking', 'embedding'].includes(d.status));
    if (!hasActive) return;
    const timer = setInterval(() => {
      api
        .listDocuments({ q: searchQuery || undefined, subject: activeSubject })
        .then(setDocs)
        .catch(() => {});
    }, 2200);
    return () => clearInterval(timer);
  }, [docs, searchQuery, activeSubject]);

  const openDocument = useCallback(
    async (docId: string) => {
      setPreviewLoading(true);
      setPreviewTab('sections');
      try {
        const res = await api.getDocument(docId);
        setPreviewDoc(res.document);
        setPreviewChunks(res.chunks);
        setPreviewFileUrl('');
        resolveDocumentFileUrl(res.document.id)
          .then(setPreviewFileUrl)
          .catch(() => setPreviewFileUrl(''));
        setRenameDraft(res.document.displayName);
        setTagsDraft(res.document.tags.join(', '));
        setSubjectDraft(res.document.subject);
        setWorkspaceDraft(res.document.workspaceId || '');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Unable to open document.', 'error');
      } finally {
        setPreviewLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (initialOpenDocId) {
      openDocument(initialOpenDocId);
      onClearInitialDoc?.();
    }
  }, [initialOpenDocId, openDocument, onClearInitialDoc]);

  const handleFilesSelected = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const tags = uploadTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    for (const file of list) {
      const taskId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setUploadTasks((prev) => [...prev, { id: taskId, name: file.name, percent: 2, label: 'Preparing' }]);
      try {
        const result = await api.uploadFileSmart(
          file,
          { subject: uploadSubject, workspaceId: uploadWorkspaceId || null, tags },
          (percent, label) => {
            setUploadTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, percent, label } : t)));
          }
        );
        if (result.duplicate) {
          onNotify(`"${result.document.displayName}" already exists in your library.`, 'default');
        } else {
          onNotify(`Uploaded "${result.document.displayName}" and queued for indexing.`, 'success');
        }
        setTimeout(() => {
          setUploadTasks((prev) => prev.filter((t) => t.id !== taskId));
        }, 1800);
        await refreshAll();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed.';
        setUploadTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, label: 'Failed', error: msg } : t))
        );
        onNotify(`${file.name}: ${msg}`, 'error');
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) {
      void handleFilesSelected(e.dataTransfer.files);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await api.createFolder(newFolderName.trim());
      setNewFolderName('');
      setNewFolderOpen(false);
      await refreshAll();
      onNotify('Folder created.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create folder.', 'error');
    }
  };

  const handleSaveDocMeta = async () => {
    if (!previewDoc) return;
    try {
      const updated = await api.updateDocument(previewDoc.id, {
        displayName: renameDraft.trim() || previewDoc.displayName,
        subject: subjectDraft,
        workspaceId: workspaceDraft || null,
        tags: tagsDraft
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setPreviewDoc(updated);
      await refreshAll();
      onNotify('Document details saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save changes.', 'error');
    }
  };

  const handleReindex = async (docId: string) => {
    try {
      await api.reindexDocument(docId);
      onNotify('Document queued for re-indexing.', 'success');
      await refreshAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to re-index.', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteDocument(deleteTarget.id);
      if (previewDoc?.id === deleteTarget.id) setPreviewDoc(null);
      setDeleteTarget(null);
      await refreshAll();
      onNotify('Document deleted.', 'default');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  const handleBookmark = async (doc: StudyDocument) => {
    try {
      await api.createBookmark({
        workspaceId: doc.workspaceId,
        targetType: 'document',
        targetId: doc.id,
        label: doc.displayName,
      });
      onNotify('Bookmark saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save bookmark.', 'error');
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-[#F0F2F5]">
            Study Library
          </h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            PDF, DOCX, PPTX, TXT, Markdown, CSV, and images. Large files upload in resumable chunks.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setNewFolderOpen((v) => !v)}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C] bg-white dark:bg-[#13171C] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#1B2027] transition-colors whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            <span>New Folder</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Files</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_TYPES}
            className="hidden"
            onChange={(e) => e.target.files && handleFilesSelected(e.target.files)}
          />
        </div>
      </header>

      {/* New custom folder bar */}
      {newFolderOpen && (
        <form
          onSubmit={handleCreateFolder}
          className="flex flex-col sm:flex-row gap-2 p-4 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A]"
        >
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Custom subject or folder name"
            className="flex-1 min-h-[44px] sm:min-h-[38px] px-3 py-2 text-sm rounded-lg border border-neutral-200 dark:border-[#2A313C] bg-transparent text-neutral-900 dark:text-[#E6E8EC] focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setNewFolderOpen(false)}
              className="min-h-[44px] sm:min-h-[38px] px-3 py-2 text-sm rounded-lg border border-neutral-200 dark:border-[#2A313C] text-neutral-600 dark:text-neutral-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Upload dropzone + default metadata options */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`rounded-xl border border-dashed p-4 sm:p-5 transition-colors ${
          dragOver
            ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20'
            : 'border-neutral-300 dark:border-[#2A313C] bg-white dark:bg-[#101419]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="text-left flex items-center gap-3 min-h-[44px]"
          >
            <div className="w-10 h-10 rounded-lg bg-neutral-100 dark:bg-[#181D24] flex items-center justify-center shrink-0">
              <Upload className="w-4 h-4 text-neutral-600 dark:text-neutral-300" />
            </div>
            <div>
              <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC]">
                Drop study materials here or tap to browse
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400">
                Supports OCR on image uploads and automatic chunk indexing
              </div>
            </div>
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 lg:w-auto">
            <select
              value={uploadSubject}
              onChange={(e) => setUploadSubject(e.target.value)}
              aria-label="Upload subject folder"
              className="min-h-[40px] px-3 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#15191F] text-neutral-800 dark:text-neutral-200"
            >
              {folders.map((f) => (
                <option key={f.id} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
            <select
              value={uploadWorkspaceId}
              onChange={(e) => setUploadWorkspaceId(e.target.value)}
              aria-label="Assign workspace on upload"
              className="min-h-[40px] px-3 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#15191F] text-neutral-800 dark:text-neutral-200"
            >
              <option value="">No workspace</option>
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.title}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={uploadTags}
              onChange={(e) => setUploadTags(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="min-h-[40px] px-3 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#15191F] text-neutral-800 dark:text-neutral-200 placeholder:text-neutral-400"
            />
          </div>
        </div>

        {uploadTasks.length > 0 && (
          <div className="mt-4 pt-3 border-t border-neutral-200 dark:border-[#1E242C] space-y-2">
            {uploadTasks.map((task) => (
              <div key={task.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="truncate font-medium text-neutral-800 dark:text-neutral-200">{task.name}</span>
                  <span className={`shrink-0 tabular-nums ${task.error ? 'text-red-600 dark:text-red-400' : 'text-neutral-500'}`}>
                    {task.error ? task.error : `${task.label} · ${task.percent}%`}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-[#1D232B] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${task.error ? 'bg-red-500' : 'bg-blue-600'}`}
                    style={{ width: `${task.percent}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Search + Subject Folder Filters */}
      <section className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search documents, filenames, subjects, or tags"
            className="w-full min-h-[44px] sm:min-h-[40px] pl-10 pr-4 text-sm rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A] text-neutral-900 dark:text-[#E6E8EC] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          <button
            type="button"
            onClick={() => setActiveSubject('All')}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
              activeSubject === 'All'
                ? 'bg-neutral-900 text-white dark:bg-[#E6E8EC] dark:text-[#0B0D10]'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#181D24]'
            }`}
          >
            All ({docs.length})
          </button>
          {folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => setActiveSubject(folder.name)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                activeSubject === folder.name
                  ? 'bg-neutral-900 text-white dark:bg-[#E6E8EC] dark:text-[#0B0D10]'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#181D24]'
              }`}
            >
              {folder.name} ({folder.documentCount})
            </button>
          ))}
        </div>
      </section>

      {/* Document List */}
      <section>
        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 rounded-lg bg-neutral-100 dark:bg-[#15191F]" />
            ))}
          </div>
        ) : docs.length === 0 ? (
          <div className="py-16 text-center rounded-xl border border-dashed border-neutral-300 dark:border-[#262D37] px-4">
            <FileText className="w-6 h-6 mx-auto text-neutral-400" />
            <p className="mt-3 text-sm font-medium text-neutral-800 dark:text-neutral-200">
              No matching documents
            </p>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Upload study files above or choose a different subject folder.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-neutral-200 dark:divide-[#1E242C] border-t border-b border-neutral-200 dark:border-[#1E242C]">
            {docs.map((doc) => {
              const isProcessing = ['pending', 'extracting', 'chunking', 'embedding'].includes(doc.status);
              return (
                <div
                  key={doc.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center gap-3 hover:bg-neutral-50/70 dark:hover:bg-[#12161C] px-2 -mx-2 rounded-lg transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => openDocument(doc.id)}
                    className="flex items-start gap-3 flex-1 min-w-0 text-left min-h-[44px]"
                  >
                    <FileText className="w-4 h-4 text-neutral-400 mt-1 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC] truncate">
                        {doc.displayName}
                      </div>
                      <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>{doc.subject}</span>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase font-mono-tabular">{doc.extension.replace('.', '')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatBytes(doc.sizeBytes)}</span>
                        {doc.pageCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{doc.pageCount} p.</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            doc.status === 'error'
                              ? 'text-red-600 dark:text-red-400'
                              : doc.status === 'ready'
                                ? 'text-neutral-600 dark:text-neutral-300'
                                : 'text-blue-600 dark:text-blue-400'
                          }
                        >
                          {doc.statusMessage || doc.status}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(doc.createdAt)}</span>
                      </div>
                      {doc.tags.length > 0 && (
                        <div className="mt-1 text-xs text-neutral-400 truncate">
                          Tags: {doc.tags.join(', ')}
                        </div>
                      )}
                      {isProcessing && (
                        <div className="mt-2 h-1 rounded-full bg-neutral-100 dark:bg-[#1E242C] overflow-hidden max-w-xs">
                          <div
                            className="h-full bg-blue-600 transition-all duration-300"
                            style={{ width: `${Math.max(10, doc.progress)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-1 pl-7 sm:pl-0 shrink-0">
                    <button
                      type="button"
                      onClick={() => onAskAboutDoc(doc.id)}
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-blue-600 hover:bg-neutral-100 dark:hover:bg-[#1B2027] transition-colors"
                      title="Ask AI about this document"
                      aria-label="Ask AI about this document"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReindex(doc.id)}
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-[#1B2027] transition-colors"
                      title="Re-index document"
                      aria-label="Re-index document"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBookmark(doc)}
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-[#1B2027] transition-colors"
                      title="Bookmark document"
                      aria-label="Bookmark document"
                    >
                      <Bookmark className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(doc)}
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-red-600 hover:bg-neutral-100 dark:hover:bg-[#1B2027] transition-colors"
                      title="Delete document"
                      aria-label="Delete document"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Document Viewer & Metadata Drawer */}
      {(previewDoc || previewLoading) && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="w-full max-w-2xl h-full bg-white dark:bg-[#0F1318] border-l border-neutral-200 dark:border-[#202630] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-neutral-200 dark:border-[#1E242C] shrink-0">
              <div className="min-w-0 pr-3">
                <h2 className="text-base font-semibold text-neutral-900 dark:text-[#F0F2F5] truncate">
                  {previewDoc?.displayName || 'Loading document...'}
                </h2>
                {previewDoc && (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                    {previewDoc.subject} · {previewDoc.pageCount} p. · {previewDoc.chunkCount} chunks ·{' '}
                    {previewDoc.embeddingCount > 0 ? 'Vector indexed' : 'Keyword indexed'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-[#1A2028]"
                aria-label="Close document preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {previewDoc && (
              <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
                {/* Metadata editor */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4 border-b border-neutral-200 dark:border-[#1E242C]">
                  <div>
                    <label className="block text-xs text-neutral-500 mb-1">Display name</label>
                    <input
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      className="w-full min-h-[38px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent text-neutral-900 dark:text-[#E6E8EC]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-500 mb-1">Subject folder</label>
                    <select
                      value={subjectDraft}
                      onChange={(e) => setSubjectDraft(e.target.value)}
                      className="w-full min-h-[38px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#14181F] text-neutral-900 dark:text-[#E6E8EC]"
                    >
                      {folders.map((f) => (
                        <option key={f.id} value={f.name}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-500 mb-1">Workspace</label>
                    <select
                      value={workspaceDraft}
                      onChange={(e) => setWorkspaceDraft(e.target.value)}
                      className="w-full min-h-[38px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#14181F] text-neutral-900 dark:text-[#E6E8EC]"
                    >
                      <option value="">None</option>
                      {workspaces.map((ws) => (
                        <option key={ws.id} value={ws.id}>
                          {ws.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-500 mb-1">Tags</label>
                    <input
                      type="text"
                      value={tagsDraft}
                      onChange={(e) => setTagsDraft(e.target.value)}
                      placeholder="midterm, chapter-3"
                      className="w-full min-h-[38px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent text-neutral-900 dark:text-[#E6E8EC]"
                    />
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSaveDocMeta}
                      className="min-h-[38px] px-3.5 text-xs font-medium rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10]"
                    >
                      Save Details
                    </button>
                    <button
                      type="button"
                      onClick={() => onAskAboutDoc(previewDoc.id)}
                      className="min-h-[38px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white"
                    >
                      Ask AI About Document
                    </button>
                    {previewFileUrl && (
                      <a
                        href={previewFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C] text-neutral-700 dark:text-neutral-200"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Open Original</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Preview tabs */}
                <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#161B22] w-fit">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('sections')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      previewTab === 'sections'
                        ? 'bg-white dark:bg-[#232A34] text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    Extracted Sections ({previewChunks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('original')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      previewTab === 'original'
                        ? 'bg-white dark:bg-[#232A34] text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    Original Preview
                  </button>
                </div>

                {previewTab === 'original' ? (
                  !previewFileUrl ? (
                    <div className="py-8 text-center text-sm text-neutral-500">
                      Original file preview is unavailable for this document.
                    </div>
                  ) : previewDoc.mimeType.startsWith('image/') ? (
                    <img
                      src={previewFileUrl}
                      alt={previewDoc.displayName}
                      className="max-w-full rounded-lg border border-neutral-200 dark:border-[#242B35]"
                    />
                  ) : previewDoc.mimeType === 'application/pdf' ? (
                    <iframe
                      src={previewFileUrl}
                      title={previewDoc.displayName}
                      className="w-full h-[65vh] rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white"
                    />
                  ) : (
                    <div className="py-8 text-center text-sm text-neutral-500">
                      Inline preview is available for PDF and image files. Use &ldquo;Open Original&rdquo; or browse Extracted Sections.
                    </div>
                  )
                ) : previewChunks.length === 0 ? (
                  <div className="py-8 text-center text-sm text-neutral-500">
                    {previewDoc.errorMessage || previewDoc.statusMessage || 'No extracted text sections available yet.'}
                  </div>
                ) : (
                  <div className="space-y-3 pb-6">
                    {previewChunks.map((chunk) => (
                      <div
                        key={chunk.id}
                        className="p-3.5 rounded-lg border border-neutral-200 dark:border-[#1E242C] bg-neutral-50/50 dark:bg-[#13171D]"
                      >
                        <div className="flex items-center justify-between gap-2 mb-2 text-xs text-neutral-500 dark:text-neutral-400">
                          <span className="truncate">
                            {chunk.pageNumber ? `Page ${chunk.pageNumber}` : `Chunk ${chunk.chunkIndex + 1}`}
                            {chunk.sectionHeading ? ` · ${chunk.sectionHeading}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onSaveSectionAsNote({
                                title: `${previewDoc.displayName}${chunk.pageNumber ? ` (p. ${chunk.pageNumber})` : ''}`,
                                content: chunk.content,
                                subject: previewDoc.subject,
                                docId: previewDoc.id,
                                page: chunk.pageNumber,
                              })
                            }
                            className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                          >
                            Save as note
                          </button>
                        </div>
                        <p className="text-sm text-neutral-800 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed">
                          {chunk.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete document"
        description={`Remove "${deleteTarget?.displayName}" along with its extracted text and vector index? This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
