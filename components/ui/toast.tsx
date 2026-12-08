'use client';

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';

type Toast = { id: number; kind: 'success' | 'error'; message: string };
type ToastApi = { success: (message: string) => void; error: (message: string) => void };

const ToastContext = createContext<ToastApi | null>(null);

/** 成功訊息 3 秒後消失；錯誤訊息需手動關閉（Design Brief §4）。 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((t) => t.id !== id)),
    [],
  );
  const push = useCallback(
    (kind: Toast['kind'], message: string) => {
      const id = Date.now() + Math.random();
      setToasts((all) => [...all, { id, kind, message }]);
      if (kind === 'success') setTimeout(() => dismiss(id), 3000);
    },
    [dismiss],
  );
  const api = useMemo<ToastApi>(
    () => ({ success: (m) => push('success', m), error: (m) => push('error', m) }),
    [push],
  );
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="relative shadow-overlay">
            <Alert variant={t.kind} className="bg-surface pr-12">
              {t.message}
            </Alert>
            {t.kind === 'error' && (
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="關閉訊息"
                className="absolute right-1 top-1 flex size-11 items-center justify-center rounded-control text-ink-soft hover:bg-canvas"
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast 必須放在 ToastProvider 內');
  return ctx;
}
