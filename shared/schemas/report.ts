import { z } from 'zod';

// 表單沒選的欄位會送出空字串，一律當成沒篩選。
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const ReportQuery = z
  .object({
    cohortId: optional(z.uuid()),
    departmentId: optional(z.uuid()),
    positionId: optional(z.uuid()),
    from: optional(z.iso.date()),
    to: optional(z.iso.date()),
    schemeId: optional(z.uuid()),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: '結束日期不能早於開始日期。',
  });
export type ReportQuery = z.infer<typeof ReportQuery>;

export function reportQueryString(query: ReportQuery): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  return params.toString();
}
