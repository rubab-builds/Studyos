import { X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'error' | 'success';
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (!toasts.length) return null;

  return (
    <div
      className="fixed bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 lg:left-auto lg:right-5 lg:translate-x-0 z-50 flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-lg border text-sm shadow-sm transition-opacity ${
            t.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950/90 dark:border-red-900 dark:text-red-100'
              : t.tone === 'success'
                ? 'bg-white border-neutral-200 text-neutral-900 dark:bg-[#15191F] dark:border-[#2A313C] dark:text-[#E6E8EC]'
                : 'bg-white border-neutral-200 text-neutral-900 dark:bg-[#15191F] dark:border-[#2A313C] dark:text-[#E6E8EC]'
          }`}
        >
          <span className="leading-snug">{t.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="p-1 text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
