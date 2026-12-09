import { z } from 'zod';
import { checkPattern, PII_LIMITS } from '@/shared/pii/mask';

const Name = z
  .string()
  .trim()
  .min(1, '請填寫規則名稱。')
  .max(PII_LIMITS.nameMax, `規則名稱最多 ${PII_LIMITS.nameMax} 個字。`);
const Pattern = z
  .string()
  .min(1, '請填寫正規表示式。')
  .max(PII_LIMITS.patternMax, `正規表示式最多 ${PII_LIMITS.patternMax} 個字元。`)
  .superRefine((pattern, ctx) => {
    const check = checkPattern(pattern);
    if (!check.ok) ctx.addIssue({ code: 'custom', message: check.message });
  });
const Replacement = z
  .string()
  .min(1, '請填寫替代文字。')
  .max(PII_LIMITS.replacementMax, `替代文字最多 ${PII_LIMITS.replacementMax} 個字。`);

export const PiiRuleCreate = z.object({ name: Name, pattern: Pattern, replacement: Replacement });
export type PiiRuleCreate = z.infer<typeof PiiRuleCreate>;

export const PiiRuleUpdate = z
  .object({ name: Name, pattern: Pattern, replacement: Replacement, isActive: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type PiiRuleUpdate = z.infer<typeof PiiRuleUpdate>;

/** 測試遮蔽：貼上的文字，加上正在編輯、尚未儲存的規則（帶 id 就取代那一條，沒有 id 就接在最後）。 */
export const PiiRuleTest = z.object({
  text: z.string().max(PII_LIMITS.testTextMax, `測試文字最多 ${PII_LIMITS.testTextMax} 個字。`),
  rule: z
    .object({ id: z.uuid().optional(), pattern: Pattern, replacement: Replacement })
    .optional(),
});
export type PiiRuleTest = z.infer<typeof PiiRuleTest>;
