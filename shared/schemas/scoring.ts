import { z } from 'zod';

export const SCORING_LIMITS = {
  nameMax: 30,
  descriptionMax: 300,
  dimensionsMin: 1,
  dimensionsMax: 10,
  weightTotal: 100,
};

const Dimension = z.object({
  name: z
    .string()
    .trim()
    .min(1, '請填寫維度名稱。')
    .max(SCORING_LIMITS.nameMax, `維度名稱最多 ${SCORING_LIMITS.nameMax} 個字。`),
  description: z
    .string()
    .trim()
    .min(1, '請填寫維度說明，模型會依這段說明評分。')
    .max(SCORING_LIMITS.descriptionMax, `維度說明最多 ${SCORING_LIMITS.descriptionMax} 個字。`),
  weight: z
    .number('權重要是數字。')
    .int('權重要是整數。')
    .min(1, '權重至少是 1。')
    .max(SCORING_LIMITS.weightTotal, '權重最多是 100。'),
});
export type DimensionInput = z.infer<typeof Dimension>;

/** 1–10 個維度，權重合計 100（SCO-01）。 */
export const Dimensions = z
  .array(Dimension)
  .min(SCORING_LIMITS.dimensionsMin, '至少要有 1 個評分維度。')
  .max(SCORING_LIMITS.dimensionsMax, `評分維度最多 ${SCORING_LIMITS.dimensionsMax} 個。`)
  .refine(
    (dims) => dims.reduce((sum, d) => sum + d.weight, 0) === SCORING_LIMITS.weightTotal,
    `權重合計必須是 ${SCORING_LIMITS.weightTotal}。`,
  );

/** baseVersionId 是編輯前看到的目前版本；還沒有任何版本時為 null。 */
const BaseVersion = z.uuid().nullable();

export const ScoringSave = z.object({ dimensions: Dimensions, baseVersionId: BaseVersion });
export type ScoringSave = z.infer<typeof ScoringSave>;

export const ScoringRestore = z.object({ versionId: z.uuid(), baseVersionId: BaseVersion });
export type ScoringRestore = z.infer<typeof ScoringRestore>;
