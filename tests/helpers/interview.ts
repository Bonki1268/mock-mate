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
    data: {
      set: { create: { name: `評分設定${randomUUID()}`, createdBy } },
      versionNo: 1,
      createdBy,
      dimensions: {
        create: [
          { name: '專業能力', description: '專業知識是否正確', weight: 60, sortOrder: 0 },
          { name: '溝通表達', description: '表達是否清楚', weight: 40, sortOrder: 1 },
        ],
      },
    },
  });
  return db.interview.create({
    data: {
      studentId,
      positionVersionId: version.id,
      typeRatioUsed: {},
      globalRuleVersionId: rules.id,
      scoringSchemeId: scheme.id,
      status,
      estimatedCost,
    },
  });
}

/** 一個上架、適用全部系所的職位，加上足夠的備用題；回傳學生出題需要的一切。 */
export async function seedOpenPosition(
  opts: { questionCount?: number; allDepartments?: boolean; departmentIds?: string[] } = {},
) {
  const db = getDb();
  const createdBy = randomUUID();
  const questionCount = opts.questionCount ?? 3;
  const category = await db.positionCategory.create({ data: { name: `類別${randomUUID()}` } });
  const type = await db.questionType.create({ data: { name: `題型${randomUUID()}` } });
  await db.fallbackQuestion.createMany({
    data: Array.from({ length: questionCount + 2 }, (_, i) => ({
      categoryId: category.id,
      questionTypeId: type.id,
      difficulty: 'medium' as const,
      content: `備用題 ${i + 1} ${randomUUID().slice(0, 6)}`,
      createdBy,
    })),
  });
  const allDepartments = opts.allDepartments ?? true;
  const position = await db.position.create({
    data: {
      categoryId: category.id,
      status: 'active',
      allDepartments,
      createdBy,
      departments: {
        create: (opts.departmentIds ?? []).map((departmentId) => ({ departmentId })),
      },
    },
  });
  const version = await db.positionVersion.create({
    data: {
      positionId: position.id,
      versionNo: 1,
      name: '後端工程師',
      description: '負責訂單服務。',
      questionCount,
      typeRatio: { [type.id]: 100 },
      difficulty: 'medium',
      scoringFocus: ['問題分析'],
      departmentIds: { all: allDepartments, ids: opts.departmentIds ?? [] },
      createdBy,
    },
  });
  await db.position.update({ where: { id: position.id }, data: { currentVersionId: version.id } });
  return {
    positionId: position.id,
    versionId: version.id,
    categoryId: category.id,
    typeId: type.id,
  };
}

/** 直接建一場作答中的面試：題目已寫好，第一題尚未顯示。 */
export async function seedInProgress(
  studentId: string,
  position: Awaited<ReturnType<typeof seedOpenPosition>>,
  opts: { questions?: number; startedAt?: Date } = {},
) {
  const db = getDb();
  const interview = await createFullInterview(studentId, 'in_progress', 0);
  await db.interview.update({
    where: { id: interview.id },
    data: { positionVersionId: position.versionId, startedAt: opts.startedAt ?? new Date() },
  });
  await db.interviewQuestion.createMany({
    data: Array.from({ length: opts.questions ?? 3 }, (_, i) => ({
      interviewId: interview.id,
      seq: i + 1,
      questionTypeId: position.typeId,
      content: `第 ${i + 1} 題`,
      source: 'generated' as const,
    })),
  });
  return interview.id;
}
