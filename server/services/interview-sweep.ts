import { getDb } from '@/server/db';
import { logger } from '@/server/logger';
import { failGeneration } from '@/server/services/interview-generation';
import { syncInterview } from '@/server/services/interview-sync';
import { getSetting } from '@/server/settings/service';
import type { AiConfig } from '@/shared/schemas/ai';

const MARGIN_MS = 60_000;
/** 出題工作一直沒有開始處理（佇列塞住或 worker 沒在跑）的面試，等這麼久才視同失敗。 */
export const GENERATION_QUEUE_LIMIT_MS = 15 * 60_000;

/** 出題逾時：出題路由每一步的逾時秒數加總，乘以 2（不合格會重生一次），再加一分鐘的餘裕（TRD §6）。 */
export function generationTimeoutMs(config: AiConfig): number {
  const seconds = config.routes.question.steps.reduce((sum, s) => sum + s.timeoutSeconds, 0);
  return seconds * 2 * 1000 + MARGIN_MS;
}

/**
 * 讓統計不必等學生回來：把卡在出題的面試標為系統故障（從出題工作開始處理起算逾時；
 * 一直排不到的面試等更久），並把已過截止或已過續答期限的面試推進。
 * 一場面試出錯不影響其他場。
 */
export async function sweepInterviews(now = new Date()) {
  const db = getDb();
  const [config, limitSeconds, resumeHours] = await Promise.all([
    getSetting('ai_config'),
    getSetting('answer_time_limit_seconds'),
    getSetting('interview_resume_hours'),
  ]);
  const [stuck, overdue] = await Promise.all([
    db.interview.findMany({
      where: {
        status: 'generating',
        OR: [
          { generationStartedAt: { lt: new Date(now.getTime() - generationTimeoutMs(config)) } },
          {
            generationStartedAt: null,
            startedAt: { lt: new Date(now.getTime() - GENERATION_QUEUE_LIMIT_MS) },
          },
        ],
      },
      select: { id: true },
    }),
    db.interview.findMany({
      where: {
        status: 'in_progress',
        OR: [
          { startedAt: { lte: new Date(now.getTime() - resumeHours * 3_600_000) } },
          {
            questions: {
              some: {
                shownAt: { lte: new Date(now.getTime() - limitSeconds * 1000) },
                OR: [{ answer: null }, { answer: { submittedAt: null } }],
              },
            },
          },
        ],
      },
      select: { id: true },
    }),
  ]);

  for (const { id } of stuck) {
    await failGeneration(id).catch((err) => logger.error({ err, id }, '標記出題失敗時出錯'));
  }
  for (const { id } of overdue) {
    await db
      .$transaction((tx) => syncInterview(tx, id, now))
      .catch((err) => logger.error({ err, id }, '推進逾期的面試時出錯'));
  }
  return { failed: stuck.length, synced: overdue.length };
}
