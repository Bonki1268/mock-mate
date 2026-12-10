import { getDb } from '@/server/db';
import { logger } from '@/server/logger';
import { checkBudgetAlerts } from '@/server/services/budget-alert';
import { getBoss, interviewsWithLiveScoring } from '@/server/jobs/queue';
import { failGeneration } from '@/server/services/interview-generation';
import { failScoring } from '@/server/services/interview-scoring';
import { syncInterview } from '@/server/services/interview-sync';
import { getSetting } from '@/server/settings/service';
import type { AiConfig } from '@/shared/schemas/ai';

const MARGIN_MS = 60_000;
export const MAX_QUEUE_WAIT_MS = 15 * 60_000;

/** 出題逾時：出題路由每一步的逾時秒數加總，乘以 2（不合格會重生一次），再加一分鐘的餘裕（TRD §6）。 */
export function generationTimeoutMs(config: AiConfig): number {
  const seconds = config.routes.question.steps.reduce((sum, s) => sum + s.timeoutSeconds, 0);
  return seconds * 2 * 1000 + MARGIN_MS;
}

/**
 * 讓統計不必等學生回來：把卡在出題的面試標為系統故障、卡在評分的標為評分失敗，
 * 並把已過截止或已過續答期限的面試推進。一場面試出錯不影響其他場。
 * 評分中的面試只看佇列：還有評分工作（排隊、重試等待、處理中）就是健康的，沒有了才標為評分失敗，
 * 所以同時評分的人再多、排隊再久都不會被誤判。
 */
export async function sweepInterviews(now = new Date()) {
  const db = getDb();
  const [config, limitSeconds, resumeHours] = await Promise.all([
    getSetting('ai_config'),
    getSetting('answer_time_limit_seconds'),
    getSetting('interview_resume_hours'),
  ]);
  const [stuck, scoring, overdue] = await Promise.all([
    db.interview.findMany({
      where: {
        status: 'generating',
        OR: [
          { generationStartedAt: { lt: new Date(now.getTime() - generationTimeoutMs(config)) } },
          {
            generationStartedAt: null,
            startedAt: { lt: new Date(now.getTime() - MAX_QUEUE_WAIT_MS) },
          },
        ],
      },
      select: { id: true },
    }),
    db.interview.findMany({
      where: { status: 'scoring' },
      select: { id: true, scoringRound: true },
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

  const live = await interviewsWithLiveScoring(scoring.map((i) => i.id));
  const scoringStuck = scoring.filter((i) => !live.has(i.id));
  for (const { id } of stuck) {
    await failGeneration(id).catch((err) => logger.error({ err, id }, '標記出題失敗時出錯'));
  }
  for (const { id, scoringRound } of scoringStuck) {
    await failScoring({ interviewId: id, round: scoringRound }).catch((err) =>
      logger.error({ err, id }, '標記評分失敗時出錯'),
    );
  }
  if (overdue.length > 0) await getBoss();
  for (const { id } of overdue) {
    await db
      .$transaction((tx) => syncInterview(tx, id, now))
      .catch((err) => logger.error({ err, id }, '推進逾期的面試時出錯'));
  }
  // 開始面試時預留的預估費用不會產生 AI 呼叫紀錄，用量可能只因為它們而越線；掃描時補檢查一次。
  await checkBudgetAlerts(now).catch((err) => logger.error({ err }, 'budget alert check failed'));
  return { failed: stuck.length, scoringFailed: scoringStuck.length, synced: overdue.length };
}
