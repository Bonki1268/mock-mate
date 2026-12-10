'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Download, DatabaseBackup } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { BackupView } from '@/server/services/backup';

const OFFSITE_LABEL = {
  ok: '成功',
  failed: '失敗',
  pending: '未執行',
  not_configured: '未設定',
} as const;

const mb = (bytes: number | null) =>
  bytes === null ? '—' : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

export function BackupPanel({
  backups,
}: {
  backups: (Omit<BackupView, 'startedAt' | 'finishedAt'> & {
    startedAt: string;
    finishedAt: string | null;
  })[];
}) {
  const router = useRouter();
  const toast = useToast();
  const running = backups.some((b) => b.status === 'running');

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [running, router]);

  const start = useMutation({
    mutationFn: () => api('/api/admin/backups'),
    onSuccess: () => {
      toast.success('已開始備份，完成後會出現在下面的清單。');
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>備份</CardTitle>
        <Button loading={start.isPending} disabled={running} onClick={() => start.mutate()}>
          <DatabaseBackup className="size-4" aria-hidden />
          {running ? '備份進行中…' : '立即備份'}
        </Button>
      </div>
      <p className="text-caption text-ink-soft">
        每天凌晨 3 點（台北時間）自動備份。還原資料庫由工程師處理，這裡只能觸發與下載備份檔。
      </p>
      {backups.length === 0 ? (
        <EmptyState message="還沒有備份紀錄。" action={null} />
      ) : (
        <Table aria-label="備份清單">
          <thead>
            <tr>
              <Th>開始時間</Th>
              <Th>類型</Th>
              <Th>本機</Th>
              <Th>異地</Th>
              <Th className="text-right">大小</Th>
              <Th className="text-right">下載</Th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id}>
                <Td className="tabular">{formatDateTime(b.startedAt)}</Td>
                <Td>{b.type === 'auto' ? '每日' : '手動'}</Td>
                <Td>
                  {b.status === 'running'
                    ? '進行中'
                    : b.localDeleted
                      ? '已輪替刪除'
                      : b.sizeBytes !== null
                        ? '成功'
                        : '失敗'}
                  {b.errorMessage && (
                    <span className="block text-caption text-danger">{b.errorMessage}</span>
                  )}
                </Td>
                <Td>{OFFSITE_LABEL[b.offsiteStatus]}</Td>
                <Td className="tabular text-right">{mb(b.sizeBytes)}</Td>
                <Td className="text-right">
                  {b.downloadable ? (
                    <a
                      href={`/api/admin/backups/${b.id}/download`}
                      aria-label={`下載 ${b.fileName}`}
                      className="inline-flex min-h-10 items-center gap-1 text-primary underline"
                    >
                      <Download className="size-4" aria-hidden />
                      下載
                    </a>
                  ) : (
                    '—'
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {start.error && <Alert variant="error">{start.error.message}</Alert>}
    </Card>
  );
}
