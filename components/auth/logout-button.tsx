'use client';

import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';

export function LogoutButton({ className }: { className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const logout = useMutation({
    mutationFn: () => api('/api/auth/logout'),
    onSuccess: () => {
      router.replace('/login');
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Button
      variant="text"
      className={cn('min-h-11 min-w-11 px-3', className)}
      loading={logout.isPending}
      onClick={() => logout.mutate()}
    >
      <LogOut className="size-4" aria-hidden />
      登出
    </Button>
  );
}
