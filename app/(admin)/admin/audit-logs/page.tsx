import type { Metadata } from 'next';
import Link from 'next/link';
import { AuditDiff } from '@/components/admin/audit-diff';
import { FilterForm } from '@/components/admin/filter-form';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ResponsiveList } from '@/components/ui/responsive-list';
import { Table, Td, Th } from '@/components/ui/table';
import { formatDateTime } from '@/lib/format';
import { requirePage } from '@/server/auth/page';
import { auditTargetTypes, listAuditLogs } from '@/server/services/audit-logs';
import { AuditLogQuery } from '@/shared/schemas/audit';

export const metadata: Metadata = { title: '操作日誌' };
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

export default async function AuditLogsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requirePage(['dept_admin', 'super_admin']);
  const raw = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = AuditLogQuery.safeParse(raw);
  const query = parsed.data ?? AuditLogQuery.parse({});
  const [result, targetTypes] = await Promise.all([
    listAuditLogs(actor, query),
    auditTargetTypes(actor),
  ]);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const link = (page: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page })) {
      if (v !== undefined && v !== '' && !(k === 'page' && v === 1) && k !== 'pageSize') {
        params.set(k, String(v));
      }
    }
    const qs = params.toString();
    return qs ? `/admin/audit-logs?${qs}` : '/admin/audit-logs';
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-title font-semibold">操作日誌</h1>
        <p className="mt-1 text-ink-soft">
          {actor.role === 'dept_admin'
            ? '只列出本系的紀錄。'
            : '全站管理員的操作與系統自動執行的工作。'}
          共 <span className="tabular font-medium">{result.total}</span> 筆。
        </p>
      </div>

      <FilterForm
        applied={query}
        action="/admin/audit-logs"
        className="flex flex-wrap items-end gap-3"
      >
        <Field label="開始日期">
          <Input type="date" name="from" defaultValue={query.from ?? ''} />
        </Field>
        <Field label="結束日期">
          <Input type="date" name="to" defaultValue={query.to ?? ''} />
        </Field>
        <Field label="操作者信箱">
          <Input name="actor" defaultValue={query.actor ?? ''} placeholder="信箱的一部分" />
        </Field>
        <Field label="動作開頭">
          <Input name="action" defaultValue={query.action ?? ''} placeholder="例如 settings" />
        </Field>
        <Field label="對象類型">
          <Select name="targetType" defaultValue={query.targetType ?? ''}>
            <option value="">全部</option>
            {targetTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit">篩選</Button>
        <Link
          href="/admin/audit-logs"
          className="inline-flex min-h-11 items-center text-primary underline"
        >
          清除篩選
        </Link>
      </FilterForm>
      {!parsed.success && (
        <p role="alert" className="text-danger">
          {parsed.error.issues[0]?.message}已忽略篩選條件。
        </p>
      )}

      {result.items.length === 0 ? (
        <EmptyState message="沒有符合條件的紀錄。" action={null} />
      ) : (
        <ResponsiveList
          cards={
            <>
              {result.items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-1.5 rounded-card bg-surface p-4 text-admin shadow-card"
                >
                  <span className="font-mono text-caption font-medium">{item.action}</span>
                  <span className="tabular text-caption text-ink-soft">
                    {formatDateTime(item.createdAt)}
                  </span>
                  <span className="break-all">
                    {item.actorId ? (item.actorEmail ?? '（帳號已刪除）') : '系統'}
                  </span>
                  <span className="break-all text-caption text-ink-soft">
                    {item.targetType}
                    {item.targetId ? `・${item.targetId}` : ''}
                  </span>
                  {(item.before != null || item.after != null) && (
                    <details>
                      <summary className="flex min-h-11 cursor-pointer items-center text-primary">
                        查看修改前後
                      </summary>
                      <div className="mt-2">
                        <AuditDiff before={item.before} after={item.after} />
                      </div>
                    </details>
                  )}
                </li>
              ))}
            </>
          }
        >
          <Table aria-label="操作日誌">
            <thead>
              <tr>
                <Th>時間</Th>
                <Th>操作者</Th>
                <Th>動作</Th>
                <Th>對象</Th>
                <Th>修改內容</Th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => (
                <tr key={item.id}>
                  <Td className="tabular whitespace-nowrap align-top">
                    {formatDateTime(item.createdAt)}
                  </Td>
                  <Td className="break-all align-top">
                    {item.actorId ? (item.actorEmail ?? '（帳號已刪除）') : '系統'}
                    <span className="block text-caption text-ink-soft">{item.ip}</span>
                  </Td>
                  <Td className="align-top font-mono text-caption">{item.action}</Td>
                  <Td className="break-all align-top">
                    {item.targetType}
                    {item.targetId && (
                      <span className="block text-caption text-ink-soft">{item.targetId}</span>
                    )}
                  </Td>
                  <Td className="align-top">
                    {item.before == null && item.after == null ? (
                      <span className="text-ink-soft">—</span>
                    ) : (
                      <details>
                        <summary className="cursor-pointer text-primary">查看修改前後</summary>
                        <div className="mt-2">
                          <AuditDiff before={item.before} after={item.after} />
                        </div>
                      </details>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </ResponsiveList>
      )}

      {pages > 1 && (
        <nav aria-label="分頁" className="flex items-center justify-between">
          {query.page > 1 ? (
            <Link href={link(query.page - 1)} className="text-primary underline">
              上一頁
            </Link>
          ) : (
            <span />
          )}
          <span className="tabular text-ink-soft">
            第 {query.page} / {pages} 頁
          </span>
          {query.page < pages ? (
            <Link href={link(query.page + 1)} className="text-primary underline">
              下一頁
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
