import { z } from 'zod';

/** 面試被標記待檢視的原因（SEC-04、SCO-05），存在 interviews.flag_reasons。 */
export const FlagReason = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('injection_rule'),
    detail: z.object({
      seqs: z.array(z.number().int()),
      rules: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
  }),
  z.object({
    kind: z.literal('injection_model'),
    detail: z.object({ seqs: z.array(z.number().int()), risk: z.number() }),
  }),
  z.object({
    kind: z.literal('short_answer_high_score'),
    detail: z.object({
      seqs: z.array(z.number().int()),
      minChars: z.number(),
      totalScore: z.number(),
    }),
  }),
  z.object({
    kind: z.literal('far_from_position_mean'),
    detail: z.object({
      totalScore: z.number(),
      mean: z.number(),
      samples: z.number().int(),
      gap: z.number(),
    }),
  }),
]);
export type FlagReason = z.infer<typeof FlagReason>;

export const FlagReasons = z.array(FlagReason);

/** 資料庫裡的 jsonb 讀回來時驗證；格式不認得（例如舊版本寫的）就當作沒有標記原因。 */
export function parseFlagReasons(value: unknown): FlagReason[] {
  const parsed = FlagReasons.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export const FLAG_LABEL: Record<FlagReason['kind'], string> = {
  injection_rule: '命中注入規則',
  injection_model: 'AI 判斷疑似注入',
  short_answer_high_score: '回答很短卻拿高分',
  far_from_position_mean: '分數與職位平均差距過大',
};

/** 總分達到這個分數才算「高分」，回答過短的檢查只在高分時成立（SCO-05）。 */
export const HIGH_SCORE = 60;
