import { Check, Info, TriangleAlert, X } from 'lucide-react';
import type { ManagerEvent } from '../services/bluetooth/BluetoothManager';

export type ToastEntry = ManagerEvent & { id: number };

interface ToastsProps {
  toasts: ToastEntry[];
  onDismiss: (id: number) => void;
}

const ICONS: Record<ToastEntry['type'], typeof Check> = {
  error: TriangleAlert,
  success: Check,
  info: Info,
};

const STYLES: Record<ToastEntry['type'], string> = {
  error: 'border-rose-400/30 text-rose-100',
  success: 'border-sky-400/35 text-sky-50',
  info: 'border-white/10 text-white',
};

const ICON_STYLES: Record<ToastEntry['type'], string> = {
  error: 'bg-rose-500/20 text-rose-300',
  success: 'bg-sky-400/20 text-sky-300',
  info: 'bg-sky-400/15 text-sky-300',
};

/** Top-anchored auto-stacking notification host — dark glass pills. */
export function Toasts({ toasts, onDismiss }: ToastsProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top))] z-50 flex flex-col items-center gap-2 px-4">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.type];
        return (
          <div
            key={toast.id}
            className={`animate-toast-in pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border bg-[#0b1828]/95 px-3.5 py-2.5 shadow-[0_18px_40px_-16px_rgb(0_0_0/0.8)] backdrop-blur-xl ${STYLES[toast.type]}`}
          >
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${ICON_STYLES[toast.type]}`}>
              <Icon className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <p className="flex-1 text-[12.5px] leading-snug font-medium">{toast.message}</p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="shrink-0 rounded-full p-1 text-white/50 transition hover:bg-white/5 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
