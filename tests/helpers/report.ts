import { randomUUID } from 'node:crypto';
import { getDb } from '@/server/db';
import type { InterviewStatus } from '@/server/generated/prisma/client';
import { seedUser } from './db';

export async function seedReportBase() {
  const db = getDb();
  const createdBy = randomUUID();
  const category = await db.positionCategory.create({ data: { name: '類別' } });
  const rules = await db.globalRuleVersion.create({
    data: { versionNo: 1, bannedTopics: [], tone: 't', createdBy },
  });
  const set = await db.scoringSet.create({
    data: { name: '通用', isDefault: true, createdBy },
  });
  return { createdBy, categoryId: category.id, rulesId: rules.id, setId: set.id };
}

export async function seedScoringSet(base: ReportBase, name: string) {
  return getDb().scoringSet.create({ data: { name, createdBy: base.createdBy } });
}
export type ReportBase = Awaited<ReturnType<typeof seedReportBase>>;

export async function seedScheme(
  base: ReportBase,
  versionNo: number,
  opts: { isCurrent?: boolean; createdAt?: Date; dimensions?: string[]; setId?: string } = {},
) {
  const names = opts.dimensions ?? ['專業能力', '溝通表達'];
  return getDb().scoringScheme.create({
    data: {
      setId: opts.setId ?? base.setId,
      versionNo,
      isCurrent: opts.isCurrent ?? false,
      createdBy: base.createdBy,
      createdAt: opts.createdAt,
      dimensions: {
        create: names.map((name, i) => ({
          name,
          description: name,
          weight: 100 / names.length,
          sortOrder: i,
        })),
      },
    },
    include: { dimensions: true },
  });
}

export async function seedReportPosition(base: ReportBase, name: string) {
  const db = getDb();
  const position = await db.position.create({
    data: { categoryId: base.categoryId, createdBy: base.createdBy },
  });
  const version = await db.positionVersion.create({
    data: {
      positionId: position.id,
      versionNo: 1,
      name,
      description: '描述',
      questionCount: 3,
      typeRatio: {},
      difficulty: 'medium',
      scoringFocus: [],
      departmentIds: { all: true, ids: [] },
      createdBy: base.createdBy,
    },
  });
  return { positionId: position.id, versionId: version.id };
}

export async function seedReportStudent(departmentId: string, cohortId?: string) {
  const user = await seedUser({ role: 'student', departmentId });
  if (cohortId) await getDb().user.update({ where: { id: user.id }, data: { cohortId } });
  return user;
}

export async function seedReportInterview(
  base: ReportBase,
  o: {
    studentId: string | null;
    versionId: string;
    schemeId: string;
    status?: InterviewStatus;
    totalScore?: number | null;
    rating?: number | null;
    startedAt?: Date;
    excludedFromStats?: boolean;
    archivedDepartmentId?: string;
    reviewStatus?: 'none' | 'pending' | 'reviewed';
    scores?: { dimensionId: string; score: number }[];
  },
) {
  const status = o.status ?? 'scored';
  const interview = await getDb().interview.create({
    data: {
      studentId: o.studentId,
      archivedDepartmentId: o.archivedDepartmentId,
      positionVersionId: o.versionId,
      typeRatioUsed: {},
      globalRuleVersionId: base.rulesId,
      scoringSchemeId: o.schemeId,
      status,
      totalScore: o.totalScore === undefined ? (status === 'scored' ? 80 : null) : o.totalScore,
      rating: o.rating,
      startedAt: o.startedAt,
      excludedFromStats: o.excludedFromStats ?? false,
      reviewStatus: o.reviewStatus,
      scores: o.scores
        ? { create: o.scores.map((s) => ({ dimensionId: s.dimensionId, score: s.score })) }
        : undefined,
    },
  });
  return interview.id;
}
