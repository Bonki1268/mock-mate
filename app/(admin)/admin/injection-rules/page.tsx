import type { Metadata } from 'next';
import { InjectionRulesManager } from '@/components/admin/injection-rules-manager';
import { requirePage } from '@/server/auth/page';
import { listInjectionRules } from '@/server/services/injection-rules';

export const metadata: Metadata = { title: '注入偵測規則' };
export const dynamic = 'force-dynamic';

export default async function InjectionRulesPage() {
  await requirePage(['super_admin']);
  const rules = await listInjectionRules();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">注入偵測規則</h1>
      <InjectionRulesManager
        rules={rules.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          pattern: r.pattern,
          isBuiltin: r.isBuiltin,
          isActive: r.isActive,
        }))}
      />
    </div>
  );
}
