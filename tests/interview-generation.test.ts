import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { loadRouterDeps } from '@/server/ai/deps';
import { FakeProvider } from '@/server/ai/fake-provider';
import { readAllocation } from '@/server/ai/prompt';
import { ProviderError, type LLMProvider } from '@/server/ai/provider';
import { generateForInterview } from '@/server/services/interview-generation';
import {
  MAX_QUEUE_WAIT_MS,
  generationTimeoutMs,
  sweepInterviews,
} from '@/server/services/interview-sweep';
import { startInterview } from '@/server/services/interview-start';
import { getInterview, saveDraft } from '@/server/services/interviews';
import { getSetting, updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import { DEFAULT_MAIL_TEMPLATES } from '@/shared/schemas/mail';
import { aiConfig, routerDeps, stubProvider } from './helpers/ai';
import { configureMail, startMailWorker, stopMailWorker } from './helpers/app';
import { resetDb, seedUser } from './helpers/db';
import { seedInProgress, seedOpenPosition } from './helpers/interview';
import { mailCount, waitForMail } from './helpers/mailpit';

beforeAll(startMailWorker);
afterAll(stopMailWorker);
beforeEach(async () => {
  await resetDb();
  await configureMail();
});

const configure = (patch: SettingsPatch) =>
  updateSettings({ role: 'super_admin', userId: randomUUID() as UserId }, patch, {
    ip: '127.0.0.1',
  });

async function startOne(opts: Parameters<typeof seedOpenPosition>[0] = {}) {
  const student = await seedUser({ role: 'student' });
  const position = await seedOpenPosition(opts);
  const result = await startInterview(student.id, position.positionId);
  if (result.kind !== 'started') throw new Error(`沒開成：${result.kind}`);
  return { student, position, id: result.id };
}

const good = new FakeProvider((req) => ({
  questions: readAllocation(req.user).flatMap(({ typeKey, count }) =>
    Array.from({ length: count }, (_, i) => ({ typeKey, content: `AI 題 ${typeKey}-${i}` })),
  ),
}));
const broken = () =>
  new FakeProvider(() => {
    throw new ProviderError('error', '模擬失敗');
  });

const interview = (id: string) =>
  getDb().interview.findUniqueOrThrow({ where: { id }, include: { questions: true } });

describe('出題工作', () => {
  it('寫入題目、提示詞與模型，面試進入作答中', async () => {
    const { id } = await startOne();
    expect(await generateForInterview(id, routerDeps({ anthropic: good }))).toBe('in_progress');
    const row = await interview(id);
    expect(row).toMatchObject({
      status: 'in_progress',
      usedFallback: false,
      modelName: 'claude-opus-5-5',
      countsTowardLimit: true,
    });
    expect(row.promptText).toContain('總共出 3 題');
    expect(row.questions.map((q) => [q.seq, q.source]).sort()).toEqual([
      [1, 'generated'],
      [2, 'generated'],
      [3, 'generated'],
    ]);
    expect(row.questions.every((q) => q.shownAt === null)).toBe(true);
  });

  it('必問題排第一題，類別設定的精選題也放進來，每題記下來源', async () => {
    const student = await seedUser({ role: 'student' });
    const position = await seedOpenPosition({ questionCount: 4 });
    const db = getDb();
    await db.positionVersion.update({
      where: { id: position.versionId },
      data: {
        mustAsk: [{ questionTypeId: position.typeId, content: '必問：為什麼想做這份工作？' }],
      },
    });
    await db.positionCategory.update({
      where: { id: position.categoryId },
      data: { featuredPerInterview: 1 },
    });
    await db.featuredQuestion.create({
      data: {
        categoryId: position.categoryId,
        questionTypeId: position.typeId,
        difficulty: 'medium',
        content: '精選：說一次你學新技術的經驗。',
        createdBy: student.id,
      },
    });
    const result = await startInterview(student.id, position.positionId);
    if (result.kind !== 'started') throw new Error(result.kind);
    await generateForInterview(result.id, routerDeps({ anthropic: good }));
    const row = await interview(result.id);
    const questions = row.questions.sort((a, b) => a.seq - b.seq);
    expect(questions.map((q) => q.source)).toEqual([
      'must_ask',
      'featured',
      'generated',
      'generated',
    ]);
    expect(questions[0]!.content).toBe('必問：為什麼想做這份工作？');
    expect(row.usedFallback).toBe(false);
  });

  it('類別必問題在面試開始時記下：之後改類別，這一場仍問開始時的題目，排在職位必問題前面', async () => {
    const student = await seedUser({ role: 'student' });
    const position = await seedOpenPosition({ questionCount: 4 });
    const db = getDb();
    await db.positionVersion.update({
      where: { id: position.versionId },
      data: { mustAsk: [{ questionTypeId: position.typeId, content: '職位必問：請自我介紹。' }] },
    });
    await db.positionCategory.update({
      where: { id: position.categoryId },
      data: {
        mustAsk: [{ questionTypeId: position.typeId, content: '類別必問：為什麼選這一行？' }],
      },
    });
    const result = await startInterview(student.id, position.positionId);
    if (result.kind !== 'started') throw new Error(result.kind);
    await db.positionCategory.update({
      where: { id: position.categoryId },
      data: { mustAsk: [{ questionTypeId: position.typeId, content: '類別必問：改過的題目' }] },
    });

    await generateForInterview(result.id, routerDeps({ anthropic: good }));
    const questions = (await interview(result.id)).questions.sort((a, b) => a.seq - b.seq);
    expect(questions.map((q) => [q.source, q.content])).toEqual([
      ['category_must_ask', '類別必問：為什麼選這一行？'],
      ['must_ask', '職位必問：請自我介紹。'],
      ['generated', expect.any(String)],
      ['generated', expect.any(String)],
    ]);
  });

  it('AI 失敗時整場改用備用題並標記', async () => {
    const { id } = await startOne();
    await generateForInterview(id, routerDeps({ anthropic: broken() }));
    const row = await interview(id);
    expect(row).toMatchObject({ status: 'in_progress', usedFallback: true, modelName: null });
    expect(row.questions).toHaveLength(3);
    expect(row.questions.every((q) => q.source === 'fallback')).toBe(true);
  });

  it('不在出題中的面試什麼都不做，重複執行不會重複寫題', async () => {
    const { id } = await startOne();
    const deps = routerDeps({ anthropic: good });
    await Promise.all([generateForInterview(id, deps), generateForInterview(id, deps)]);
    expect(await generateForInterview(id, deps)).toBe('skipped');
    expect((await interview(id)).questions).toHaveLength(3);
    expect(await getDb().interview.count({ where: { status: 'in_progress' } })).toBe(1);
  });

  it('出題途中學生被刪除：題目與提示詞不寫回沒有學生的面試', async () => {
    const { id } = await startOne();
    const deleting: LLMProvider = {
      generate: async (req) => {
        await getDb().interview.update({ where: { id }, data: { studentId: null } });
        return good.generate(req);
      },
      testConnection: () => good.testConnection(),
    };
    expect(await generateForInterview(id, routerDeps({ anthropic: deleting }))).toBe('skipped');
    const row = await interview(id);
    expect(row).toMatchObject({ studentId: null, status: 'generating', promptText: null });
    expect(row.questions).toEqual([]);
  });

  it('備用題也湊不齊：標為系統故障、退回次數，並通知每一位啟用中的超級管理員', async () => {
    await configure({ interview_limit_per_student: 1 });
    const { student, position, id } = await startOne();
    await getDb().fallbackQuestion.deleteMany();
    const roots = await Promise.all([
      seedUser({ role: 'super_admin' }),
      seedUser({ role: 'super_admin' }),
    ]);
    const disabled = await seedUser({ role: 'super_admin', status: 'disabled' });
    const bystander = await seedUser({ role: 'student' });

    expect(await generateForInterview(id, routerDeps({ anthropic: broken() }))).toBe(
      'system_failed',
    );
    expect(await interview(id)).toMatchObject({
      status: 'system_failed',
      countsTowardLimit: false,
      questions: [],
    });
    for (const root of roots) {
      const mail = await waitForMail(root.email);
      expect(mail.subject).toBe('有一場面試無法出題');
      expect(new URL(mail.link!).pathname).toBe('/admin');
    }
    expect(await mailCount(disabled.email)).toBe(0);
    expect(await mailCount(bystander.email)).toBe(0);

    await generateForInterview(id, routerDeps({ anthropic: broken() }));
    await new Promise((r) => setTimeout(r, 600));
    expect(await mailCount(roots[0]!.email)).toBe(1);

    await getDb().fallbackQuestion.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        categoryId: position.categoryId,
        questionTypeId: position.typeId,
        difficulty: 'medium' as const,
        content: `補的備用題 ${i}`,
        createdBy: randomUUID(),
      })),
    });
    expect((await startInterview(student.id, position.positionId)).kind).toBe('started');
  });

  it('判斷預算時不把自己預留的費用算進去', async () => {
    await configure({ monthly_budget: 0.1, interview_estimated_cost: 0.05 });
    const first = await startOne();
    const second = await startOne();
    const own = await loadRouterDeps({ interviewId: second.id });
    expect(await own.isOverBudget()).toBe(false);
    expect(await (await loadRouterDeps()).isOverBudget()).toBe(true);
    expect(first.id).not.toBe(second.id);
  });
});

describe('信件範本', () => {
  it('舊的設定裡沒有出題失敗範本時，補上預設範本', async () => {
    const stored = { ...DEFAULT_MAIL_TEMPLATES } as Partial<typeof DEFAULT_MAIL_TEMPLATES>;
    delete stored.generation_failed;
    await getDb().setting.upsert({
      where: { key: 'mail_templates' },
      create: { key: 'mail_templates', value: stored },
      update: { value: stored },
    });
    expect((await getSetting('mail_templates')).generation_failed).toEqual(
      DEFAULT_MAIL_TEMPLATES.generation_failed,
    );
  });
});

describe('掃描工作', () => {
  it('出題逾時的面試標為系統故障並通知，還沒逾時的不動', async () => {
    const root = await seedUser({ role: 'super_admin' });
    const stuck = await startOne();
    const fresh = await startOne();
    const timeout = generationTimeoutMs(aiConfig('cloud'));
    expect(timeout).toBe(2 * 30 * 1000 + 60_000);
    const now = new Date();
    const longAgo = new Date(now.getTime() - timeout - 1000);
    await getDb().interview.update({
      where: { id: stuck.id },
      data: { startedAt: longAgo, generationStartedAt: longAgo },
    });
    await configure({ ai_config: aiConfig('cloud') });

    expect(await sweepInterviews(now)).toEqual({ failed: 1, scoringFailed: 0, synced: 0 });
    expect(await interview(stuck.id)).toMatchObject({
      status: 'system_failed',
      countsTowardLimit: false,
    });
    expect((await interview(fresh.id)).status).toBe('generating');
    await waitForMail(root.email);
    await sweepInterviews(now);
    expect(await mailCount(root.email)).toBe(1);
  });

  it('還在佇列排隊的面試不因等太久被判失敗，開始處理後超過逾時才算；排太久另有更長的上限', async () => {
    await configure({ ai_config: aiConfig('cloud') });
    const timeout = generationTimeoutMs(aiConfig('cloud'));
    const now = new Date();
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const queued = await startOne();
    const running = await startOne();
    const slow = await startOne();
    const abandoned = await startOne();
    await getDb().interview.update({
      where: { id: queued.id },
      data: { startedAt: ago(timeout + 60_000) },
    });
    await getDb().interview.update({
      where: { id: running.id },
      data: { startedAt: ago(MAX_QUEUE_WAIT_MS), generationStartedAt: ago(timeout - 1000) },
    });
    await getDb().interview.update({
      where: { id: slow.id },
      data: { startedAt: ago(timeout + 60_000), generationStartedAt: ago(timeout + 1000) },
    });
    await getDb().interview.update({
      where: { id: abandoned.id },
      data: { startedAt: ago(MAX_QUEUE_WAIT_MS + 1000) },
    });

    expect(await sweepInterviews(now)).toEqual({ failed: 2, scoringFailed: 0, synced: 0 });
    expect((await interview(queued.id)).status).toBe('generating');
    expect((await interview(running.id)).status).toBe('generating');
    expect((await interview(slow.id)).status).toBe('system_failed');
    expect((await interview(abandoned.id)).status).toBe('system_failed');
  });

  it('出題工作開始時記下時間，面試還在 generating', async () => {
    const { id } = await startOne();
    expect((await interview(id)).generationStartedAt).toBeNull();
    let seen: { status: string; generationStartedAt: Date | null } | undefined;
    const spy = stubProvider(async () => {
      seen = await getDb().interview.findUniqueOrThrow({ where: { id } });
      throw new ProviderError('error', '模擬失敗');
    });
    const before = Date.now();
    await generateForInterview(id, routerDeps({ anthropic: spy }));
    expect(seen?.status).toBe('generating');
    expect(seen?.generationStartedAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('逾期的作答中面試被推進：自動送出、放棄；其他不動', async () => {
    const position = await seedOpenPosition();
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => seedUser({ role: 'student' })));
    const t0 = new Date('2026-12-10T08:00:00Z');
    const overdue = await seedInProgress(a!.id, position, { startedAt: t0 });
    const idle = await seedInProgress(b!.id, position, { startedAt: t0 });
    const expired = await seedInProgress(c!.id, position, { startedAt: t0 });
    for (const [student, id] of [
      [a, overdue],
      [b, idle],
      [c, expired],
    ] as const) {
      await getInterview(student!.id, id, t0);
    }
    await saveDraft(
      a!.id,
      overdue,
      { seq: 1, text: '掃描前的草稿', base: null },
      new Date(t0.getTime() + 5000),
    );

    const sweepAt = new Date(t0.getTime() + 301_000);
    await getDb().interview.update({
      where: { id: expired },
      data: { startedAt: new Date(t0.getTime() - 25 * 3_600_000) },
    });
    await getDb().interviewQuestion.updateMany({
      where: { interviewId: idle },
      data: { shownAt: new Date(t0.getTime() + 200_000) },
    });

    const result = await sweepInterviews(sweepAt);
    expect(result.synced).toBe(2);
    const answer = await getDb().answer.findFirstOrThrow({
      where: { question: { interviewId: overdue, seq: 1 } },
    });
    expect(answer).toMatchObject({ rawText: '掃描前的草稿', autoSubmitted: true });
    expect((await interview(overdue)).status).toBe('in_progress');
    expect((await interview(expired)).status).toBe('abandoned');
    expect(await getDb().answer.count({ where: { question: { interviewId: idle } } })).toBe(0);
    expect((await interview(idle)).status).toBe('in_progress');
  });
});
