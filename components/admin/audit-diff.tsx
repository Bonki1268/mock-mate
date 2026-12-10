import { cn } from '@/lib/cn';

type Json = unknown;

const isRecord = (v: Json): v is Record<string, Json> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const show = (v: Json): string =>
  v === undefined ? '（無）' : typeof v === 'string' ? v : JSON.stringify(v, null, 2);

/** 修改前後的值並排比對：每個欄位一列，有變更的標示出來；沒有變更的欄位也列出，方便對照。 */
export function AuditDiff({ before, after }: { before: Json; after: Json }) {
  if (before == null && after == null) return <span className="text-ink-soft">沒有記錄內容</span>;
  const b = isRecord(before) ? before : { 值: before };
  const a = isRecord(after) ? after : { 值: after };
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
  return (
    <table className="w-full border-collapse text-caption">
      <thead>
        <tr>
          <th scope="col" className="px-2 py-1 text-left font-medium text-ink-soft">
            欄位
          </th>
          <th scope="col" className="px-2 py-1 text-left font-medium text-ink-soft">
            修改前
          </th>
          <th scope="col" className="px-2 py-1 text-left font-medium text-ink-soft">
            修改後
          </th>
        </tr>
      </thead>
      <tbody>
        {keys.map((key) => {
          const changed = JSON.stringify(b[key]) !== JSON.stringify(a[key]);
          return (
            <tr key={key} data-changed={changed || undefined}>
              <th scope="row" className="px-2 py-1 text-left align-top font-medium">
                {key}
                {changed && <span className="block text-warning">有變更</span>}
              </th>
              <td
                className={cn(
                  'whitespace-pre-wrap break-all px-2 py-1 align-top',
                  changed && 'bg-warning/10',
                )}
              >
                {show(b[key])}
              </td>
              <td
                className={cn(
                  'whitespace-pre-wrap break-all px-2 py-1 align-top',
                  changed && 'bg-warning/10',
                )}
              >
                {show(a[key])}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
