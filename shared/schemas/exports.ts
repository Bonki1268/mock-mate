import { z } from 'zod';
import { InterviewListQuery } from '@/shared/schemas/admin';

export const EXPORT_DATASETS = ['interviews', 'answers', 'students'] as const;
export type ExportDataset = (typeof EXPORT_DATASETS)[number];

/** 可以當條件的題目來源；followup 是資料庫保留的值，目前不會產生，不列。 */
export const EXPORT_SOURCES = [
  'generated',
  'fallback',
  'featured',
  'category_must_ask',
  'must_ask',
] as const;

const dateOrder = (q: { from?: string; to?: string }) => !q.from || !q.to || q.from <= q.to;
const dateOrderError = { path: ['to'], message: '結束日期不能早於開始日期。' };

/** 匯出條件：面試紀錄搜尋（INT-06）同一組欄位，再加日期、職位類別與題目來源。 */
const filterFields = InterviewListQuery.omit({ page: true, pageSize: true }).extend({
  categoryId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  source: z.enum(EXPORT_SOURCES).optional(),
});

export const ExportFilter = filterFields.refine(dateOrder, dateOrderError);
export type ExportFilter = z.infer<typeof ExportFilter>;

export const EXPORT_FILTER_KEYS = Object.keys(filterFields.shape) as (keyof ExportFilter)[];

export const ExportCountQuery = filterFields
  .extend({ dataset: z.enum(EXPORT_DATASETS) })
  .refine(dateOrder, dateOrderError);
export type ExportCountQuery = z.infer<typeof ExportCountQuery>;

export const ExportQuery = filterFields
  .extend({
    dataset: z.enum(EXPORT_DATASETS),
    // 網址裡用逗號分隔，順序就是 Excel 的欄位順序。
    columns: z
      .string()
      .transform((s) => s.split(',').filter(Boolean))
      .pipe(z.array(z.string().max(50)).min(1, '請至少勾選一個欄位。').max(100)),
  })
  .refine(dateOrder, dateOrderError);
export type ExportQuery = z.infer<typeof ExportQuery>;

/** 條件轉成網址參數；沒填的不放。 */
export function exportFilterParams(filter: Partial<ExportFilter>): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of EXPORT_FILTER_KEYS) {
    const v = filter[key];
    if (v) params.set(key, v);
  }
  return params;
}
