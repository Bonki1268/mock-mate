import { randomUUID } from 'node:crypto';
import { getDb } from '@/server/db';
import type { InterviewStatus } from '@/server/generated/prisma/client';

/** 只為了讓面試列的外鍵成立：一個職位版本、一份全域規則、一份評分方案。 */
export async function createFullInterview(
  studentId: string,
  status: InterviewStatus,
  estimatedCost: number,
) {
  const db = getDb();
  const createdBy = randomUUID();
  const category = await db.positionCategory.create({ data: { name: `類別${randomUUID()}` } });
  const position = await db.position.create({ data: { categoryId: category.id, createdBy } });
  const version = await db.positionVersion.create({
    data: {
      positionId: position.id,
      versionNo: 1,
      name: '職位',
      description: '描述',
      questionCount: 3,
      typeRatio: {},
      difficulty: 'medium',
      scoringFocus: [],
      departmentIds: { all: true, ids: [] },
      createdBy,
    },
  });
  const rules = await db.globalRuleVersion.create({
    data: {
      versionNo: (await db.globalRuleVersion.count()) + 1,
      bannedTopics: [],
      tone: 't',
      createdBy,
    },
  });
  const scheme = await db.scoringScheme.create({
    data: { versionNo: (await db.scoringScheme.count()) + 1, createdBy },
  });
  return db.interview.create({
    data: {
      studentId,
      positionVersionId: version.id,
      globalRuleVersionId: rules.id,
      scoringSchemeId: scheme.id,
      status,
      estimatedCost,
    },
  });
}
