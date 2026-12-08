'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, Td, Th } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';

export type VersionField = { label: string; value: string };
export type VersionEntry = {
  id: string;
  versionNo: number;
  isCurrent: boolean;
  createdAt: string;
  createdBy: string | null;
  /** 每個版本的欄位名稱與順序一致，比對時逐欄比較。 */
  fields: VersionField[];
};

type Props = {
  versions: VersionEntry[];
  /** 還原用 POST 這個路徑，內容為 { versionId, ...restoreBody }。 */
  restorePath: string;
  restoreBody: Record<string, unknown>;
  /** 沒有還原權限時（例如已不是本系的職位）不顯示還原按鈕。 */
  canRestore?: boolean;
  /** 還原確認對話框說明後果。 */
  consequence: string;
  emptyMessage: string;
};

/** 版本紀錄（JOB-05、ADM-06）：新舊版本左右並排，有變更的欄位標示出來，可一鍵還原。 */
export function VersionHistory({
  versions,
  restorePath,
  restoreBody,
  canRestore = true,
  consequence,
  emptyMessage,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const current = versions.find((v) => v.isCurrent);
  const [comparing, setComparing] = useState<VersionEntry | null>(null);
  const [restoring, setRestoring] = useState<VersionEntry | null>(null);

  const restore = useMutation({
    mutationFn: (v: VersionEntry) =>
      api(restorePath, { body: { versionId: v.id, ...restoreBody } }),
    onSuccess: (_d, v) => {
      setRestoring(null);
      setComparing(null);
      toast.success(`已還原成第 ${v.versionNo} 版的內容，並存成新的版本。`);
      router.refresh();
    },
  });

  if (versions.length === 0) return <EmptyState message={emptyMessage} action={null} />;

  return (
    <div className="flex flex-col gap-6">
      <Table>
        <thead>
          <tr>
            <Th>版本</Th>
            <Th>儲存時間</Th>
            <Th>儲存者</Th>
            <Th className="text-right">操作</Th>
          </tr>
        </thead>
        <tbody>
          {versions.map((v) => (
            <tr key={v.id} className={cn(comparing?.id === v.id && 'bg-primary-soft')}>
              <Td className="tabular font-medium">
                第 {v.versionNo} 版
                {v.isCurrent && (
                  <span className="ml-2 rounded-control bg-primary-soft px-2 py-0.5 text-caption text-primary">
                    目前版本
                  </span>
                )}
              </Td>
              <Td className="tabular">{formatDateTime(v.createdAt)}</Td>
              <Td className="break-all">{v.createdBy ?? '—'}</Td>
              <Td className="text-right">
                {!v.isCurrent && (
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="text"
                      aria-label={`比對第 ${v.versionNo} 版`}
                      onClick={() => setComparing(v)}
                    >
                      比對
                    </Button>
                    {canRestore && (
                      <Button
                        variant="secondary"
                        aria-label={`還原第 ${v.versionNo} 版`}
                        onClick={() => {
                          restore.reset();
                          setRestoring(v);
                        }}
                      >
                        還原此版本
                      </Button>
                    )}
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>

      {comparing && current && (
        <section aria-label="版本比對" className="flex flex-col gap-3">
          <h3 className="text-section font-semibold">
            第 {comparing.versionNo} 版與目前版本（第 {current.versionNo} 版）的差異
          </h3>
          <Diff older={comparing} newer={current} />
        </section>
      )}

      <ConfirmDialog
        open={restoring !== null}
        title={`還原第 ${restoring?.versionNo} 版`}
        description={consequence}
        confirmLabel="還原此版本"
        loading={restore.isPending}
        onCancel={() => setRestoring(null)}
        onConfirm={() => restoring && restore.mutate(restoring)}
      >
        {restore.error && (
          <Alert variant="error" className="mt-3">
            {restore.error.message}
          </Alert>
        )}
      </ConfirmDialog>
    </div>
  );
}

function Diff({ older, newer }: { older: VersionEntry; newer: VersionEntry }) {
  const rows = older.fields.map((f, i) => ({
    label: f.label,
    before: f.value,
    after: newer.fields[i]?.value ?? '',
  }));
  const changed = rows.filter((r) => r.before !== r.after).length;
  return (
    <>
      <p className="text-ink-soft">
        {changed === 0
          ? '兩個版本的內容完全相同。'
          : `共有 ${changed} 個欄位不同，底色與「有變更」標示的就是差異。`}
      </p>
      <Table>
        <thead>
          <tr>
            <Th>欄位</Th>
            <Th>第 {older.versionNo} 版（舊）</Th>
            <Th>第 {newer.versionNo} 版（目前）</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isChanged = r.before !== r.after;
            return (
              <tr key={r.label} data-changed={isChanged || undefined}>
                <Td className="w-32 align-top font-medium">
                  {r.label}
                  {isChanged && (
                    <span className="mt-1 block text-caption text-warning">有變更</span>
                  )}
                </Td>
                <Td className={cn('whitespace-pre-wrap align-top', isChanged && 'bg-warning/10')}>
                  {r.before || '（空白）'}
                </Td>
                <Td className={cn('whitespace-pre-wrap align-top', isChanged && 'bg-warning/10')}>
                  {r.after || '（空白）'}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </>
  );
}
