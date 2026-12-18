import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { ScoringEditor } from '@/components/admin/scoring-editor';
import { requirePage } from '@/server/auth/page';
import { defaultSetDimensions } from '@/server/services/scoring-sets';

export const metadata: Metadata = { title: '新增評分設定' };
export const dynamic = 'force-dynamic';

/** 新增一套評分設定：維度先帶入全站預設那套的目前維度，改完存成這套的第 1 版。 */
export default async function NewScoringSetPage() {
  await requirePage(['super_admin']);
  const dimensions = await defaultSetDimensions();
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/admin/scoring"
          className="inline-flex min-h-10 items-center gap-1 text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden />
          回到評分設定
        </Link>
        <h1 className="mt-2 text-title font-semibold">新增評分設定</h1>
      </div>
      <p className="text-ink-soft">
        維度先帶入全站預設那套的內容，照這類職位要看的能力修改。建立後到類別或職位指定它才會用到。
      </p>
      <ScoringEditor mode="create" dimensions={dimensions} />
    </div>
  );
}
