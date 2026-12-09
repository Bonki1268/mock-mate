import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as listQueue } from '@/app/api/admin/review-queue/route';
import { PATCH as patchReview } from '@/app/api/admin/review-queue/[id]/route';
import { getDb } from '@/server/db';
import { countPendingReviews, listReviewQueue } from '@/server/services/review-queue';
import { REVIEW_NOTE_MAX } from '@/shared/schemas/review';
import { jsonRequest, startMailWorker, stopMailWorker } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';
import { finishInterview } from './helpers/scoring';

beforeAll(startMailWorker);
afterAll(stopMailWorker);

const REASONS = [
  { kind: 'injection_rule', detail: { seqs: [1], rules: [{ id: 'r1', name: '要求滿分' }] } },
];
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function admin(role: 'dept_admin' | 'super_admin', departmentId?: string) {
  const user = await seedUser({ role, departmentId });
  const cookie = (await requestAs(user.id)).headers.get('cookie')!;
  return {
    user,
    actor: { role, userId: user.id, departmentId } as never,
    cookie,
    patch: (id: string, body: unknown) =>
      patchReview(jsonRequest('/x', body, { cookie, method: 'PATCH' }), params(id)),
  };
}

async function flaggedInterview(
  departmentId: string,
  status: 'pending' | 'reviewed' | 'none' = 'pending',
  finishedAt = new Date(),
) {
  const { id } = await finishInterview(['答'], { departmentId });
  await getDb().interview.update({
    where: { id },
    data: {
      status: 'scored',
      totalScore: 77,
      finishedAt,
      reviewStatus: status,
      flagReasons: status === 'none' ? [] : REASONS,
    },
  });
  return id;
}

describe('待檢視清單', () => {
  beforeEach(async () => {
    await resetDb();
    await getDb().$executeRawUnsafe(`DELETE FROM pgboss.job WHERE name = 'score-interview'`);
  });

  it('未處理的在前、已檢視的在後，沒被標記的不列出；帶出標記原因與數量', async () => {
    const dept = await seedDepartment('資工系');
    const reviewed = await flaggedInterview(dept.id, 'reviewed', new Date(Date.now() + 5000));
    const oldPending = await flaggedInterview(dept.id, 'pending', new Date(Date.now() - 5000));
    const newPending = await flaggedInterview(dept.id, 'pending', new Date());
    await flaggedInterview(dept.id, 'none');

    const { actor, cookie } = await admin('super_admin');
    const result = await listReviewQueue(actor, { page: 1, pageSize: 20 });
    expect(result.items.map((i) => i.id)).toEqual([newPending, oldPending, reviewed]);
    expect(result).toMatchObject({ total: 3, pending: 2 });
    expect(result.items[0]).toMatchObject({
      reviewStatus: 'pending',
      totalScore: 77,
      flagReasons: REASONS,
    });

    const res = await listQueue(jsonRequest('/x', undefined, { cookie, method: 'GET' }));
    expect((await res.json()).total).toBe(3);
  });

  it('系所管理員只看得到本系的清單與數量；他系的面試處理起來是 404；學生不能用', async () => {
    const mine = await seedDepartment('資工系');
    const theirs = await seedDepartment('會計系');
    const own = await flaggedInterview(mine.id);
    const foreign = await flaggedInterview(theirs.id);

    const me = await admin('dept_admin', mine.id);
    const list = await listReviewQueue(me.actor, { page: 1, pageSize: 20 });
    expect(list.items.map((i) => i.id)).toEqual([own]);
    expect(await countPendingReviews(me.actor)).toBe(1);

    expect((await me.patch(foreign, { reviewed: true })).status).toBe(404);
    expect(
      (await getDb().interview.findUniqueOrThrow({ where: { id: foreign } })).reviewStatus,
    ).toBe('pending');
    expect((await me.patch(own, { reviewed: true })).status).toBe(200);

    const student = await seedUser({ role: 'student', departmentId: mine.id });
    const cookie = (await requestAs(student.id)).headers.get('cookie')!;
    expect((await listQueue(jsonRequest('/x', undefined, { cookie, method: 'GET' }))).status).toBe(
      403,
    );
    const root = await admin('super_admin');
    expect(await countPendingReviews(root.actor)).toBe(1);
  });

  it('標示已檢視、留備註、排除在統計之外，寫入操作日誌；分數不會被改動', async () => {
    const dept = await seedDepartment('資工系');
    const id = await flaggedInterview(dept.id);
    const me = await admin('dept_admin', dept.id);

    const res = await me.patch(id, {
      reviewNote: '  確認是惡意操縱  ',
      reviewed: true,
      excludedFromStats: true,
      totalScore: 100,
    });
    expect(res.status).toBe(200);
    const row = await getDb().interview.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      reviewStatus: 'reviewed',
      reviewNote: '確認是惡意操縱',
      reviewedBy: me.user.id,
      excludedFromStats: true,
    });
    expect(Number(row.totalScore)).toBe(77);

    const log = await getDb().auditLog.findFirstOrThrow({ where: { action: 'interview.review' } });
    expect(log).toMatchObject({ actorId: me.user.id, targetId: id, departmentId: dept.id });
    expect(log.before).toEqual({
      reviewStatus: 'pending',
      reviewNote: null,
      excludedFromStats: false,
    });
    expect(log.after).toEqual({
      reviewStatus: 'reviewed',
      reviewNote: '確認是惡意操縱',
      excludedFromStats: true,
    });

    // 之後可以取消排除、清掉備註，狀態維持已檢視。
    await me.patch(id, { reviewNote: '', excludedFromStats: false });
    expect(await getDb().interview.findUniqueOrThrow({ where: { id } })).toMatchObject({
      reviewStatus: 'reviewed',
      reviewNote: null,
      excludedFromStats: false,
    });
  });

  it('沒被標記的面試不能處理；備註太長、沒有內容、不是 UUID 都被拒絕', async () => {
    const dept = await seedDepartment('資工系');
    const clean = await flaggedInterview(dept.id, 'none');
    const flagged = await flaggedInterview(dept.id);
    const me = await admin('dept_admin', dept.id);

    expect((await me.patch(clean, { reviewed: true })).status).toBe(409);
    expect(
      (await getDb().interview.findUniqueOrThrow({ where: { id: clean } })).excludedFromStats,
    ).toBe(false);
    expect((await me.patch(flagged, { reviewNote: 'x'.repeat(REVIEW_NOTE_MAX + 1) })).status).toBe(
      400,
    );
    expect((await me.patch(flagged, {})).status).toBe(400);
    expect((await me.patch(flagged, { reviewed: false })).status).toBe(400);
    expect((await me.patch('not-a-uuid', { reviewed: true })).status).toBe(404);
    expect((await me.patch(crypto.randomUUID(), { reviewed: true })).status).toBe(404);
  });
});
