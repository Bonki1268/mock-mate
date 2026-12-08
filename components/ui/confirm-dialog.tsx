'use client';

import { useEffect, useId, useRef } from 'react';
import { Button } from '@/components/ui/button';

/**
 * 二次確認對話框（docs/03 §6）：標題直接寫出動作，內文說明後果。
 * 用原生 <dialog>，焦點限制在對話框內，按 Esc 等同取消。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  danger,
  loading,
  confirmDisabled,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
  /** 這個動作現在不能執行時（例如說明了原因的拒絕對話框）鎖住確認按鈕。 */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!loading) onCancel();
      }}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-32px)] max-w-md rounded-card border border-line bg-surface p-6 text-ink shadow-overlay backdrop:bg-ink/40"
    >
      {open && (
        <>
          <h2 id={titleId} className="text-section font-semibold">
            {title}
          </h2>
          <div className="mt-2 text-ink-soft">{description}</div>
          {children}
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={onCancel} disabled={loading}>
              取消
            </Button>
            <Button
              variant={danger ? 'danger' : 'primary'}
              onClick={onConfirm}
              loading={loading}
              disabled={confirmDisabled}
            >
              {confirmLabel}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
