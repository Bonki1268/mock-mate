import { z } from 'zod';
import type { Prisma } from '@/server/generated/prisma/client';
import { getDb } from '@/server/db';
import { monthlySpend } from '@/server/ai/budget';
import { studentPositionScope } from '@/server/repos/scope';
import { findUnfinishedInterview } from '@/server/services/interviews';
import { getSetting } from '@/server/settings/service';
import type { PositionCard } from '@/shared/interviews/view';
import { hasLocalStep } from '@/shared/schemas/ai';

const withCard = { category: true, currentVersion: true } as const;

function toCard(p: Prisma.PositionGetPayload<{ include: typeof withCard }>): PositionCard[] {
  return p.currentVersion
    ? [
        {
          id: p.id,
          name: p.currentVersion.name,
          categoryName: p.category.name,
          description: p.currentVersion.description,
          questionCount: p.currentVersion.questionCount,
        },
      ]
    : [];
}

async function visiblePositions(departmentId: string | null): Promise<PositionCard[]> {
  const rows = await getDb().position.findMany({
    where: studentPositionScope(departmentId),
    include: withCard,
  });
  return rows
    .flatMap(toCard)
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
  if (!z.uuid().safeParse(positionId).success) return null;
  const row = await getDb().position.findFirst({
    where: { id: positionId, ...studentPositionScope(departmentId) },
    include: withCard,
  });
  return row ? (toCard(row)[0] ?? null) : null;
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
