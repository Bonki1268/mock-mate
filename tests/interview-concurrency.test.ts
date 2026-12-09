import { beforeEach, describe, expect, it } from 'vitest';
import { getInterview, saveDraft } from '@/server/services/interviews';
import { resetDb, seedUser } from './helpers/db';
import { seedInProgress, seedOpenPosition } from './helpers/interview';

beforeEach(resetDb);

const T0 = new Date('2026-12-10T08:00:00Z');
const STUDENTS = 15;

describe('同時有很多學生作答', () => {
  it('讀取與存草稿的人數超過連線池大小，每個請求都在交易逾時之前完成', async () => {
    const position = await seedOpenPosition();
    const active = [];
    for (let i = 0; i < STUDENTS; i++) {
      const student = await seedUser({ role: 'student' });
      active.push({ student, id: await seedInProgress(student.id, position, { startedAt: T0 }) });
    }

    const started = Date.now();
    const views = await Promise.all(active.map((a) => getInterview(a.student.id, a.id, T0)));
    const saves = await Promise.all(
      active.map((a, i) => saveDraft(a.student.id, a.id, { seq: 1, text: `草稿 ${i}` }, T0)),
    );

    expect(views.every((v) => v.status === 'in_progress')).toBe(true);
    expect(saves).toEqual(Array.from({ length: STUDENTS }, () => ({ saved: true })));
    expect(Date.now() - started).toBeLessThan(2500);
  });
});
