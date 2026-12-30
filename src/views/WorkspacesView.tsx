import React, { useCallback, useEffect, useState } from 'react';
import { FolderKanban, MessageSquare, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { api, formatRelativeDate } from '../lib/api.ts';
import type { BookmarkItem, FolderItem, Workspace } from '../types.ts';

interface WorkspacesViewProps {
  onStartWorkspaceChat: (workspaceId: string) => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

export function WorkspacesView({ onStartWorkspaceChat, onNotify }: WorkspacesViewProps) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('General Knowledge');
  const [description, setDescription] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Workspace | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [ws, fld, bmk] = await Promise.all([
        api.listWorkspaces(searchQuery || undefined),
        api.listFolders(),
        api.listBookmarks(),
      ]);
      setWorkspaces(ws);
      setFolders(fld);
      setBookmarks(bmk);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load workspaces.', 'error');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, onNotify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setSubject(folders[0]?.name || 'General Knowledge');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (ws: Workspace) => {
    setEditing(ws);
    setTitle(ws.title);
    setSubject(ws.subject);
    setDescription(ws.description);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      if (editing) {
        await api.updateWorkspace(editing.id, { title: title.trim(), subject, description: description.trim() });
        onNotify('Workspace updated.', 'success');
      } else {
        await api.createWorkspace({ title: title.trim(), subject, description: description.trim() });
        onNotify('Workspace created.', 'success');
      }
      setModalOpen(false);
      await refresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save workspace.', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteWorkspace(deleteTarget.id);
      setDeleteTarget(null);
      await refresh();
      onNotify('Workspace removed.', 'default');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete workspace.', 'error');
    }
  };

  const handleDeleteBookmark = async (id: string) => {
    await api.deleteBookmark(id);
    refresh();
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-8">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-[#F0F2F5]">
            Workspaces
          </h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Group courses, exams, or research topics with their own documents, notes, flashcards, and chats.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Workspace</span>
        </button>
      </header>

      <div className="relative">
        <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search workspaces by title or subject"
          className="w-full min-h-[44px] sm:min-h-[40px] pl-10 pr-4 text-sm rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A]"
        />
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="h-36 rounded-xl bg-neutral-100 dark:bg-[#15191F]" />
          ))}
        </div>
      ) : workspaces.length === 0 ? (
        <div className="py-16 text-center rounded-xl border border-dashed border-neutral-300 dark:border-[#262D37] px-4">
          <FolderKanban className="w-6 h-6 mx-auto text-neutral-400" />
          <p className="mt-3 text-sm font-medium text-neutral-800 dark:text-neutral-200">No workspaces yet</p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Create a workspace for a course, semester, or exam topic to focus AI retrieval.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {workspaces.map((ws) => (
            <div
              key={ws.id}
              className="p-5 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A] flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-neutral-500 dark:text-neutral-400">
                      {ws.subject} · Updated {formatRelativeDate(ws.updatedAt)}
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-neutral-900 dark:text-[#F0F2F5] truncate">
                      {ws.title}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(ws)}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-[#1B2028]"
                      aria-label="Edit workspace"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(ws)}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-neutral-500 hover:text-red-600 hover:bg-neutral-100 dark:hover:bg-[#1B2028]"
                      aria-label="Delete workspace"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {ws.description && (
                  <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400 line-clamp-2">
                    {ws.description}
                  </p>
                )}
              </div>

              <div className="space-y-3 pt-3 border-t border-neutral-100 dark:border-[#1E242C]">
                <div className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                  {ws.counts.documents} docs · {ws.counts.notes} notes · {ws.counts.conversations} chats ·{' '}
                  {ws.counts.flashcards} cards
                </div>
                <button
                  type="button"
                  onClick={() => onStartWorkspaceChat(ws.id)}
                  className="min-h-[40px] inline-flex items-center gap-2 px-3.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C] text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#191F27]"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Start AI chat in workspace</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bookmarks section */}
      {bookmarks.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-[#E6E8EC]">Saved bookmarks</h2>
          <div className="divide-y divide-neutral-200 dark:divide-[#1E242C] border-t border-b border-neutral-200 dark:border-[#1E242C]">
            {bookmarks.map((b) => (
              <div key={b.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm text-neutral-900 dark:text-[#E6E8EC] truncate">{b.label}</div>
                  <div className="text-xs text-neutral-500 capitalize">
                    {b.targetType} · {formatRelativeDate(b.createdAt)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteBookmark(b.id)}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-neutral-400 hover:text-red-600"
                  aria-label="Remove bookmark"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl bg-white dark:bg-[#12161C] border border-neutral-200 dark:border-[#242B35] p-6 pb-safe sm:pb-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{editing ? 'Edit workspace' : 'New workspace'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Title</label>
              <input
                required
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Organic Chemistry II"
                className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Subject</label>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#151A21]"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.name}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Description</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Exam scope, goals, or key topics..."
                className="w-full p-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent resize-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[42px] px-4 text-sm rounded-lg border border-neutral-200 dark:border-[#2A313C]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-4 text-sm font-medium rounded-lg bg-blue-600 text-white"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete workspace"
        description={`Delete "${deleteTarget?.title}"? Documents, notes, and conversations will remain in your library and be unlinked from this workspace.`}
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
