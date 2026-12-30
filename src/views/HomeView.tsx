import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, FileText, FolderOpen, MessageSquare, Plus, Upload } from 'lucide-react';
import { api, formatRelativeDate } from '../lib/api.ts';
import type { NavSection, OverviewData, StudyMode } from '../types.ts';

interface HomeViewProps {
  activeProviderLabel: string;
  isLocalEngine: boolean;
  onNavigate: (section: NavSection) => void;
  onOpenDocument: (docId: string) => void;
  onOpenConversation: (convId: string) => void;
  onStartMode: (mode: StudyMode) => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

const STUDY_MODE_SHORTCUTS: Array<{ id: StudyMode; label: string; desc: string }> = [
  { id: 'learn', label: 'Learn Mode', desc: 'Progressive concept walkthroughs by level.' },
  { id: 'problem_solver', label: 'Problem Solver', desc: 'Step-by-step math, physics, and CS derivations.' },
  { id: 'quick_revision', label: 'Quick Revision', desc: 'Concise high-yield recall summaries.' },
  { id: 'exam_prep', label: 'Exam Prep', desc: 'Practice questions, rubrics, and explanations.' },
  { id: 'research', label: 'Research Mode', desc: 'Cross-document comparisons with citations.' },
  { id: 'deep_study', label: 'Deep Study', desc: 'Thorough analysis linking source concepts.' },
];

export function HomeView({
  activeProviderLabel,
  isLocalEngine,
  onNavigate,
  onOpenDocument,
  onOpenConversation,
  onStartMode,
  onNotify,
}: HomeViewProps) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .overview()
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'Could not load overview.', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onNotify]);

  const counts = data?.counts ?? {
    documents: 0,
    notes: 0,
    flashcards: 0,
    dueFlashcards: 0,
    workspaces: 0,
    conversations: 0,
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-10">
      {/* Opening block */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-neutral-200 dark:border-[#1E242C] pb-6">
        <div className="space-y-1.5">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Active engine: {activeProviderLabel} · {isLocalEngine ? 'Local inference' : 'Cloud API'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-neutral-900 dark:text-[#F0F2F5]">
            Personal study workspace
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 max-w-xl">
            Organize academic documents, ask source-cited questions, solve problems step by step, and revise notes and flashcards in one place.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C] bg-white dark:bg-[#13171C] text-neutral-800 dark:text-[#E6E8EC] hover:bg-neutral-50 dark:hover:bg-[#1A1F26] transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Upload</span>
          </button>
          <button
            type="button"
            onClick={() => onStartMode('general')}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New Chat</span>
          </button>
        </div>
      </section>

      {/* Clean typographic summary row (no card boxes within boxes) */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-5">
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="text-left group py-2 border-b border-neutral-200 dark:border-[#1E242C] hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-[#F0F2F5]">
            {loading ? '—' : counts.documents}
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-800 dark:group-hover:text-neutral-200">
            Documents indexed
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('notes')}
          className="text-left group py-2 border-b border-neutral-200 dark:border-[#1E242C] hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-[#F0F2F5]">
            {loading ? '—' : counts.notes}
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-800 dark:group-hover:text-neutral-200">
            Study notes
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('flashcards')}
          className="text-left group py-2 border-b border-neutral-200 dark:border-[#1E242C] hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-[#F0F2F5]">
            {loading ? '—' : counts.dueFlashcards}
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-800 dark:group-hover:text-neutral-200">
            Flashcards to review
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('workspaces')}
          className="text-left group py-2 border-b border-neutral-200 dark:border-[#1E242C] hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors"
        >
          <div className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-[#F0F2F5]">
            {loading ? '—' : counts.workspaces}
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-800 dark:group-hover:text-neutral-200">
            Active workspaces
          </div>
        </button>
      </section>

      {/* Specialized study modes */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-[#E6E8EC]">Study modes</h2>
          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>Open assistant</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {STUDY_MODE_SHORTCUTS.map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => onStartMode(mode.id)}
              className="text-left p-4 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A] hover:border-neutral-300 dark:hover:border-[#323B47] transition-colors min-h-[76px]"
            >
              <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC]">{mode.label}</div>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">{mode.desc}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Recent activity columns */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Recent documents */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-neutral-900 dark:text-[#E6E8EC]">Recent documents</h2>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="text-xs text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white whitespace-nowrap"
            >
              View library
            </button>
          </div>
          {loading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-neutral-100 dark:bg-[#15191F]" />
              ))}
            </div>
          ) : data?.recentDocuments.length ? (
            <div className="divide-y divide-neutral-200 dark:divide-[#1E242C] border-t border-b border-neutral-200 dark:border-[#1E242C]">
              {data.recentDocuments.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => onOpenDocument(doc.id)}
                  className="w-full flex items-center gap-3 py-3 text-left hover:bg-neutral-50/80 dark:hover:bg-[#14181F] px-2 -mx-2 rounded-lg transition-colors min-h-[56px]"
                >
                  <FileText className="w-4 h-4 text-neutral-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC] truncate">
                      {doc.displayName}
                    </div>
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                      {doc.subject} · {doc.pageCount || 1} p. · {doc.status} · {formatRelativeDate(doc.updatedAt)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="py-8 border border-dashed border-neutral-300 dark:border-[#262D37] rounded-xl text-center px-4">
              <FolderOpen className="w-5 h-5 mx-auto text-neutral-400" />
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                No documents uploaded yet.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="mt-3 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline min-h-[36px]"
              >
                Upload your first PDF, DOCX, or slide deck
              </button>
            </div>
          )}
        </div>

        {/* Recent conversations */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-neutral-900 dark:text-[#E6E8EC]">Recent sessions</h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white whitespace-nowrap"
            >
              View history
            </button>
          </div>
          {loading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-neutral-100 dark:bg-[#15191F]" />
              ))}
            </div>
          ) : data?.recentConversations.length ? (
            <div className="divide-y divide-neutral-200 dark:divide-[#1E242C] border-t border-b border-neutral-200 dark:border-[#1E242C]">
              {data.recentConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onOpenConversation(conv.id)}
                  className="w-full flex items-center gap-3 py-3 text-left hover:bg-neutral-50/80 dark:hover:bg-[#14181F] px-2 -mx-2 rounded-lg transition-colors min-h-[56px]"
                >
                  <MessageSquare className="w-4 h-4 text-neutral-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC] truncate">
                      {conv.title}
                    </div>
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                      {conv.studyMode.replace('_', ' ')} · {conv.modelId || 'default'} · {formatRelativeDate(conv.updatedAt)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="py-8 border border-dashed border-neutral-300 dark:border-[#262D37] rounded-xl text-center px-4">
              <BookOpen className="w-5 h-5 mx-auto text-neutral-400" />
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                Start a conversation to ask questions or generate notes.
              </p>
              <button
                type="button"
                onClick={() => onStartMode('general')}
                className="mt-3 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline min-h-[36px]"
              >
                Open AI assistant
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
