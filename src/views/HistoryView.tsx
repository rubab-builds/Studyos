import { useCallback, useEffect, useState } from 'react';
import { BookOpen, FileText, Layers, MessageSquare, Search, Trash2 } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { api, formatRelativeDate } from '../lib/api.ts';
import type { HistoryEvent } from '../types.ts';

interface HistoryViewProps {
  onOpenDocument: (docId: string) => void;
  onOpenConversation: (convId: string) => void;
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'ai_query', label: 'AI Sessions' },
  { id: 'document_opened', label: 'Documents' },
  { id: 'note_created', label: 'Notes' },
  { id: 'quiz_attempt', label: 'Quizzes' },
];

export function HistoryView({ onOpenDocument, onOpenConversation, onNotify }: HistoryViewProps) {
  const [items, setItems] = useState<HistoryEvent[]>([]);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api.listHistory({ q: query || undefined, type: typeFilter });
      setItems(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load study history.', 'error');
    }
  }, [query, typeFilter, onNotify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleOpen = (item: HistoryEvent) => {
    if (item.targetType === 'document' && item.targetId) {
      onOpenDocument(item.targetId);
    } else if (item.targetType === 'conversation' && item.targetId) {
      onOpenConversation(item.targetId);
    }
  };

  const handleClearAll = async () => {
    await api.clearHistory();
    setConfirmClear(false);
    await refresh();
    onNotify('Study history cleared.', 'default');
  };

  const renderIcon = (eventType: string) => {
    if (eventType === 'ai_query') return <MessageSquare className="w-4 h-4 text-neutral-400 shrink-0" />;
    if (eventType.startsWith('document')) return <FileText className="w-4 h-4 text-neutral-400 shrink-0" />;
    if (eventType === 'note_created') return <BookOpen className="w-4 h-4 text-neutral-400 shrink-0" />;
    return <Layers className="w-4 h-4 text-neutral-400 shrink-0" />;
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-[#F0F2F5]">
            Study History
          </h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Quickly revisit recent conversations, opened documents, generated notes, and quiz attempts.
          </p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="min-h-[40px] px-3.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C] text-neutral-700 dark:text-neutral-300 hover:text-red-600"
          >
            Clear History
          </button>
        )}
      </header>

      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search study history"
            className="w-full min-h-[42px] pl-10 pr-4 text-sm rounded-lg border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A]"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setTypeFilter(f.id)}
              className={`min-h-[34px] px-3 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
                typeFilter === f.id
                  ? 'bg-neutral-900 text-white dark:bg-[#E6E8EC] dark:text-[#0B0D10]'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#181D24]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="py-16 text-center rounded-xl border border-dashed border-neutral-300 dark:border-[#262D37] text-sm text-neutral-500">
          No recorded history matches this filter.
        </div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-[#1E242C] border-t border-b border-neutral-200 dark:border-[#1E242C]">
          {items.map((item) => (
            <div key={item.id} className="py-3 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => handleOpen(item)}
                className="flex items-center gap-3 min-w-0 flex-1 text-left min-h-[44px]"
              >
                {renderIcon(item.eventType)}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC] truncate">{item.title}</div>
                  <div className="text-xs text-neutral-500 truncate">
                    {item.subtitle ? `${item.subtitle} · ` : ''}
                    {formatRelativeDate(item.createdAt)}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteHistoryItem(item.id);
                  refresh();
                }}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-neutral-400 hover:text-red-600"
                aria-label="Remove history entry"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <ConfirmModal
        open={confirmClear}
        title="Clear study history"
        description="Remove all activity history entries? Your documents, notes, conversations, and flashcards will remain intact."
        confirmLabel="Clear History"
        destructive
        onConfirm={handleClearAll}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
