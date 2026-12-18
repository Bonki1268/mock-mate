import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { AdminInterviewStatus } from '@/components/admin/interview-status';
import { QuestionSourceBadge } from '@/components/admin/question-source-badge';
import { RescoreButton } from '@/components/admin/rescore-button';
import { ReviewPanel } from '@/components/admin/review-panel';
import { Card, CardTitle } from '@/components/ui/card';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { AppError } from '@/server/errors';
import { getAdminInterview } from '@/server/services/admin-interviews';

export const metadata: Metadata = { title: '面試詳情' };
export const dynamic = 'force-dynamic';

export default async function InterviewDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const i = await getAdminInterview(actor, (await params).id).catch((e) => {
    if (e instanceof AppError && e.code === 'not_found') notFound();
    throw e;
  });

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/interviews"
        className="inline-flex min-h-10 items-center gap-1 text-primary"
      >
        <ChevronLeft className="size-4" aria-hidden />
        回到面試紀錄
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="break-words text-title font-semibold">{i.positionName}</h1>
        {i.status === 'score_failed' && <RescoreButton id={i.id} />}
      </div>

      {i.reviewStatus !== 'none' && (
        <ReviewPanel
          id={i.id}
          reasons={i.flagReasons}
          reviewStatus={i.reviewStatus}
          reviewNote={i.reviewNote}
          excludedFromStats={i.excludedFromStats}
        />
      )}

      <Card className="flex flex-col gap-4">
        <CardTitle>基本資料</CardTitle>
        <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2">
          <dt className="text-ink-soft">狀態</dt>
          <dd>
            <AdminInterviewStatus status={i.status} />
          </dd>
          <dt className="text-ink-soft">學生</dt>
          <dd className="break-all">{i.studentEmail ?? '（帳號已刪除）'}</dd>
          <dt className="text-ink-soft">系所</dt>
          <dd>{i.departmentName ?? '—'}</dd>
          <dt className="text-ink-soft">職位版本</dt>
          <dd>第 {i.positionVersionNo} 版</dd>
          <dt className="text-ink-soft">評分設定</dt>
          <dd className="min-w-0 break-words">
            {i.schemeName}（第 {i.schemeVersionNo} 版）
          </dd>
          <dt className="text-ink-soft">開始時間</dt>
          <dd className="tabular">{formatDateTime(i.startedAt)}</dd>
          <dt className="text-ink-soft">完成時間</dt>
          <dd className="tabular">{i.finishedAt ? formatDateTime(i.finishedAt) : '—'}</dd>
          <dt className="text-ink-soft">出題</dt>
          <dd>
            {i.generationModel ?? '—'}
            {i.usedFallback && '（AI 失敗，改用備用題）'}
          </dd>
          <dt className="text-ink-soft">評分模型</dt>
          <dd>{i.scoringModel ?? '—'}</dd>
          <dt className="text-ink-soft">總分</dt>
          <dd className="tabular font-semibold">{i.totalScore ?? '—'}</dd>
          <dt className="text-ink-soft">學生評價</dt>
          <dd className="whitespace-pre-wrap break-words">
            {i.rating === null
              ? '—'
              : `${i.rating} 分${i.ratingComment ? `：${i.ratingComment}` : ''}`}
          </dd>
        </dl>
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>各維度分數</CardTitle>
        <Table>
          <thead>
            <tr>
              <Th>維度</Th>
              <Th className="text-right">權重</Th>
              <Th className="text-right">分數</Th>
              <Th>評語</Th>
            </tr>
          </thead>
          <tbody>
            {i.dimensions.map((d) => (
              <tr key={d.name}>
                <Td className="font-medium">{d.name}</Td>
                <Td className="tabular text-right">{d.weight}%</Td>
                <Td className="tabular text-right">{d.score ?? '—'}</Td>
                <Td className="whitespace-pre-wrap break-words">{d.comment ?? '—'}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        {i.summary && (
          <div>
            <h3 className="font-medium">總評</h3>
            <p className="whitespace-pre-wrap break-words">{i.summary}</p>
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>題目、回答與回饋</CardTitle>
        {i.questions.length === 0 ? (
          <p className="text-ink-soft">這場面試沒有題目。</p>
        ) : (
          <ol className="flex flex-col gap-6">
            {i.questions.map((q) => (
              <li key={q.seq} className="flex flex-col gap-2">
                <h3 className="font-medium">
                  第 {q.seq} 題：{q.content}
                  <QuestionSourceBadge source={q.source} className="ml-2 align-middle" />
                </h3>
                <div>
                  <p className="text-caption text-ink-soft">
                    原始回答{q.autoSubmitted && '（時間到自動送出）'}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{q.rawAnswer || '（空白）'}</p>
                </div>
                <div>
                  <p className="text-caption text-ink-soft">遮蔽個資後（送給 AI 的版本）</p>
                  <p className="whitespace-pre-wrap break-words">
                    {q.maskedAnswer || '（尚未遮蔽或空白）'}
                  </p>
                </div>
                {q.injectionRisk !== null && q.injectionRisk > 0 && (
                  <p className="text-caption text-warning">注入風險：{q.injectionRisk}</p>
                )}
                <div>
                  <p className="text-caption text-ink-soft">回饋</p>
                  <p className="whitespace-pre-wrap break-words">{q.feedback ?? '—'}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>提示詞全文</CardTitle>
        <Prompt title="出題提示詞" text={i.generationPrompt} />
        <Prompt title="評分提示詞" text={i.scoringPrompt} />
      </Card>
    </div>
  );
}

function Prompt({ title, text }: { title: string; text: string | null }) {
  return (
    <details className="rounded-control border border-line p-3">
      <summary className="cursor-pointer font-medium">{title}</summary>
      {text ? (
        <pre className="mt-3 max-h-[32rem] overflow-auto whitespace-pre-wrap break-words text-caption">
          {text}
        </pre>
      ) : (
        <p className="mt-3 text-ink-soft">沒有紀錄。</p>
      )}
    </details>
  );
}
