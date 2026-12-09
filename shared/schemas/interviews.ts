import { z } from 'zod';

export const StartInterview = z.object({ positionId: z.string().min(1) });
export type StartInterview = z.infer<typeof StartInterview>;

// 上限只是擋掉不合理的大小；真正的字數上限是設定的 answer_max_chars，由伺服器截斷。
const AnswerText = z.string().max(100_000);
const Seq = z.number().int().min(1);

export const DraftInput = z.object({ seq: Seq, text: AnswerText });
export type DraftInput = z.infer<typeof DraftInput>;

export const AnswerInput = z.object({ seq: Seq, text: AnswerText });
export type AnswerInput = z.infer<typeof AnswerInput>;
