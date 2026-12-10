'use client';

import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';

/** 窄螢幕（< 1024 px）的選單按鈕：點開後從左側滑出同一份後台選單，點選單連結、按 Esc 或點背景就關閉。 */
export function AdminMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-control hover:bg-white/15 lg:hidden"
        aria-label="開啟選單"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Menu className="size-6" aria-hidden />
      </button>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} aria-hidden />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-surface text-ink shadow-overlay">
            <div className="flex h-14 shrink-0 items-center justify-between bg-primary px-4 text-white">
              <span className="font-bold">選單</span>
              <button
                type="button"
                className="flex size-11 items-center justify-center rounded-control hover:bg-white/15"
                aria-label="關閉選單"
                onClick={() => setOpen(false)}
              >
                <X className="size-6" aria-hidden />
              </button>
            </div>
            {/* 點到選單裡的連結就關閉 */}
            <div onClick={(e) => (e.target as Element).closest('a') && setOpen(false)}>
              {children}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
