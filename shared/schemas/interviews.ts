import { z } from 'zod';

export const StartInterview = z.object({ positionId: z.string().min(1) });
export type StartInterview = z.infer<typeof StartInterview>;

// 上限只是擋掉不合理的大小；真正的字數上限是設定的 answer_max_chars，由伺服器截斷。
const AnswerText = z.string().max(100_000);
const Seq = z.number().int().min(1);

// 畫面讀到的版本；和伺服器目前的不同就不存，晚到的舊請求才蓋不掉新內容。草稿與評價沒帶就不檢查。
const Base = z.iso.datetime().nullable().optional();

export const DraftInput = z.object({ seq: Seq, text: AnswerText, base: Base });
export type DraftInput = z.infer<typeof DraftInput>;

// 沒帶版本的是改版前就開著的網頁，規則見 submitAnswer。
export const AnswerInput = z.object({ seq: Seq, text: AnswerText, base: Base });
export type AnswerInput = z.infer<typeof AnswerInput>;

// 表單欄位都是文字，所以用 coerce；duration 是前端計時的錄音秒數，伺服器依它檢查長度與計費後備。
export const TranscriptionFields = z.object({
  seq: z.coerce.number().int().min(1),
  duration: z.coerce.number().positive().max(3600),
});
export type TranscriptionFields = z.infer<typeof TranscriptionFields>;

export const RATING_COMMENT_MAX = 500;
export const RatingInput = z.object({
  rating: z
    .number()
    .int('請選擇 1 到 5 分。')
    .min(1, '請選擇 1 到 5 分。')
    .max(5, '請選擇 1 到 5 分。'),
  comment: z
    .string()
    .trim()
    .max(RATING_COMMENT_MAX, `意見最多 ${RATING_COMMENT_MAX} 個字。`)
    .optional(),
  base: Base,
});
export type RatingInput = z.infer<typeof RatingInput>;
/** 畫面上的評價；還沒評是 0 分。 */
export type RatingValue = { rating: number; comment: string };
