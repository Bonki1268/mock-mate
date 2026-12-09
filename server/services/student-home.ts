import { getDb } from '@/server/db';
import { monthlySpend } from '@/server/ai/budget';
import { studentPositionScope } from '@/server/repos/scope';
import { findUnfinishedInterview } from '@/server/services/interviews';
import { getSetting } from '@/server/settings/service';
import type { PositionCard } from '@/shared/interviews/view';
import { hasLocalStep } from '@/shared/schemas/ai';

async function visiblePositions(departmentId: string | null): Promise<PositionCard[]> {
  const rows = await getDb().position.findMany({
    where: studentPositionScope(departmentId),
    include: { category: true, currentVersion: true },
  });
  return rows
    .flatMap((p) =>
      p.currentVersion
        ? [
            {
              id: p.id,
              name: p.currentVersion.name,
              categoryName: p.category.name,
              description: p.currentVersion.description,
              questionCount: p.currentVersion.questionCount,
            },
          ]
        : [],
    )
    .sort(
      (a, b) =>
        a.categoryName.localeCompare(b.categoryName, 'zh-TW') ||
        a.name.localeCompare(b.name, 'zh-TW'),
    );
}

/** 說明頁用：只有這位學生選得到的職位才查得到。 */
export async function getPositionCard(
  departmentId: string,
  positionId: string,
): Promise<PositionCard | null> {
  return (await visiblePositions(departmentId)).find((p) => p.id === positionId) ?? null;
}

/** 首頁（JOB-04、INT-11、INT-12）：可選職位、剩餘次數、預算是否暫停，以及尚未完成的那一場。 */
export async function getHomeData(studentId: string, departmentId: string, now = new Date()) {
  const db = getDb();
  const [limit, used, budget, aiConfig, spent, positions, unfinished] = await Promise.all([
    getSetting('interview_limit_per_student'),
    db.interview.count({ where: { studentId, countsTowardLimit: true } }),
    getSetting('monthly_budget'),
    getSetting('ai_config'),
    monthlySpend(db, now),
    visiblePositions(departmentId),
    findUnfinishedInterview(studentId, now),
  ]);
  return {
    positions,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    budgetPaused: !hasLocalStep(aiConfig, 'question') && spent >= budget,
    unfinished,
  };
}
