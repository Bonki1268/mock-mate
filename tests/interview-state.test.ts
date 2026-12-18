import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { ensureCurrentGlobalRules } from '@/server/services/global-rules';
import { transitionInterview } from '@/server/services/interview-state';
import { ensureDefaultScoringVersion } from '@/server/services/scoring-sets';
import { DEFAULT_BANNED_TOPICS, DEFAULT_TONE } from '@/shared/ai/default-rules';
import { INTERVIEW_STATUSES, TRANSITIONS, canTransition } from '@/shared/interviews/status';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';
import { resetDb, seedUser } from './helpers/db';
import { createFullInterview } from './helpers/interview';

beforeEach(resetDb);

describe('面試狀態表', () => {
  it('只有表上的轉換成立，其他一律不行', () => {
    const allowed = new Set([
      'generating>in_progress',
      'generating>system_failed',
      'in_progress>scoring',
      'in_progress>abandoned',
      'scoring>scored',
      'scoring>score_failed',
      'score_failed>scoring',
    ]);
    for (const from of INTERVIEW_STATUSES) {
      for (const to of INTERVIEW_STATUSES) {
        expect(canTransition(from, to), `${from} > ${to}`).toBe(allowed.has(`${from}>${to}`));
      }
    }
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...INTERVIEW_STATUSES].sort());
  });

  it('更新只在目前狀態還是 from 時生效，輸的一方回傳 false 且不改資料', async () => {
    const student = await seedUser({ role: 'student' });
    const { id } = await createFullInterview(student.id, 'generating', 0);
    const db = getDb();
    const [a, b] = await Promise.all([
      db.$transaction((tx) => transitionInterview(tx, id, 'generating', 'in_progress')),
      db.$transaction((tx) =>
        transitionInterview(tx, id, 'generating', 'system_failed', { countsTowardLimit: false }),
      ),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const row = await db.interview.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe(a ? 'in_progress' : 'system_failed');
    expect(row.countsTowardLimit).toBe(a);
  });

  it('帶了 guard 的轉換在條件不符時回傳 false，不改資料', async () => {
    const student = await seedUser({ role: 'student' });
    const { id } = await createFullInterview(student.id, 'scoring', 1);
    const db = getDb();
    const miss = await db.$transaction((tx) =>
      transitionInterview(tx, id, 'scoring', 'scored', {}, { scoringRound: 99 }),
    );
    expect(miss).toBe(false);
    expect((await db.interview.findUniqueOrThrow({ where: { id } })).status).toBe('scoring');
  });

  it('表外的轉換是程式錯誤，不碰資料庫', async () => {
    const student = await seedUser({ role: 'student' });
    const { id } = await createFullInterview(student.id, 'generating', 0);
    await expect(
      getDb().$transaction((tx) => transitionInterview(tx, id, 'generating', 'scoring')),
    ).rejects.toThrow('不能從 generating 轉成 scoring');
    expect((await getDb().interview.findUniqueOrThrow({ where: { id } })).status).toBe(
      'generating',
    );
  });
});

describe('預設的版本資料', () => {
  it('沒有全域規則時寫入第 1 版，重複與同時呼叫都只有一個目前版本', async () => {
    const db = getDb();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => db.$transaction((tx) => ensureCurrentGlobalRules(tx))),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    const rows = await db.globalRuleVersion.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ versionNo: 1, isCurrent: true, tone: DEFAULT_TONE });
    expect(rows[0]!.bannedTopics).toHaveLength(DEFAULT_BANNED_TOPICS.length);
  });

  it('已有目前的全域規則時原樣使用', async () => {
    const db = getDb();
    const mine = await db.globalRuleVersion.create({
      data: {
        versionNo: 7,
        tone: '自訂',
        bannedTopics: [],
        isCurrent: true,
        createdBy: '00000000-0000-0000-0000-000000000001',
      },
    });
    expect((await db.$transaction((tx) => ensureCurrentGlobalRules(tx))).id).toBe(mine.id);
    expect(await db.globalRuleVersion.count()).toBe(1);
  });

  it('沒有評分設定時建立全站預設「通用」與它的第 1 版：四個維度、權重合計 100', async () => {
    const db = getDb();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => db.$transaction((tx) => ensureDefaultScoringVersion(tx))),
    );
    expect(new Set(results.map((r) => r.version.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const scheme = await db.scoringScheme.findFirstOrThrow({
      include: { dimensions: true, set: true },
    });
    expect(scheme).toMatchObject({ versionNo: 1, isCurrent: true });
    expect(scheme.set).toMatchObject({ name: '通用', isDefault: true, isActive: true });
    expect(scheme.dimensions.map((d) => d.name).sort()).toEqual(
      DEFAULT_DIMENSIONS.map((d) => d.name).sort(),
    );
    expect(scheme.dimensions.reduce((sum, d) => sum + Number(d.weight), 0)).toBe(100);
    expect(await db.scoringScheme.count()).toBe(1);
  });

  it('資料庫擋下同一套的第二個目前版本與第二套全站預設；不同套各有自己的目前版本與版本序號', async () => {
    const db = getDb();
    const createdBy = '00000000-0000-0000-0000-000000000001';
    const a = await db.scoringSet.create({ data: { name: '甲', isDefault: true, createdBy } });
    const b = await db.scoringSet.create({ data: { name: '乙', createdBy } });
    const data = { createdBy, isCurrent: true };
    await db.scoringScheme.create({ data: { ...data, setId: a.id, versionNo: 1 } });
    await expect(
      db.scoringScheme.create({ data: { ...data, setId: a.id, versionNo: 2 } }),
    ).rejects.toThrow();
    await db.scoringScheme.create({ data: { ...data, setId: b.id, versionNo: 1 } });
    await expect(
      db.scoringSet.create({ data: { name: '丙', isDefault: true, createdBy } }),
    ).rejects.toThrow();
  });
});
