'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';

function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes} 分鐘` : `${minutes} 分 ${rest} 秒`;
}

export function StartInterview({
  positionId,
  name,
  categoryName,
  description,
  questionCount,
  timeLimitSeconds,
}: {
  positionId: string;
  name: string;
  categoryName: string;
  description: string;
  questionCount: number;
  timeLimitSeconds: number;
}) {
  const router = useRouter();
  const start = useMutation({
    mutationFn: () => api<{ id: string }>('/api/interviews', { body: { positionId } }),
    onSuccess: ({ id }) => router.push(`/interviews/${id}`),
  });
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <p className="text-caption text-ink-soft">{categoryName}</p>
        <h1 className="text-title font-semibold">{name}</h1>
      </div>
      <p className="whitespace-pre-wrap text-ink-soft">{description}</p>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2">
        <dt className="text-ink-soft">題數</dt>
        <dd>共 {questionCount} 題</dd>
        <dt className="text-ink-soft">每題時間</dt>
        <dd>{formatSeconds(timeLimitSeconds)}，時間到會自動送出</dd>
      </dl>
      <Alert variant="info">
        <CardTitle className="text-body">作答前請注意</CardTitle>
        <ul className="mt-1 list-disc pl-5">
          <li>請不要在回答中填寫真實姓名、住址等個人資料。</li>
          <li>送出的題目不能回頭修改，倒數以系統時間為準，重新整理頁面不會重新計時。</li>
          <li>中途離開時倒數照走，可以從首頁或「我的紀錄」繼續作答。</li>
        </ul>
      </Alert>
      {start.error && <Alert variant="error">{start.error.message}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button audience="student" loading={start.isPending} onClick={() => start.mutate()}>
          開始面試
        </Button>
        <Button asChild variant="secondary" audience="student">
          <Link href="/home">返回</Link>
        </Button>
      </div>
    </Card>
  );
}
