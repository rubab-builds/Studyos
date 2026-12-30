import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Eye, FileText, Pencil, Plus, Save, Search, Trash2 } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { MarkdownRenderer } from '../components/MarkdownRenderer.tsx';
import { api, formatRelativeDate } from '../lib/api.ts';
import type { FolderItem, NoteItem, Workspace } from '../types.ts';

interface NotesViewProps {
  initialDraft?: {
    title: string;
    content: string;
    subject?: string;
    sourceDocumentId?: string | null;
    sourcePage?: number | null;
    sourceConversationId?: string | null;
  } | null;
  onClearDraft?: () => void;
  onOpenDocument: (docId: string) => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

export function NotesView({ initialDraft, onClearDraft, onOpenDocument, onNotify }: NotesViewProps) {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('All');

  const [selectedNote, setSelectedNote] = useState<NoteItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');

  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [subjectDraft, setSubjectDraft] = useState('General Knowledge');
  const [workspaceDraft, setWorkspaceDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NoteItem | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [nList, fList, wList] = await Promise.all([
        api.listNotes({ q: searchQuery || undefined, subject: subjectFilter }),
        api.listFolders(),
        api.listWorkspaces(),
      ]);
      setNotes(nList);
      setFolders(fList);
      setWorkspaces(wList);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load notes.', 'error');
    }
  }, [searchQuery, subjectFilter, onNotify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (initialDraft) {
      setCreating(true);
      setSelectedNote(null);
      setTitleDraft(initialDraft.title);
      setContentDraft(initialDraft.content);
      setSubjectDraft(initialDraft.subject || 'General Knowledge');
      setWorkspaceDraft('');
      setTagsDraft('');
      setViewMode('edit');
      // Immediately persist AI/document saved notes so nothing is lost
      api
        .createNote({
          title: initialDraft.title,
          content: initialDraft.content,
          subject: initialDraft.subject || 'General Knowledge',
          sourceDocumentId: initialDraft.sourceDocumentId ?? null,
          sourcePage: initialDraft.sourcePage ?? null,
          sourceConversationId: initialDraft.sourceConversationId ?? null,
        })
        .then((created) => {
          setCreating(false);
          setSelectedNote(created);
          refresh();
          onNotify('Saved to Notes.', 'success');
        })
        .catch(() => {});
      onClearDraft?.();
    }
  }, [initialDraft, onClearDraft, refresh, onNotify]);

  const startNewNote = () => {
    setSelectedNote(null);
    setCreating(true);
    setTitleDraft('Untitled note');
    setContentDraft('');
    setSubjectDraft('General Knowledge');
    setWorkspaceDraft('');
    setTagsDraft('');
    setViewMode('edit');
  };

  const openNote = (note: NoteItem) => {
    setCreating(false);
    setSelectedNote(note);
    setTitleDraft(note.title);
    setContentDraft(note.content);
    setSubjectDraft(note.subject);
    setWorkspaceDraft(note.workspaceId || '');
    setTagsDraft(note.tags.join(', '));
    setViewMode('preview');
  };

  const handleSave = async () => {
    if (!titleDraft.trim()) {
      onNotify('Note title is required.', 'error');
      return;
    }
    setSaving(true);
    const tags = tagsDraft
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    try {
      if (selectedNote) {
        await api.updateNote(selectedNote.id, {
          title: titleDraft.trim(),
          content: contentDraft,
          subject: subjectDraft,
          workspaceId: workspaceDraft || null,
          tags,
        });
        setSelectedNote({
          ...selectedNote,
          title: titleDraft.trim(),
          content: contentDraft,
          subject: subjectDraft,
          workspaceId: workspaceDraft || null,
          tags,
          updatedAt: new Date().toISOString(),
        });
        onNotify('Note saved.', 'success');
      } else {
        const created = await api.createNote({
          title: titleDraft.trim(),
          content: contentDraft,
          subject: subjectDraft,
          workspaceId: workspaceDraft || null,
          tags,
        });
        setCreating(false);
        setSelectedNote(created);
        onNotify('Note created.', 'success');
      }
      await refresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await api.deleteNote(deleteTarget.id);
    if (selectedNote?.id === deleteTarget.id) {
      setSelectedNote(null);
      setCreating(false);
    }
    setDeleteTarget(null);
    await refresh();
    onNotify('Note deleted.', 'default');
  };

  const hasEditor = Boolean(selectedNote || creating);

  return (
    <div className="h-[calc(100dvh-52px-64px)] lg:h-dvh flex overflow-hidden">
      {/* Notes list column */}
      <aside
        className={`${
          hasEditor ? 'hidden md:flex' : 'flex'
        } w-full md:w-80 shrink-0 flex-col border-r border-neutral-200 dark:border-[#1E242C] bg-white dark:bg-[#0F1318]`}
      >
        <div className="p-4 border-b border-neutral-200 dark:border-[#1E242C] space-y-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold text-neutral-900 dark:text-[#F0F2F5]">Notes</h1>
            <button
              type="button"
              onClick={startNewNote}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New</span>
            </button>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notes..."
              className="w-full min-h-[38px] pl-9 pr-3 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-transparent"
            />
          </div>
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            aria-label="Filter notes by subject"
            className="w-full min-h-[36px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#14181F]"
          >
            <option value="All">All subjects</option>
            {folders.map((f) => (
              <option key={f.id} value={f.name}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-neutral-100 dark:divide-[#1A2028]">
          {notes.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-500">
              No notes yet. Write one or save an AI response directly to Notes.
            </div>
          ) : (
            notes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => openNote(n)}
                className={`w-full text-left px-4 py-3.5 hover:bg-neutral-50 dark:hover:bg-[#151A21] transition-colors ${
                  selectedNote?.id === n.id ? 'bg-neutral-100/80 dark:bg-[#171D25]' : ''
                }`}
              >
                <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC] truncate">{n.title}</div>
                <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400 truncate">
                  {n.subject} · {formatRelativeDate(n.updatedAt)}
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* Editor / Preview pane */}
      <div className={`${hasEditor ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 bg-[#FAFAFA] dark:bg-[#0B0D10]`}>
        {hasEditor ? (
          <>
            <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-[#1E242C] flex items-center justify-between gap-2 bg-white dark:bg-[#0E1116] shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNote(null);
                    setCreating(false);
                  }}
                  className="md:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-neutral-200 dark:border-[#242B35]"
                  aria-label="Back to notes list"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#171C23]">
                  <button
                    type="button"
                    onClick={() => setViewMode('edit')}
                    className={`min-h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md ${
                      viewMode === 'edit' ? 'bg-white dark:bg-[#232A34] text-neutral-900 dark:text-white shadow-sm' : 'text-neutral-500'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('preview')}
                    className={`min-h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md ${
                      viewMode === 'preview' ? 'bg-white dark:bg-[#232A34] text-neutral-900 dark:text-white shadow-sm' : 'text-neutral-500'
                    }`}
                  >
                    <Eye className="w-3 h-3" />
                    <span>Preview</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {selectedNote && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(selectedNote)}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-red-600"
                    aria-label="Delete note"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
              <div className="max-w-3xl mx-auto space-y-4">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder="Note title"
                  className="w-full text-xl sm:text-2xl font-semibold bg-transparent text-neutral-900 dark:text-[#F0F2F5] focus:outline-none font-display"
                />

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pb-4 border-b border-neutral-200 dark:border-[#1E242C]">
                  <select
                    value={subjectDraft}
                    onChange={(e) => setSubjectDraft(e.target.value)}
                    className="min-h-[36px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#13171D]"
                  >
                    {folders.map((f) => (
                      <option key={f.id} value={f.name}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={workspaceDraft}
                    onChange={(e) => setWorkspaceDraft(e.target.value)}
                    className="min-h-[36px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#13171D]"
                  >
                    <option value="">No workspace</option>
                    {workspaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.title}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={tagsDraft}
                    onChange={(e) => setTagsDraft(e.target.value)}
                    placeholder="Tags (comma-separated)"
                    className="min-h-[36px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#13171D]"
                  />
                </div>

                {selectedNote?.sourceDocumentId && (
                  <button
                    type="button"
                    onClick={() => onOpenDocument(selectedNote.sourceDocumentId!)}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>
                      Linked source: {selectedNote.sourceDocumentName || 'Document'}
                      {selectedNote.sourcePage ? ` (p. ${selectedNote.sourcePage})` : ''}
                    </span>
                  </button>
                )}

                {viewMode === 'edit' ? (
                  <textarea
                    value={contentDraft}
                    onChange={(e) => setContentDraft(e.target.value)}
                    placeholder="Write in Markdown. Use $...$ or $$...$$ for LaTeX equations and ```lang for code blocks..."
                    className="w-full min-h-[55vh] text-sm leading-relaxed font-mono bg-transparent text-neutral-800 dark:text-[#E6E8EC] focus:outline-none resize-none"
                  />
                ) : contentDraft.trim() ? (
                  <MarkdownRenderer content={contentDraft} />
                ) : (
                  <p className="text-sm text-neutral-500 py-8">Nothing to preview yet. Switch to Edit to write.</p>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
              Select a note or create a new one
            </p>
            <p className="mt-1 text-xs text-neutral-500">
              Supports Markdown, KaTeX equations, code blocks, and document source links.
            </p>
            <button
              type="button"
              onClick={startNewNote}
              className="mt-4 min-h-[40px] px-4 text-sm font-medium rounded-lg bg-blue-600 text-white"
            >
              Create Note
            </button>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete note"
        description={`Delete "${deleteTarget?.title}" permanently?`}
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
