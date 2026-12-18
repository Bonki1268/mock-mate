import { z } from 'zod';
import type { QuestionTypeId } from '@/shared/ids';
import type { RatioEntry } from './allocation';
import { DIFFICULTIES, FALLBACK_CONTENT_MAX, POSITION_LIMITS as L } from './limits';

const Uuid = z.uuid('選擇不正確，請重新選擇。');

/** 題型比例的編輯格式；職位表單與類別的預設比例共用。合計須為 100，題型不重複。 */
export const TypeRatioInput = z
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
  .min(1, '請至少選一個題型。')
  .superRefine((rows, ctx) => {
    const ids = rows.map((r) => r.typeId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: '同一個題型只能出現一次。' });
    }
    const total = rows.reduce((sum, r) => sum + r.percent, 0);
    if (total !== 100) {
      ctx.addIssue({ code: 'custom', message: `題型比例合計要等於 100%，目前是 ${total}%。` });
    }
  });
export type TypeRatioInput = z.infer<typeof TypeRatioInput>;

/** 必問題：每場都問、排在最前面，算進該題型的題數。 */
export const MustAskInput = z
  .array(
    z.object({
      questionTypeId: Uuid,
      content: z
        .string()
        .trim()
        .min(1, '請填寫必問題的內容，或移除這一題。')
        .max(FALLBACK_CONTENT_MAX, `每題必問題最多 ${FALLBACK_CONTENT_MAX} 個字。`),
    }),
  )
  .max(L.questionCountMax, `必問題最多 ${L.questionCountMax} 題。`)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.content)) {
        ctx.addIssue({ code: 'custom', message: '必問題不能重複。' });
        return;
      }
      seen.add(r.content);
    }
  });
export type MustAsk = z.infer<typeof MustAskInput>[number];

/** 存在資料庫的題型比例：鍵為 question_types.id，值為百分比，合計 100。 */
export type TypeRatio = Record<string, number>;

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
    /** null 代表沿用類別的預設題型比例。 */
    typeRatio: TypeRatioInput.nullable(),
    difficulty: z.enum(DIFFICULTIES, { error: '請選擇難度。' }),
    mustAsk: MustAskInput.default([]),
    /** 每場抽幾題精選題；null 代表沿用類別的設定。 */
    featuredPerInterview: z
      .number('請填寫題數。')
      .int('題數要是整數。')
      .min(0, '題數不能是負的。')
      .max(L.questionCountMax, `精選題最多 ${L.questionCountMax} 題。`)
      .nullable()
      .default(null),
    /** 這個職位用哪一套評分設定；null 代表沿用類別。 */
    scoringSetId: Uuid.nullable().default(null),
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
  /** null 代表沿用類別的預設比例；實際用的比例一律透過 effectiveTypeRatio 取得。 */
  typeRatio: TypeRatio | null;
  difficulty: (typeof DIFFICULTIES)[number];
  mustAsk: MustAsk[];
  /** null 代表沿用類別；實際抽幾題一律透過 effectiveFeaturedCount 取得。 */
  featuredPerInterview: number | null;
  /** null 代表沿用類別的評分設定（類別也沒指定時用全站預設）。 */
  scoringSetId: string | null;
  scoringFocus: string[];
  /** 適用系所；all 為 true 時 ids 是空的（positions.all_departments 不隨版本保存，所以版本自己記）。 */
  departments: { all: boolean; ids: string[] };
};

/** jsonb 裡的題型比例。 */
export const TypeRatioJson = z.record(z.string(), z.number());
const StoredDepartments = z.object({ all: z.boolean(), ids: z.array(z.string()) });
const StoredMustAsk = z.array(z.object({ questionTypeId: z.string(), content: z.string() }));
/** jsonb 裡的必問題（職位版本、職位類別、面試開始時的快照都是這個形狀）。 */
export const parseMustAsk = (value: unknown): MustAsk[] => StoredMustAsk.parse(value);

export function storedFromInput(input: PositionContentInput): StoredContent {
  return {
    name: input.name,
    description: input.description,
    questionCount: input.questionCount,
    typeRatio: input.typeRatio && ratioFromInput(input.typeRatio),
    difficulty: input.difficulty,
    mustAsk: input.mustAsk,
    featuredPerInterview: input.featuredPerInterview,
    scoringSetId: input.scoringSetId,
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
  mustAsk: unknown;
  featuredPerInterview: number | null;
  scoringSetId: string | null;
  scoringFocus: unknown;
  departmentIds: unknown;
}): StoredContent {
  return {
    name: row.name,
    description: row.description,
    questionCount: row.questionCount,
    typeRatio: parseTypeRatio(row.typeRatio),
    difficulty: row.difficulty,
    mustAsk: parseMustAsk(row.mustAsk),
    featuredPerInterview: row.featuredPerInterview,
    scoringSetId: row.scoringSetId,
    scoringFocus: z.array(z.string()).parse(row.scoringFocus),
    departments: StoredDepartments.parse(row.departmentIds),
  };
}

export const ratioFromInput = (rows: TypeRatioInput): TypeRatio =>
  Object.fromEntries(rows.map((r) => [r.typeId, r.percent]));

/** 資料庫的 jsonb 比例欄位（可為 null）解析成型別。 */
export const parseTypeRatio = (value: unknown): TypeRatio | null =>
  value == null ? null : TypeRatioJson.parse(value);

/**
 * 這個版本實際用的題型比例：版本自訂就用自己的，沿用類別就用類別的預設比例。
 * 出題、上架檢查與備用題是否足夠都只從這裡取比例，不在各處判斷 null。
 * 沿用類別卻沒有預設比例的版本在儲存時就會被擋下（assertDraftUsable），所以這裡不會遇到。
 */
export function effectiveTypeRatio(
  version: { typeRatio: TypeRatio | null },
  category: { name: string; defaultTypeRatio: unknown },
): TypeRatio {
  const ratio = version.typeRatio ?? parseTypeRatio(category.defaultTypeRatio);
  if (!ratio)
    throw new Error(`職位類別「${category.name}」沒有預設題型比例，沿用類別的版本無法出題。`);
  return ratio;
}

/** 這個版本每場抽幾題精選題：版本自訂就用自己的，否則沿用類別的設定。 */
export function effectiveFeaturedCount(
  version: { featuredPerInterview: number | null },
  category: { featuredPerInterview: number },
): number {
  return version.featuredPerInterview ?? category.featuredPerInterview;
}

/**
 * 這個版本實際用哪一套評分設定：職位自訂 → 類別 → 全站預設。面試開始時與表單的「沿用類別」說明都從這裡取。
 */
export function effectiveScoringSetId(
  version: { scoringSetId: string | null },
  category: { scoringSetId: string | null },
  defaultSetId: string,
): string {
  return version.scoringSetId ?? category.scoringSetId ?? defaultSetId;
}

export function ratioEntries(typeRatio: TypeRatio): RatioEntry[] {
  return Object.entries(typeRatio).map(([typeId, percent]) => ({
    typeId: typeId as QuestionTypeId,
    percent,
  }));
}
