'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

/**
 * 表單有未儲存的修改時，離開前先詢問（docs/03 §6）。
 * 關閉或重新整理分頁交給瀏覽器的提示；站內連結（選單、分頁、返回清單）攔下來用確認對話框。
 * 回傳的 dialog 要放在表單所在的畫面裡。瀏覽器的「上一頁」按鈕不在攔截範圍內。
 */
export function useUnsavedWarning(dirty: boolean) {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const anchor = (e.target as Element | null)?.closest?.('a[href]');
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.target === '_blank' ||
        anchor.hasAttribute('download')
      ) {
        return;
      }
      const url = new URL(anchor.href);
      const here = window.location;
      if (url.origin !== here.origin || url.pathname + url.search === here.pathname + here.search)
        return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(url.pathname + url.search);
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  const dialog = (
    <ConfirmDialog
      open={target !== null}
      title="離開這個頁面？"
      description="你有還沒儲存的修改，離開後這些修改會消失。"
      confirmLabel="離開並放棄修改"
      danger
      onCancel={() => setTarget(null)}
      onConfirm={() => {
        const to = target;
        setTarget(null);
        if (to) router.push(to);
      }}
    />
  );
  return dialog;
}
