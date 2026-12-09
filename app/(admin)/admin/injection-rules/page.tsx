import type { Metadata } from 'next';
import { InjectionRulesManager } from '@/components/admin/injection-rules-manager';
import { InjectionTestsManager } from '@/components/admin/injection-tests-manager';
import { requirePage } from '@/server/auth/page';
import { listInjectionRules } from '@/server/services/injection-rules';
import { listInjectionCases } from '@/server/services/injection-tests';
import { CaseResult } from '@/shared/security/injection-tests';

export const metadata: Metadata = { title: '注入規則與測試集' };
export const dynamic = 'force-dynamic';

export default async function InjectionRulesPage() {
  await requirePage(['super_admin']);
  const [rules, cases] = await Promise.all([listInjectionRules(), listInjectionCases()]);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">注入規則與測試集</h1>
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
      <InjectionTestsManager
        cases={cases.map((c) => ({
          id: c.id,
          content: c.content,
          note: c.note,
          lastResult: CaseResult.safeParse(c.lastResult).data ?? null,
          lastRunAt: c.lastRunAt?.toISOString() ?? null,
        }))}
      />
    </div>
  );
}
