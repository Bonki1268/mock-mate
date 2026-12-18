import { randomUUID } from 'node:crypto';
import { getDb } from '@/server/db';
import {
  GET as getPositionRoute,
  PUT as putPositionRoute,
} from '@/app/api/admin/positions/[id]/route';
import {
  GET as listPositionsRoute,
  POST as createPositionRoute,
} from '@/app/api/admin/positions/route';
import { POST as restoreRoute } from '@/app/api/admin/positions/[id]/restore/route';
import { PUT as statusRoute } from '@/app/api/admin/positions/[id]/status/route';
import { GET as versionsRoute } from '@/app/api/admin/positions/[id]/versions/route';
import { jsonRequest } from './app';
import { requestAs, seedDepartment, seedUser } from './db';

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

export async function seedType(name: string, sortOrder = 0, isActive = true) {
  return getDb().questionType.create({ data: { name, sortOrder, isActive } });
}

export async function seedCategory(name = '軟體工程', isActive = true) {
  return getDb().positionCategory.create({ data: { name, isActive } });
}

export async function seedFallback(opts: {
  categoryId: string;
  typeId: string;
  count?: number;
  difficulty?: 'easy' | 'medium' | 'hard';
  isActive?: boolean;
  ownerDepartmentId?: string;
}) {
  const rows = Array.from({ length: opts.count ?? 1 }, (_, i) => ({
    categoryId: opts.categoryId,
    questionTypeId: opts.typeId,
    difficulty: opts.difficulty ?? 'medium',
    content: `備用題 ${randomUUID().slice(0, 8)} ${i}`,
    isActive: opts.isActive ?? true,
    ownerDepartmentId: opts.ownerDepartmentId,
    createdBy: randomUUID(),
  }));
  await getDb().fallbackQuestion.createMany({ data: rows });
}

export async function cookieFor(userId: string) {
  return (await requestAs(userId)).headers.get('cookie')!;
}

export async function superCookie() {
  return cookieFor((await seedUser({ role: 'super_admin' })).id);
}

/** 系所管理員；flag 為 true 時 sAdmin 已開放本系維護職位庫。 */
export async function deptAdmin(name: string, allowPositionEdit: boolean) {
  const dept = await seedDepartment(name);
  await getDb().department.update({ where: { id: dept.id }, data: { allowPositionEdit } });
  const user = await seedUser({ role: 'dept_admin', departmentId: dept.id });
  return { dept, user, cookie: await cookieFor(user.id) };
}

export type Input = {
  name: string;
  categoryId: string;
  allDepartments: boolean;
  departmentIds: string[];
  description: string;
  questionCount: number;
  typeRatio: { typeId: string; percent: number }[] | null;
  difficulty: 'easy' | 'medium' | 'hard';
  scoringFocus: string[];
  mustAsk?: { questionTypeId: string; content: string }[];
  featuredPerInterview?: number | null;
};

export function positionInput(
  base: { categoryId: string; typeIds: string[] },
  over: Partial<Input> = {},
): Input {
  return {
    name: '後端工程師',
    categoryId: base.categoryId,
    allDepartments: true,
    departmentIds: [],
    description: '負責後端服務的設計與維護。',
    questionCount: 4,
    typeRatio: base.typeIds.map((typeId, i) => ({
      typeId,
      percent: Math.floor(100 / base.typeIds.length) + (i === 0 ? 100 % base.typeIds.length : 0),
    })),
    difficulty: 'medium',
    scoringFocus: ['問題分析', '溝通表達'],
    ...over,
  };
}

export async function json<T = Record<string, never>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export const api = {
  create: (cookie: string, body: unknown) =>
    createPositionRoute(jsonRequest('/api/admin/positions', body, { cookie })),
  list: (cookie: string, query = '') =>
    listPositionsRoute(
      new Request(`http://localhost/api/admin/positions${query}`, { headers: { cookie } }),
    ),
  get: (cookie: string, id: string) =>
    getPositionRoute(new Request('http://localhost/x', { headers: { cookie } }), params(id)),
  save: (cookie: string, id: string, body: unknown) =>
    putPositionRoute(jsonRequest('/x', body, { cookie, method: 'PUT' }), params(id)),
  status: (cookie: string, id: string, body: unknown) =>
    statusRoute(jsonRequest('/x', body, { cookie, method: 'PUT' }), params(id)),
  restore: (cookie: string, id: string, body: unknown) =>
    restoreRoute(jsonRequest('/x', body, { cookie }), params(id)),
  versions: (cookie: string, id: string) =>
    versionsRoute(new Request('http://localhost/x', { headers: { cookie } }), params(id)),
};

/** 建一個職位並回傳 id 與第一版的 id。 */
export async function createPosition(cookie: string, input: Input) {
  const res = await api.create(cookie, input);
  if (res.status !== 201) throw new Error(`建立職位失敗：${res.status} ${await res.text()}`);
  return json<{ id: string; versionId: string; versionNo: number }>(res);
}
