import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { FakeProvider } from '@/server/ai/fake-provider';
import { ProviderError } from '@/server/ai/provider';
import { AppError } from '@/server/errors';
import { cohortLabels, seedInitial } from '@/server/seed/initial';
import { EXAMPLE_POSITION, SEED_CATEGORIES, SEED_QUESTION_TYPES } from '@/server/seed/data';
import { updateCohort } from '@/server/services/options';
import { generateForInterview } from '@/server/services/interview-generation';
import { startInterview } from '@/server/services/interview-start';
import { setPositionStatus } from '@/server/services/positions';
import { saveScoringSet } from '@/server/services/scoring-sets';
import { updateFallback } from '@/server/services/fallback';
import type { UserId } from '@/shared/ids';
import { routerDeps } from './helpers/ai';
import { resetDb, seedDepartment, seedUser } from './helpers/db';

const NOW = new Date('2026-12-10T06:00:00Z');
const ip = { ip: 'test' };

beforeEach(resetDb);

const counts = async () => {
  const db = getDb();
  return {
    types: await db.questionType.count(),
    categories: await db.positionCategory.count(),
    fallback: await db.fallbackQuestion.count(),
    positions: await db.position.count(),
    versions: await db.positionVersion.count(),
    cohorts: await db.cohort.count(),
    schemes: await db.scoringScheme.count(),
  };
};

async function asSuperAdmin() {
  const admin = await seedUser({ role: 'super_admin' });
  return { role: 'super_admin' as const, userId: admin.id as UserId };
}

const FALLBACK_PER_CATEGORY = SEED_CATEGORIES.map((c) =>
  Object.values(c.fallback).reduce((n, q) => n + q.length, 0),
);

describe('屆別名稱', () => {
  it.each([
    ['2026-12-10T06:00:00Z', ['116 屆', '117 屆']],
    ['2027-03-01T00:00:00Z', ['116 屆', '117 屆']],
    ['2027-07-31T15:59:00Z', ['116 屆', '117 屆']],
    ['2027-07-31T16:00:00Z', ['117 屆', '118 屆']],
  ])('%s 的目前與下一屆是 %j（台北時間，8 月起算新學年）', (at, expected) => {
    expect(cohortLabels(new Date(at))).toEqual(expected);
  });
});

describe('初始資料', () => {
  it('沒有超級管理員時什麼都不建立', async () => {
    await expect(seedInitial(NOW)).rejects.toBeInstanceOf(AppError);
    expect(await counts()).toEqual({
      types: 0,
      categories: 0,
      fallback: 0,
      positions: 0,
      versions: 0,
      cohorts: 0,
      schemes: 0,
    });
  });

  it('建立題型、類別、備用題、上架的範例職位、預設評分維度與兩個屆別，並寫入操作日誌', async () => {
    const admin = await asSuperAdmin();
    const { created, skipped } = await seedInitial(NOW);

    expect(created).toEqual({
      questionTypes: SEED_QUESTION_TYPES.length,
      categories: SEED_CATEGORIES.length,
      fallbackQuestions: FALLBACK_PER_CATEGORY.reduce((a, b) => a + b, 0),
      positions: SEED_CATEGORIES.length,
      cohorts: 2,
      scoringScheme: true,
    });
    expect(skipped).toEqual([]);

    const db = getDb();
    expect(
      (await db.cohort.findMany({ orderBy: { label: 'asc' } })).map((c) => [c.label, c.isActive]),
    ).toEqual([
      ['116 屆', true],
      ['117 屆', true],
    ]);
    expect(await db.department.count()).toBe(0);

    const positions = await db.position.findMany({ include: { currentVersion: true } });
    expect(positions.map((p) => [p.status, p.allDepartments, p.currentVersion?.versionNo])).toEqual(
      SEED_CATEGORIES.map(() => ['active', true, 1]),
    );
    expect(positions[0]!.currentVersion).toMatchObject({
      questionCount: EXAMPLE_POSITION.questionCount,
      difficulty: EXAMPLE_POSITION.difficulty,
      createdBy: admin.userId,
    });

    const scheme = await db.scoringScheme.findFirstOrThrow({
      where: { isCurrent: true },
      include: { dimensions: true },
    });
    expect(scheme.dimensions.reduce((n, d) => n + Number(d.weight), 0)).toBe(100);

    const audit = await db.auditLog.findMany({ select: { action: true, actorId: true, ip: true } });
    const actions = new Set(audit.map((a) => a.action));
    for (const action of [
      'question_type.create',
      'category.create',
      'fallback.create',
      'position.create',
      'position.publish',
      'cohort.create',
      'scoring_scheme.seed',
    ]) {
      expect(actions).toContain(action);
    }
    expect(audit.every((a) => a.actorId === admin.userId && a.ip === 'cli')).toBe(true);
  });

  it('重複執行不會新增或改動任何資料', async () => {
    await asSuperAdmin();
    await seedInitial(NOW);
    const db = getDb();
    const before = {
      counts: await counts(),
      audit: await db.auditLog.count(),
      fallbackIds: (await db.fallbackQuestion.findMany({ select: { id: true } })).map((r) => r.id),
    };

    const { created, skipped } = await seedInitial(NOW);
    expect(created).toEqual({
      questionTypes: 0,
      categories: 0,
      fallbackQuestions: 0,
      positions: 0,
      cohorts: 0,
      scoringScheme: false,
    });
    expect(skipped.length).toBeGreaterThan(0);
    expect(await counts()).toEqual(before.counts);
    expect(await db.auditLog.count()).toBe(before.audit);
    expect((await db.fallbackQuestion.findMany({ select: { id: true } })).map((r) => r.id)).toEqual(
      before.fallbackIds,
    );
  });

  it('管理員改過、停用過的資料，重跑時原樣保留', async () => {
    const admin = await asSuperAdmin();
    await seedInitial(NOW);
    const db = getDb();

    const [question, other] = await db.fallbackQuestion.findMany({
      orderBy: { id: 'asc' },
      take: 2,
    });
    await updateFallback(admin, question!.id, { content: '管理員改寫過的題目' }, ip);
    await updateFallback(admin, other!.id, { isActive: false, confirmShortage: true }, ip);

    const position = await db.position.findFirstOrThrow({ include: { currentVersion: true } });
    await setPositionStatus(
      admin,
      position.id,
      { status: 'disabled', baseVersionId: position.currentVersionId! },
      ip,
    );

    const cohort = await db.cohort.findFirstOrThrow({ where: { label: '117 屆' } });
    await updateCohort(admin, cohort.id, { isActive: false }, ip);

    const scheme = await db.scoringScheme.findFirstOrThrow({
      where: { isCurrent: true },
      include: { dimensions: true },
    });
    await saveScoringSet(
      admin,
      scheme.setId,
      {
        baseVersionId: scheme.id,
        dimensions: [{ name: '管理員自己的維度', description: '只有一個維度', weight: 100 }],
      },
      ip,
    );
    const before = await counts();

    const { created } = await seedInitial(NOW);

    expect(created).toMatchObject({ fallbackQuestions: 0, positions: 0, cohorts: 0 });
    expect(created.scoringScheme).toBe(false);
    expect(await counts()).toEqual(before);
    expect(
      (await db.fallbackQuestion.findUniqueOrThrow({ where: { id: question!.id } })).content,
    ).toBe('管理員改寫過的題目');
    expect(
      (await db.fallbackQuestion.findUniqueOrThrow({ where: { id: other!.id } })).isActive,
    ).toBe(false);
    expect((await db.position.findUniqueOrThrow({ where: { id: position.id } })).status).toBe(
      'disabled',
    );
    expect((await db.cohort.findUniqueOrThrow({ where: { id: cohort.id } })).isActive).toBe(false);
    const current = await db.scoringScheme.findFirstOrThrow({
      where: { isCurrent: true },
      include: { dimensions: true },
    });
    expect(current.dimensions.map((d) => d.name)).toEqual(['管理員自己的維度']);
  });

  it('管理員已經建立的類別與題型：有備用題的組合不補題，其餘照補', async () => {
    const admin = await asSuperAdmin();
    const db = getDb();
    const first = SEED_CATEGORIES[0]!;
    const type = await db.questionType.create({ data: { name: '技術', sortOrder: 0 } });
    const category = await db.positionCategory.create({ data: { name: first.name } });
    await db.fallbackQuestion.create({
      data: {
        categoryId: category.id,
        questionTypeId: type.id,
        difficulty: 'hard',
        content: '管理員自己寫的技術題',
        createdBy: admin.userId,
      },
    });

    await seedInitial(NOW);

    expect(await db.questionType.count({ where: { name: '技術' } })).toBe(1);
    expect(await db.positionCategory.count({ where: { name: first.name } })).toBe(1);
    const mine = await db.fallbackQuestion.count({
      where: { categoryId: category.id, questionTypeId: type.id },
    });
    expect(mine).toBe(1);
    const total = await db.fallbackQuestion.count({ where: { categoryId: category.id } });
    expect(total).toBe(1 + first.fallback.行為.length + first.fallback.情境.length);
  });

  it('上次中途中斷只留下部分種子題時，重跑會補齊缺的題目', async () => {
    const admin = await asSuperAdmin();
    const db = getDb();
    const first = SEED_CATEGORIES[0]!;
    const seedTech = first.fallback.技術;
    const type = await db.questionType.create({ data: { name: '技術', sortOrder: 0 } });
    const category = await db.positionCategory.create({ data: { name: first.name } });
    for (const content of seedTech.slice(0, 2)) {
      await db.fallbackQuestion.create({
        data: {
          categoryId: category.id,
          questionTypeId: type.id,
          difficulty: 'medium',
          content,
          createdBy: admin.userId,
        },
      });
    }

    await seedInitial(NOW);

    const tech = await db.fallbackQuestion.findMany({
      where: { categoryId: category.id, questionTypeId: type.id },
      select: { content: true },
    });
    expect(tech.map((q) => q.content).sort()).toEqual([...seedTech].sort());
  });

  it('範例職位已經建立但沒有上架時，重跑會在報告裡提醒', async () => {
    await asSuperAdmin();
    const db = getDb();
    await seedInitial(NOW);
    const first = SEED_CATEGORIES[0]!;
    await db.position.updateMany({
      where: { currentVersion: { name: first.position.name } },
      data: { status: 'disabled' },
    });

    const { created, skipped } = await seedInitial(NOW);

    expect(created.positions).toBe(0);
    expect(skipped).toContain(`「${first.position.name}」已經存在但沒有上架，請到後台確認後上架`);
  });

  it('範例職位只靠備用題就能開始並完成出題，不呼叫 AI', async () => {
    await asSuperAdmin();
    await seedInitial(NOW);
    const db = getDb();
    const department = await seedDepartment('任一系所');
    const student = await seedUser({ role: 'student', departmentId: department.id });

    const positions = await db.position.findMany({ include: { currentVersion: true } });
    expect(positions).toHaveLength(SEED_CATEGORIES.length);
    const types = await db.questionType.findMany();
    const typeName = new Map(types.map((t) => [t.id, t.name]));

    for (const position of positions) {
      const started = await startInterview(student.id, position.id);
      if (started.kind !== 'started') throw new Error(`沒開成：${started.kind}`);
      // 每個服務商都失敗：整場只能靠備用題。
      const down = new FakeProvider(() => {
        throw new ProviderError('error', '模擬 AI 無法使用');
      });
      expect(await generateForInterview(started.id, routerDeps({ anthropic: down }))).toBe(
        'in_progress',
      );

      const interview = await db.interview.findUniqueOrThrow({
        where: { id: started.id },
        include: { questions: true },
      });
      expect(interview.usedFallback).toBe(true);
      expect(interview.questions).toHaveLength(EXAMPLE_POSITION.questionCount);
      expect(interview.questions.every((q) => q.source === 'fallback')).toBe(true);
      const byType: Record<string, number> = {};
      for (const q of interview.questions) {
        const name = typeName.get(q.questionTypeId)!;
        byType[name] = (byType[name] ?? 0) + 1;
      }
      expect(byType).toEqual({ 技術: 4, 行為: 4, 情境: 2 });
      expect(new Set(interview.questions.map((q) => q.content)).size).toBe(
        EXAMPLE_POSITION.questionCount,
      );
      // 換下一個職位前，讓這一場結束，學生才能再開始。
      await db.interview.update({ where: { id: started.id }, data: { status: 'abandoned' } });
    }
  });
});
