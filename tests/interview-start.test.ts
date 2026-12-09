import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { startInterview } from '@/server/services/interview-start';
import { getHomeData } from '@/server/services/student-home';
import { updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import { aiConfig } from './helpers/ai';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import { createFullInterview, seedInProgress, seedOpenPosition } from './helpers/interview';

beforeEach(resetDb);

const configure = (patch: SettingsPatch) =>
  updateSettings({ role: 'super_admin', userId: randomUUID() as UserId }, patch, {
    ip: '127.0.0.1',
  });

async function setup() {
  const dept = await seedDepartment('資工系');
  const student = await seedUser({ role: 'student', departmentId: dept.id });
  const position = await seedOpenPosition();
  return { dept, student, position };
}

describe('開始面試', () => {
  it('建立出題中的面試，預留預估費用，並備齊規則與評分方案的版本', async () => {
    const { student, position } = await setup();
    await configure({ interview_estimated_cost: 0.07 });
    const result = await startInterview(student.id, position.positionId);
    expect(result.kind).toBe('started');
    if (result.kind !== 'started') return;
    const row = await getDb().interview.findUniqueOrThrow({ where: { id: result.id } });
    expect(row).toMatchObject({
      status: 'generating',
      countsTowardLimit: true,
      positionVersionId: position.versionId,
    });
    expect(Number(row.estimatedCost)).toBeCloseTo(0.07, 6);
    expect(await getDb().globalRuleVersion.count({ where: { isCurrent: true } })).toBe(1);
    expect(await getDb().scoringScheme.count({ where: { isCurrent: true } })).toBe(1);
  });

  it('已有未完成的面試時回傳那一場，不另開新場，連選了別的職位也一樣', async () => {
    const { student, position } = await setup();
    const other = await seedOpenPosition();
    const first = await startInterview(student.id, position.positionId);
    const again = await startInterview(student.id, other.positionId);
    expect(first.kind).toBe('started');
    expect(again).toEqual({ kind: 'existing', id: (first as { id: string }).id });
    expect(await getDb().interview.count()).toBe(1);
  });

  it('同一個學生連按多次，只會開一場', async () => {
    const { student, position } = await setup();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => startInterview(student.id, position.positionId)),
    );
    expect(results.filter((r) => r.kind === 'started')).toHaveLength(1);
    expect(results.filter((r) => r.kind === 'existing')).toHaveLength(5);
    expect(new Set(results.map((r) => (r as { id: string }).id)).size).toBe(1);
    expect(await getDb().interview.count()).toBe(1);
  });

  it('超過續答期限的作答中面試先被標為中途放棄，才開新的一場', async () => {
    const { student, position } = await setup();
    const now = new Date('2026-12-10T12:00:00Z');
    const old = await seedInProgress(student.id, position, {
      startedAt: new Date('2026-12-08T12:00:00Z'),
    });
    const result = await startInterview(student.id, position.positionId, now);
    expect(result.kind).toBe('started');
    expect((await getDb().interview.findUniqueOrThrow({ where: { id: old } })).status).toBe(
      'abandoned',
    );
  });

  it('作答中而且還在續答期限內，回傳那一場', async () => {
    const { student, position } = await setup();
    const open = await seedInProgress(student.id, position);
    expect(await startInterview(student.id, position.positionId)).toEqual({
      kind: 'existing',
      id: open,
    });
  });
});

describe('次數上限（全期累計）', () => {
  it('完成、放棄與很久以前的面試都計次，系統故障不計', async () => {
    const { student, position } = await setup();
    await configure({ interview_limit_per_student: 3 });
    const db = getDb();
    const long = await createFullInterview(student.id, 'scored', 0);
    await db.interview.update({
      where: { id: long.id },
      data: { startedAt: new Date('2025-01-01T00:00:00Z') },
    });
    await createFullInterview(student.id, 'abandoned', 0);
    const failed = await createFullInterview(student.id, 'system_failed', 0);
    await db.interview.update({ where: { id: failed.id }, data: { countsTowardLimit: false } });

    expect((await startInterview(student.id, position.positionId)).kind).toBe('started');
    await db.interview.updateMany({ where: { status: 'generating' }, data: { status: 'scored' } });
    expect(await startInterview(student.id, position.positionId)).toEqual({
      kind: 'limit_reached',
      used: 3,
      limit: 3,
    });
  });

  it('上限設為 0 就不能開始', async () => {
    const { student, position } = await setup();
    await configure({ interview_limit_per_student: 0 });
    expect((await startInterview(student.id, position.positionId)).kind).toBe('limit_reached');
  });
});

describe('預算', () => {
  it('已用費用達到預算且出題路由沒有本地步驟，不能開始', async () => {
    const { student, position } = await setup();
    await configure({ monthly_budget: 1 });
    const other = await seedUser({ role: 'student' });
    await createFullInterview(other.id, 'generating', 1);
    expect((await startInterview(student.id, position.positionId)).kind).toBe('budget_paused');
  });

  it('出題路由有本地步驟時，超過預算仍可開始', async () => {
    const { student, position } = await setup();
    await configure({ monthly_budget: 1 });
    const other = await seedUser({ role: 'student' });
    await createFullInterview(other.id, 'generating', 1);
    await getDb().setting.upsert({
      where: { key: 'ai_config' },
      create: { key: 'ai_config', value: aiConfig('local-then-cloud') },
      update: { value: aiConfig('local-then-cloud') },
    });
    expect((await startInterview(student.id, position.positionId)).kind).toBe('started');
  });

  it('只有出題路由有本地步驟、評分路由只有雲端時，超過預算就暫停（PRD §8）', async () => {
    const { student, position, dept } = await setup();
    await configure({ monthly_budget: 1 });
    const other = await seedUser({ role: 'student' });
    await createFullInterview(other.id, 'generating', 1);
    const mixed = aiConfig('local-then-cloud');
    mixed.routes.scoring = aiConfig('cloud').routes.scoring;
    await getDb().setting.upsert({
      where: { key: 'ai_config' },
      create: { key: 'ai_config', value: mixed },
      update: { value: mixed },
    });
    expect((await startInterview(student.id, position.positionId)).kind).toBe('budget_paused');
    expect((await getHomeData(student.id, dept.id)).budgetPaused).toBe(true);
  });

  it('出題與評分路由都有本地步驟時，首頁不顯示暫停', async () => {
    const { student, dept } = await setup();
    await configure({ monthly_budget: 1 });
    const other = await seedUser({ role: 'student' });
    await createFullInterview(other.id, 'generating', 1);
    const local = aiConfig('local-then-cloud');
    await getDb().setting.upsert({
      where: { key: 'ai_config' },
      create: { key: 'ai_config', value: local },
      update: { value: local },
    });
    expect((await getHomeData(student.id, dept.id)).budgetPaused).toBe(false);
  });

  it('多位學生搶最後的預算，只有放得下的人開得成', async () => {
    const position = await seedOpenPosition();
    await configure({ monthly_budget: 0.1, interview_estimated_cost: 0.05 });
    const students = await Promise.all(
      Array.from({ length: 8 }, () => seedUser({ role: 'student' })),
    );
    const results = await Promise.all(
      students.map((s) => startInterview(s.id, position.positionId)),
    );
    expect(results.filter((r) => r.kind === 'started')).toHaveLength(2);
    expect(results.filter((r) => r.kind === 'budget_paused')).toHaveLength(6);
    expect(await getDb().interview.count({ where: { status: 'generating' } })).toBe(2);
  });
});

describe('職位', () => {
  it('停用、沒有目前版本、不適用本系、不是合法 ID 的職位都開不了', async () => {
    const { student, dept } = await setup();
    const elsewhere = await seedDepartment('企管系');
    const disabled = await seedOpenPosition();
    await getDb().position.update({
      where: { id: disabled.positionId },
      data: { status: 'disabled' },
    });
    const notMine = await seedOpenPosition({
      allDepartments: false,
      departmentIds: [elsewhere.id],
    });
    const bare = await seedOpenPosition();
    await getDb().position.update({
      where: { id: bare.positionId },
      data: { currentVersionId: null },
    });

    for (const id of [
      disabled.positionId,
      notMine.positionId,
      bare.positionId,
      'nope',
      randomUUID(),
    ]) {
      expect(await startInterview(student.id, id)).toEqual({ kind: 'position_unavailable' });
    }
    const mine = await seedOpenPosition({ allDepartments: false, departmentIds: [dept.id] });
    expect((await startInterview(student.id, mine.positionId)).kind).toBe('started');
  });
});
