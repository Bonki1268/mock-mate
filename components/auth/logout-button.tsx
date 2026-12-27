'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useSwitchUser } from '@/components/auth/use-switch-user';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { settleWrites, useUnsavedWrites } from '@/lib/latest-write';
import { clearCopies } from '@/lib/own-copies';

// 登出前等最後的草稿存完；再久就讓使用者自己決定。
const SAVE_LIMIT_MS = 10_000;

export function LogoutButton({ className }: { className?: string }) {
  const switchUser = useSwitchUser();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const unsaved = useUnsavedWrites();
  const logout = useMutation({
    mutationFn: async ({ force }: { force: boolean }) => {
      if (!force && !(await settleWrites(SAVE_LIMIT_MS))) return false;
      await api('/api/auth/logout');
      return true;
    },
    onSuccess: (done) => {
      if (!done) return setAsking(true);
      clearCopies();
      switchUser('/login');
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <>
      <Button
        variant="text"
        className={cn('min-h-11 min-w-11 px-3', className)}
        loading={logout.isPending}
        onClick={() => logout.mutate({ force: false })}
      >
        <LogOut className="size-4" aria-hidden />
        {logout.isPending && unsaved ? '正在儲存…' : '登出'}
      </Button>
      <ConfirmDialog
        open={asking}
        title="還有內容沒有存好"
        description="你最後輸入的內容還沒有存到系統，現在登出就會遺失。可以先按「取消」，回到原本的頁面確認，稍後再登出。"
        confirmLabel="仍要登出"
        danger
        loading={logout.isPending}
        onConfirm={() => logout.mutate({ force: true })}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
