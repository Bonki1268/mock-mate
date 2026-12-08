import { z } from 'zod';

const NAME_MAX = 60;
const Name = z.string().trim().min(1, '請填寫名稱。').max(NAME_MAX, `名稱最多 ${NAME_MAX} 個字。`);
const Changed = (v: object) => Object.keys(v).length > 0;
const NOTHING = '沒有要修改的內容。';

export const CategoryCreate = z.object({ name: Name });
export const CategoryUpdate = z
  .object({ name: Name, isActive: z.boolean() })
  .partial()
  .refine(Changed, NOTHING);
export type CategoryUpdate = z.infer<typeof CategoryUpdate>;

const TypeDescription = z.string().trim().max(500, '題型說明最多 500 個字。');
export const QuestionTypeCreate = z.object({
  name: Name,
  description: TypeDescription.optional(),
});
export const QuestionTypeUpdate = z
  .object({ name: Name, description: TypeDescription, isActive: z.boolean() })
  .partial()
  .refine(Changed, NOTHING);
export type QuestionTypeUpdate = z.infer<typeof QuestionTypeUpdate>;
export const QuestionTypeOrder = z.object({ ids: z.array(z.uuid()).min(1) });
