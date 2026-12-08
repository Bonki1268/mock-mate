import { z } from 'zod';
import type { QuestionTypeId } from '@/shared/ids';
import type { RatioEntry } from './allocation';
import { DIFFICULTIES, POSITION_LIMITS as L } from './limits';

const Uuid = z.uuid('選擇不正確，請重新選擇。');

/** 表單與 API 的職位內容；儲存時整份寫成新的版本（JOB-05）。 */
export const PositionContentInput = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '請填寫職位名稱。')
      .max(L.nameMax, `名稱最多 ${L.nameMax} 個字。`),
    categoryId: Uuid,
    allDepartments: z.boolean(),
    departmentIds: z.array(Uuid).max(200),
    description: z
      .string()
      .trim()
      .min(1, '請填寫職缺描述。')
      .max(L.descriptionMax, `職缺描述最多 ${L.descriptionMax} 個字。`),
    questionCount: z
      .number('請填寫題數。')
      .int('題數要是整數。')
      .min(L.questionCountMin, `題數最少 ${L.questionCountMin} 題。`)
      .max(L.questionCountMax, `題數最多 ${L.questionCountMax} 題。`),
    typeRatio: z
      .array(
        z.object({
          typeId: Uuid,
          percent: z
            .number('請填寫比例。')
            .int('比例要是整數。')
            .min(1, '比例最少 1%，不需要的題型請移除。')
            .max(100, '比例最多 100%。'),
        }),
      )
      .min(1, '請至少選一個題型。'),
    difficulty: z.enum(DIFFICULTIES, { error: '請選擇難度。' }),
    scoringFocus: z
      .array(
        z
          .string()
          .trim()
          .min(1, '評分重點不能是空白。')
          .max(L.scoringFocusItemMax, `每一條最多 ${L.scoringFocusItemMax} 個字。`),
      )
      .min(L.scoringFocusMin, '請至少填寫 1 條評分重點。')
      .max(L.scoringFocusMax, `評分重點最多 ${L.scoringFocusMax} 條。`),
  })
  .superRefine((v, ctx) => {
    const ids = v.typeRatio.map((r) => r.typeId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['typeRatio'], message: '同一個題型只能出現一次。' });
    }
    const total = v.typeRatio.reduce((sum, r) => sum + r.percent, 0);
    if (total !== 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['typeRatio'],
        message: `題型比例合計要等於 100%，目前是 ${total}%。`,
      });
    }
    if (!v.allDepartments && v.departmentIds.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['departmentIds'],
        message: '請選擇適用系所，或選擇全部系所。',
      });
    }
    if (new Set(v.departmentIds).size !== v.departmentIds.length) {
      ctx.addIssue({ code: 'custom', path: ['departmentIds'], message: '系所不能重複。' });
    }
  });
export type PositionContentInput = z.infer<typeof PositionContentInput>;

/** position_versions 實際存的內容。 */
export type StoredContent = {
  name: string;
  description: string;
  questionCount: number;
  /** 鍵為 question_types.id，值為百分比，合計 100。 */
  typeRatio: Record<string, number>;
  difficulty: (typeof DIFFICULTIES)[number];
  scoringFocus: string[];
  /** 適用系所；all 為 true 時 ids 是空的（positions.all_departments 不隨版本保存，所以版本自己記）。 */
  departments: { all: boolean; ids: string[] };
};

const StoredRatio = z.record(z.string(), z.number());
const StoredDepartments = z.object({ all: z.boolean(), ids: z.array(z.string()) });

export function storedFromInput(input: PositionContentInput): StoredContent {
  return {
    name: input.name,
    description: input.description,
    questionCount: input.questionCount,
    typeRatio: Object.fromEntries(input.typeRatio.map((r) => [r.typeId, r.percent])),
    difficulty: input.difficulty,
    scoringFocus: input.scoringFocus,
    departments: input.allDepartments
      ? { all: true, ids: [] }
      : { all: false, ids: [...new Set(input.departmentIds)].sort() },
  };
}

/** 從資料庫的版本列讀回內容；jsonb 欄位在這裡一次解析成型別。 */
export function contentFromRow(row: {
  name: string;
  description: string;
  questionCount: number;
  typeRatio: unknown;
  difficulty: (typeof DIFFICULTIES)[number];
  scoringFocus: unknown;
  departmentIds: unknown;
}): StoredContent {
  return {
    name: row.name,
    description: row.description,
    questionCount: row.questionCount,
    typeRatio: StoredRatio.parse(row.typeRatio),
    difficulty: row.difficulty,
    scoringFocus: z.array(z.string()).parse(row.scoringFocus),
    departments: StoredDepartments.parse(row.departmentIds),
  };
}

export function ratioEntries(typeRatio: Record<string, number>): RatioEntry[] {
  return Object.entries(typeRatio).map(([typeId, percent]) => ({
    typeId: typeId as QuestionTypeId,
    percent,
  }));
}
