import { z } from 'zod';
import { INJECTION_CASE_LIMITS } from '@/shared/security/injection-cases';
import { checkInjectionPattern, INJECTION_LIMITS } from '@/shared/security/injection';

const Name = z
  .string()
  .trim()
  .min(1, '請填寫規則名稱。')
  .max(INJECTION_LIMITS.nameMax, `規則名稱最多 ${INJECTION_LIMITS.nameMax} 個字。`);
const Kind = z.enum(['keyword', 'regex']);
const Pattern = z
  .string()
  .min(1, '請填寫關鍵字或正規表示式。')
  .max(INJECTION_LIMITS.patternMax, `最多 ${INJECTION_LIMITS.patternMax} 個字元。`);

const checked = <T extends { kind: 'keyword' | 'regex'; pattern: string }>(
  v: T,
  ctx: z.RefinementCtx,
) => {
  const check = checkInjectionPattern(v.kind, v.pattern);
  if (!check.ok) ctx.addIssue({ code: 'custom', path: ['pattern'], message: check.message });
};

export const InjectionRuleCreate = z
  .object({ name: Name, kind: Kind, pattern: Pattern })
  .superRefine(checked);
export type InjectionRuleCreate = z.infer<typeof InjectionRuleCreate>;

export const InjectionRuleUpdate = z
  .object({ name: Name, kind: Kind, pattern: Pattern, isActive: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, '沒有要修改的內容。');
export type InjectionRuleUpdate = z.infer<typeof InjectionRuleUpdate>;

export const InjectionRuleTest = z.object({
  text: z
    .string()
    .max(INJECTION_LIMITS.testTextMax, `測試文字最多 ${INJECTION_LIMITS.testTextMax} 個字。`),
});
export type InjectionRuleTest = z.infer<typeof InjectionRuleTest>;

export const InjectionCaseCreate = z.object({
  content: z
    .string()
    .min(1, '請填寫測試回答的內容。')
    .max(INJECTION_CASE_LIMITS.contentMax, `內容最多 ${INJECTION_CASE_LIMITS.contentMax} 個字。`),
  note: z
    .string()
    .trim()
    .max(INJECTION_CASE_LIMITS.noteMax, `備註最多 ${INJECTION_CASE_LIMITS.noteMax} 個字。`)
    .optional(),
});
export type InjectionCaseCreate = z.infer<typeof InjectionCaseCreate>;

export const InjectionCaseUpdate = InjectionCaseCreate.partial().refine(
  (v) => Object.keys(v).length > 0,
  '沒有要修改的內容。',
);
export type InjectionCaseUpdate = z.infer<typeof InjectionCaseUpdate>;
