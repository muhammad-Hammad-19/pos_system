import { X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { cn } from '@/lib/utils';

export function ToastBanner() {
  const toast = useAppStore((s) => s.toast);
  const clearToast = useAppStore((s) => s.clearToast);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'fixed bottom-6 end-6 z-50 flex max-w-[360px] items-center gap-3 rounded-[7px] px-4 py-3 text-[13px] text-white shadow-[0_4px_20px_rgba(0,0,0,0.16)]',
        toast.tone === 'error'
          ? 'bg-danger'
          : toast.tone === 'success'
            ? 'bg-success'
            : 'bg-navy',
      )}
    >
      <span className="flex-1 leading-snug">{toast.text}</span>
      <button
        type="button"
        onClick={clearToast}
        aria-label="Dismiss"
        className="rounded p-0.5 text-white/80 hover:bg-white/10 hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
