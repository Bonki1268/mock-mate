import { z } from 'zod';
import { MustAskInput, TypeRatioInput } from '@/shared/positions/content';
import {
  DIFFICULTIES,
  FALLBACK_CONTENT_MAX,
  POSITION_LIMITS,
  RULE_LIMITS,
} from '@/shared/positions/limits';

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

/** 類別的預設題型比例；沿用中的上架職位備用題會不夠時，要管理員確認才儲存。 */
export const CategoryRatioUpdate = z.object({
  typeRatio: TypeRatioInput,
  confirmShortage: z.boolean().default(false),
});
export type CategoryRatioUpdate = z.infer<typeof CategoryRatioUpdate>;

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

// ---------- 全域規則（JOB-02、ADM-06） ----------

const Keyword = z
  .string()
  .trim()
  .min(1, '關鍵字不能是空白。')
  .max(RULE_LIMITS.keywordMax, `每個關鍵字最多 ${RULE_LIMITS.keywordMax} 個字。`);

export const BannedTopic = z.object({
  name: z
    .string()
    .trim()
    .min(1, '請填寫禁問主題的名稱。')
    .max(RULE_LIMITS.topicNameMax, `主題名稱最多 ${RULE_LIMITS.topicNameMax} 個字。`),
  keywords: z
    .array(Keyword)
    .min(1, '每個禁問主題至少要有一個關鍵字，系統才有辦法比對。')
    .max(RULE_LIMITS.keywordsMax, `每個主題最多 ${RULE_LIMITS.keywordsMax} 個關鍵字。`)
    // 去掉重複的關鍵字（不分大小寫），保留第一次出現的寫法。
    .transform((list) => {
      const seen = new Set<string>();
      return list.filter((k) => {
        const key = k.toLowerCase();
        return !seen.has(key) && seen.add(key);
      });
    }),
});
export type BannedTopic = z.infer<typeof BannedTopic>;

const BannedTopics = z
  .array(BannedTopic)
  .max(RULE_LIMITS.topicsMax, `禁問主題最多 ${RULE_LIMITS.topicsMax} 個。`)
  .refine(
    (topics) => new Set(topics.map((t) => t.name.toLowerCase())).size === topics.length,
    '禁問主題的名稱不能重複。',
  );

const Tone = z
  .string()
  .trim()
  .min(1, '請填寫語氣設定。')
  .max(RULE_LIMITS.toneMax, `語氣設定最多 ${RULE_LIMITS.toneMax} 個字。`);

/** baseVersionId 是編輯前看到的目前版本；還沒有任何版本時為 null。 */
const BaseVersion = z.uuid().nullable();

export const RulesSave = z.object({
  bannedTopics: BannedTopics,
  tone: Tone,
  baseVersionId: BaseVersion,
});
export type RulesSave = z.infer<typeof RulesSave>;

export const RulesRestore = z.object({ versionId: z.uuid(), baseVersionId: BaseVersion });
export type RulesRestore = z.infer<typeof RulesRestore>;

// ---------- 備用題庫（ADM-03） ----------

const FallbackContent = z
  .string()
  .trim()
  .min(1, '請填寫題目內容。')
  .max(FALLBACK_CONTENT_MAX, `題目最多 ${FALLBACK_CONTENT_MAX} 個字。`);
const DifficultyField = z.enum(DIFFICULTIES, { error: '請選擇難度。' });

export const FallbackCreate = z.object({
  categoryId: z.uuid('請選擇職位類別。'),
  questionTypeId: z.uuid('請選擇題型。'),
  difficulty: DifficultyField,
  content: FallbackContent,
});
export type FallbackCreate = z.infer<typeof FallbackCreate>;

export const FallbackUpdate = z
  .object({
    categoryId: z.uuid('請選擇職位類別。'),
    questionTypeId: z.uuid('請選擇題型。'),
    difficulty: DifficultyField,
    content: FallbackContent,
    isActive: z.boolean(),
    /** 系統列出受影響的上架職位後，超級管理員確認仍要停用。 */
    confirmShortage: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).filter((k) => k !== 'confirmShortage').length > 0, NOTHING);
export type FallbackUpdate = z.infer<typeof FallbackUpdate>;

export const FallbackListQuery = z.object({
  categoryId: z.uuid().optional(),
  questionTypeId: z.uuid().optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type FallbackListQuery = z.infer<typeof FallbackListQuery>;

// ---------- 精選題庫 ----------

/** 精選題與備用題同形；列表的篩選條件也相同。 */
export const FeaturedCreate = FallbackCreate;
export type FeaturedCreate = FallbackCreate;
export const FeaturedUpdate = z
  .object({
    categoryId: z.uuid('請選擇職位類別。'),
    questionTypeId: z.uuid('請選擇題型。'),
    difficulty: DifficultyField,
    content: FallbackContent,
    isActive: z.boolean(),
  })
  .partial()
  .refine(Changed, NOTHING);
export type FeaturedUpdate = z.infer<typeof FeaturedUpdate>;
export const FeaturedListQuery = FallbackListQuery;
export type FeaturedListQuery = FallbackListQuery;

/** 類別每場從精選題庫抽幾題。 */
export const CategoryFeaturedUpdate = z.object({
  featuredPerInterview: z
    .number('請填寫題數。')
    .int('題數要是整數。')
    .min(0, '題數不能是負的。')
    .max(POSITION_LIMITS.questionCountMax, `最多 ${POSITION_LIMITS.questionCountMax} 題。`),
});
export type CategoryFeaturedUpdate = z.infer<typeof CategoryFeaturedUpdate>;

/** 類別必問題：整份替換，順序就是出題順序。 */
export const CategoryMustAskUpdate = z.object({ mustAsk: MustAskInput });
export type CategoryMustAskUpdate = z.infer<typeof CategoryMustAskUpdate>;

/** 類別的評分設定：選一套，或 null 沿用全站預設。 */
export const CategoryScoringUpdate = z.object({
  scoringSetId: z.uuid('選擇不正確，請重新選擇。').nullable(),
});
export type CategoryScoringUpdate = z.infer<typeof CategoryScoringUpdate>;
