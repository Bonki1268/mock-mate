import { z } from 'zod';
import { PositionContentInput } from '@/shared/positions/content';

export { PositionContentInput };

/** 儲存職位：帶上編輯前看到的版本，期間有人先存了就會被擋下（同時編輯）。 */
export const PositionSave = PositionContentInput.and(z.object({ baseVersionId: z.uuid() }));
export type PositionSave = z.infer<typeof PositionSave>;

export const PositionRestore = z.object({ versionId: z.uuid(), baseVersionId: z.uuid() });
export type PositionRestore = z.infer<typeof PositionRestore>;

export const PositionStatusChange = z.object({
  status: z.enum(['active', 'disabled']),
  baseVersionId: z.uuid(),
});
export type PositionStatusChange = z.infer<typeof PositionStatusChange>;

export const PositionListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: z.uuid().optional(),
  status: z.enum(['active', 'disabled']).optional(),
  departmentId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PositionListQuery = z.infer<typeof PositionListQuery>;
