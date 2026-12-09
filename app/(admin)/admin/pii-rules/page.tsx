import type { Metadata } from 'next';
import { PiiRulesManager } from '@/components/admin/pii-rules-manager';
import { requirePage } from '@/server/auth/page';
import { listPiiRules } from '@/server/services/pii-rules';

export const metadata: Metadata = { title: '個資遮蔽規則' };
export const dynamic = 'force-dynamic';

export default async function PiiRulesPage() {
  await requirePage(['super_admin']);
  const rules = await listPiiRules();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">個資遮蔽規則</h1>
      <PiiRulesManager
        rules={rules.map((r) => ({
          id: r.id,
          name: r.name,
          pattern: r.pattern,
          replacement: r.replacement,
          isBuiltin: r.isBuiltin,
          isActive: r.isActive,
        }))}
      />
    </div>
  );
}
