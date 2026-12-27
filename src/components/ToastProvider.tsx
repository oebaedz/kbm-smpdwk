import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export type ToastType = 'ok' | 'err' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  type: ToastType;
  title?: string;
  message: string;
  duration?: number;
  action?: ToastAction;
}

interface ToastItem extends ToastOptions {
  id: string;
}

interface ToastContextValue {
  showToast: (opts: ToastOptions) => void;
  toastSuccess: (message: string, title?: string, action?: ToastAction) => void;
  toastError: (err: unknown, fallback?: string) => void;
  toastInfo: (message: string, title?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const scheduleDismiss = useCallback(
    (id: string, duration: number) => {
      const existing = timersRef.current.get(id);
      if (existing !== undefined) {
        window.clearTimeout(existing);
      }
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, duration);
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  const showToast = useCallback(
    (opts: ToastOptions) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const duration = opts.duration ?? (opts.type === 'err' ? 6000 : 4200);

      setToasts((prev) => {
        const next = [...prev, { ...opts, id }];
        if (next.length > 4) {
          const removed = next.shift();
          if (removed) {
            const oldTimer = timersRef.current.get(removed.id);
            if (oldTimer !== undefined) {
              window.clearTimeout(oldTimer);
              timersRef.current.delete(removed.id);
            }
          }
        }
        return next;
      });

      scheduleDismiss(id, duration);
    },
    [scheduleDismiss]
  );

  const toastSuccess = useCallback(
    (message: string, title = 'Berhasil', action?: ToastAction) => {
      showToast({
        type: 'ok',
        title,
        message,
        action,
        duration: action ? 6500 : 4200,
      });
    },
    [showToast]
  );

  const toastError = useCallback(
    (err: unknown, fallback = 'Terjadi kesalahan.') => {
      const message =
        typeof err === 'string'
          ? err
          : err instanceof Error && err.message
          ? err.message
          : fallback;
      showToast({ type: 'err', title: 'Gagal', message });
    },
    [showToast]
  );

  const toastInfo = useCallback(
    (message: string, title = 'Informasi') => {
      showToast({ type: 'info', title, message });
    },
    [showToast]
  );

  const value = useMemo(
    () => ({ showToast, toastSuccess, toastError, toastInfo }),
    [showToast, toastSuccess, toastError, toastInfo]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}

      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed top-[calc(3.75rem+env(safe-area-inset-top))] md:top-20 right-3 left-3 sm:left-auto sm:w-[380px] z-[70] flex flex-col gap-2"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const isOk = t.type === 'ok';
            const isErr = t.type === 'err';
            const borderCls = isOk
              ? 'border-emerald-200'
              : isErr
              ? 'border-rose-200'
              : 'border-teal-200';
            const iconWrapCls = isOk
              ? 'bg-emerald-50 text-emerald-700'
              : isErr
              ? 'bg-rose-50 text-rose-700'
              : 'bg-teal-50 text-teal-700';
            const titleCls = isOk
              ? 'text-emerald-900'
              : isErr
              ? 'text-rose-900'
              : 'text-teal-950';

            return (
              <motion.div
                key={t.id}
                role={isErr ? 'alert' : 'status'}
                initial={{ opacity: 0, y: -10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                onMouseEnter={() => {
                  const timer = timersRef.current.get(t.id);
                  if (timer !== undefined) {
                    window.clearTimeout(timer);
                    timersRef.current.delete(t.id);
                  }
                }}
                onMouseLeave={() => {
                  scheduleDismiss(t.id, t.type === 'err' ? 4500 : 3000);
                }}
                className={`pointer-events-auto flex items-start gap-3 rounded-2xl border bg-white p-3.5 shadow-lg shadow-slate-900/10 ${borderCls}`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${iconWrapCls}`}
                >
                  {isOk ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : isErr ? (
                    <AlertCircle className="w-4 h-4" />
                  ) : (
                    <Info className="w-4 h-4" />
                  )}
                </div>

                <div className="min-w-0 flex-1 pt-0.5">
                  {t.title && (
                    <p className={`text-xs font-semibold ${titleCls}`}>{t.title}</p>
                  )}
                  <p className="text-xs sm:text-[13px] text-slate-700 leading-snug break-words mt-0.5">
                    {t.message}
                  </p>
                  {t.action && (
                    <button
                      type="button"
                      onClick={() => {
                        const cb = t.action!.onClick;
                        dismissToast(t.id);
                        cb();
                      }}
                      className="mt-2 inline-flex items-center rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors min-h-[34px]"
                    >
                      {t.action.label}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  className="shrink-0 rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center"
                  aria-label="Tutup notifikasi"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
