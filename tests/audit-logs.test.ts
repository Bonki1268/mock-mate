import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listRoute } from '@/app/api/admin/audit-logs/route';
import { getDb } from '@/server/db';
import { jsonRequest } from './helpers/app';
import { requestAs, resetDb, seedDepartment, seedUser } from './helpers/db';

beforeEach(resetDb);

const cookieOf = async (userId: string) => (await requestAs(userId)).headers.get('cookie')!;
const get = (cookie: string | undefined, qs = '') =>
  listRoute(jsonRequest(`/api/admin/audit-logs${qs}`, undefined, { method: 'GET', cookie }));
type Item = { action: string; actorEmail: string | null; before: unknown; after: unknown };
const items = async (res: Response) => ((await res.json()) as { items: Item[] }).items;

async function setup() {
  const [cs, mgmt] = await Promise.all([seedDepartment('資工系'), seedDepartment('企管系')]);
  const root = await seedUser({ role: 'super_admin' });
  const csAdmin = await seedUser({ role: 'dept_admin', departmentId: cs.id });
  const mgmtAdmin = await seedUser({ role: 'dept_admin', departmentId: mgmt.id });
  const db = getDb();
  const at = (iso: string) => new Date(iso);
  const mk = (
    actorId: string | null,
    action: string,
    targetType: string,
    createdAt: string,
    departmentId?: string,
    extra: { before?: object; after?: object } = {},
  ) =>
    db.auditLog.create({
      data: {
        actorId,
        action,
        targetType,
        departmentId,
        ip: '1.1.1.1',
        createdAt: at(createdAt),
        ...extra,
      },
    });
  await mk(root.id, 'settings.update', 'settings', '2026-12-10T10:00:00+08:00', undefined, {
    before: { monthly_budget: 50 },
    after: { monthly_budget: 80 },
  });
  await mk(root.id, 'settings.restore', 'setting_version', '2026-12-12T10:00:00+08:00');
  await mk(csAdmin.id, 'student.update', 'user', '2026-12-14T10:00:00+08:00', cs.id);
  await mk(mgmtAdmin.id, 'student.update', 'user', '2026-12-15T10:00:00+08:00', mgmt.id);
  await mk(null, 'interview.flag', 'interview', '2026-12-16T10:00:00+08:00', cs.id);
  await mk(root.id, 'report.export', 'report', '2026-12-17T23:30:00+08:00', cs.id);
  return {
    cs,
    root,
    csAdmin,
    mgmtAdmin,
    rootCookie: await cookieOf(root.id),
    csCookie: await cookieOf(csAdmin.id),
  };
}

describe('操作日誌（OPS-02）', () => {
  it('超級管理員看到全部，新的在前，系統自己做的事沒有操作者', async () => {
    const { rootCookie, root } = await setup();
    const list = await items(await get(rootCookie));
    expect(list.map((i) => i.action)).toEqual([
      'report.export',
      'interview.flag',
      'student.update',
      'student.update',
      'settings.restore',
      'settings.update',
    ]);
    expect(list[0]!.actorEmail).toBe(root.email);
    expect(list[1]!.actorEmail).toBeNull();
  });

  it('系所管理員只看得到本系的紀錄，沒有系所的全站紀錄與他系的都看不到', async () => {
    const { csCookie } = await setup();
    const list = await items(await get(csCookie));
    expect(list.map((i) => i.action).sort()).toEqual([
      'interview.flag',
      'report.export',
      'student.update',
    ]);
    const res = await get(csCookie, '?action=settings');
    expect(await items(res)).toEqual([]);
  });

  it('依日期範圍篩選（台北時間，含結束當天）', async () => {
    const { rootCookie } = await setup();
    const range = await items(await get(rootCookie, '?from=2026-12-12&to=2026-12-14'));
    expect(range.map((i) => i.action)).toEqual(['student.update', 'settings.restore']);
    const lastDay = await items(await get(rootCookie, '?from=2026-12-17&to=2026-12-17'));
    expect(lastDay.map((i) => i.action)).toEqual(['report.export']);
  });

  it('依操作者信箱、動作開頭與對象類型篩選，可以組合', async () => {
    const { rootCookie, csAdmin } = await setup();
    const byActor = await items(await get(rootCookie, `?actor=${csAdmin.email.slice(0, 12)}`));
    expect(byActor.map((i) => i.action)).toEqual(['student.update']);
    const byPrefix = await items(await get(rootCookie, '?action=settings.'));
    expect(byPrefix.map((i) => i.action)).toEqual(['settings.restore', 'settings.update']);
    const exact = await items(await get(rootCookie, '?action=settings.update'));
    expect(exact).toHaveLength(1);
    expect(exact[0]).toMatchObject({
      before: { monthly_budget: 50 },
      after: { monthly_budget: 80 },
    });
    const byType = await items(await get(rootCookie, '?targetType=report&action=report'));
    expect(byType.map((i) => i.action)).toEqual(['report.export']);
    expect(await items(await get(rootCookie, '?targetType=user&action=settings'))).toEqual([]);
    expect(await items(await get(rootCookie, '?actor=nobody-here'))).toEqual([]);
  });

  it('分頁：total 是符合條件的總數', async () => {
    const { rootCookie } = await setup();
    const res = await get(rootCookie, '?pageSize=4&page=2');
    const body = (await res.json()) as { total: number; items: Item[] };
    expect(body.total).toBe(6);
    expect(body.items.map((i) => i.action)).toEqual(['settings.restore', 'settings.update']);
  });

  it('日期格式不對或結束早於開始回 400；學生與未登入不能看', async () => {
    const { rootCookie } = await setup();
    expect((await get(rootCookie, '?from=yesterday')).status).toBe(400);
    expect((await get(rootCookie, '?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    const student = await seedUser({
      role: 'student',
      departmentId: (await seedDepartment('x')).id,
    });
    expect((await get(await cookieOf(student.id))).status).toBe(403);
    expect((await get(undefined)).status).toBe(401);
  });
});
