import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const AuditLogQuery = z
  .object({
    from: optional(z.iso.date()),
    to: optional(z.iso.date()),
    /** 操作者信箱的一部分。 */
    actor: optional(z.string().trim().max(100)),
    /** 動作的開頭，例如 settings 或 settings.update。 */
    action: optional(z.string().trim().max(60)),
    targetType: optional(z.string().trim().max(40)),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: '結束日期不能早於開始日期。',
  });
export type AuditLogQuery = z.infer<typeof AuditLogQuery>;
