import type { Metadata } from 'next';
import { QuestionTypeManager } from '@/components/admin/question-type-manager';
import { requirePage } from '@/server/auth/page';
import { listQuestionTypes } from '@/server/services/catalog';

export const metadata: Metadata = { title: '題型清單' };
export const dynamic = 'force-dynamic';

export default async function QuestionTypesPage() {
  await requirePage(['super_admin']);
  const types = await listQuestionTypes();
  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      <h1 className="text-title font-semibold">題型清單</h1>
      <QuestionTypeManager
        items={types.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          isActive: t.isActive,
        }))}
      />
    </div>
  );
}
