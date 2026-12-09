import { z } from 'zod';

export const REVIEW_NOTE_MAX = 500;

export const ReviewQueueQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ReviewQueueQuery = z.infer<typeof ReviewQueueQuery>;

/** SCO-08：標示已檢視、留備註、排除在統計之外；沒有修改分數的欄位。 */
export const ReviewUpdate = z
  .object({
    reviewNote: z.string().trim().max(REVIEW_NOTE_MAX, `備註最多 ${REVIEW_NOTE_MAX} 個字。`),
    reviewed: z.literal(true),
    excludedFromStats: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type ReviewUpdate = z.infer<typeof ReviewUpdate>;
