import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { getBoss, stopQueue } from '@/server/jobs/queue';
import { syncInterview } from '@/server/services/interview-sync';
import {
  abandonInterview,
  getInterview,
  listInterviews,
  saveDraft,
  submitAnswer,
} from '@/server/services/interviews';
import { updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import { resetDb, seedUser } from './helpers/db';
import { seedInProgress, seedOpenPosition } from './helpers/interview';

beforeAll(async () => {
  await getBoss();
});
afterAll(stopQueue);
beforeEach(resetDb);

const T0 = new Date('2026-12-10T08:00:00Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const LIMIT = 300;

const configure = (patch: SettingsPatch) =>
  updateSettings({ role: 'super_admin', userId: randomUUID() as UserId }, patch, {
    ip: '127.0.0.1',
  });

async function setup(questions = 3) {
  const student = await seedUser({ role: 'student' });
  const position = await seedOpenPosition({ questionCount: questions });
  const id = await seedInProgress(student.id, position, { questions, startedAt: T0 });
  return { student, id };
}

const sync = (id: string, now: Date) => getDb().$transaction((tx) => syncInterview(tx, id, now));
const interview = (id: string) => getDb().interview.findUniqueOrThrow({ where: { id } });
const answerOf = (id: string, seq: number) =>
  getDb().answer.findFirst({ where: { question: { interviewId: id, seq } } });
const shownAt = async (id: string, seq: number) =>
  (
    await getDb().interviewQuestion.findUniqueOrThrow({
      where: { interviewId_seq: { interviewId: id, seq } },
    })
  ).shownAt;

describe('syncInterview', () => {
  it('還沒顯示過的題目沒有截止時間，等多久都不會被送出', async () => {
    const { id } = await setup();
    await sync(id, at(3600));
    expect((await interview(id)).status).toBe('in_progress');
    expect(await answerOf(id, 1)).toBeNull();
  });

  it('逾時的題目以截止前最後的暫存自動送出，下一題不會自己開始計時', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '寫到一半' }, at(120));
    await sync(id, at(LIMIT + 1));

    expect(await answerOf(id, 1)).toMatchObject({
      rawText: '寫到一半',
      autoSubmitted: true,
      submittedAt: at(LIMIT),
    });
    expect(await shownAt(id, 2)).toBeNull();
    expect((await interview(id)).status).toBe('in_progress');
  });

  it('沒有暫存就是空白；截止之後才存下的內容不採用', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await sync(id, at(LIMIT));
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '', autoSubmitted: true });

    const other = await setup();
    await getInterview(other.student.id, other.id, at(0));
    await saveDraft(other.student.id, other.id, { seq: 1, text: '截止前' }, at(10));
    await getDb().answer.updateMany({
      where: { question: { interviewId: other.id } },
      data: { rawText: '截止後的內容', draftSavedAt: at(LIMIT + 5) },
    });
    await sync(other.id, at(LIMIT + 10));
    expect(await answerOf(other.id, 1)).toMatchObject({ rawText: '', autoSubmitted: true });
  });

  it('最後一題逾時自動送出，面試進入評分並記下完成時間', async () => {
    const { student, id } = await setup(1);
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '最後一題' }, at(5));
    await sync(id, at(LIMIT + 50));
    expect(await interview(id)).toMatchObject({ status: 'scoring', finishedAt: at(LIMIT) });
    expect((await answerOf(id, 1))?.autoSubmitted).toBe(true);
  });

  it('超過續答期限標為中途放棄，沒有完成時間；最後一題的自動送出優先於放棄', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await sync(id, at(24 * 3600 + 1));
    expect(await interview(id)).toMatchObject({ status: 'abandoned', finishedAt: null });

    const last = await setup(1);
    await getInterview(last.student.id, last.id, at(0));
    await sync(last.id, at(48 * 3600));
    expect((await interview(last.id)).status).toBe('scoring');
  });

  it('續答期限一到，沒做完的一律算放棄，不管是學生的請求還是掃描先到', async () => {
    const cutoff = 24 * 3600;
    const runs = [cutoff + 10, cutoff + 3600, 7 * 24 * 3600];
    const outcomes = [];
    for (const syncAt of runs) {
      const { student, id } = await setup(1);
      await getInterview(student.id, id, at(cutoff - 100));
      await saveDraft(student.id, id, { seq: 1, text: '快寫完了' }, at(cutoff - 50));
      await sync(id, at(syncAt));
      outcomes.push(await interview(id));
    }
    for (const row of outcomes)
      expect(row).toMatchObject({ status: 'abandoned', finishedAt: null });

    const done = await setup(1);
    await getInterview(done.student.id, done.id, at(cutoff - 400));
    await sync(done.id, at(cutoff + 3600));
    expect(await interview(done.id)).toMatchObject({
      status: 'scoring',
      finishedAt: at(cutoff - 100),
    });
  });

  it('續答期限可以在設定中調整', async () => {
    const { id } = await setup();
    await configure({ interview_resume_hours: 2 });
    await sync(id, at(2 * 3600 - 1));
    expect((await interview(id)).status).toBe('in_progress');
    await sync(id, at(2 * 3600));
    expect((await interview(id)).status).toBe('abandoned');
  });

  it('重複執行、同時執行的結果都和執行一次相同', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '草稿' }, at(30));
    await Promise.all(Array.from({ length: 4 }, () => sync(id, at(LIMIT + 1))));
    const once = await answerOf(id, 1);
    await sync(id, at(LIMIT + 1));
    await sync(id, at(LIMIT + 100));
    expect(await answerOf(id, 1)).toEqual(once);
    expect(await getDb().answer.count()).toBe(1);
    expect((await interview(id)).status).toBe('in_progress');
  });

  it('不在作答中的面試不受影響', async () => {
    const { id } = await setup();
    await getDb().interview.update({ where: { id }, data: { status: 'scoring' } });
    await sync(id, at(99 * 3600));
    expect((await interview(id)).status).toBe('scoring');
  });
});

describe('顯示題目與倒數', () => {
  it('第一次顯示才寫入 shown_at，重新整理不會重設截止時間', async () => {
    const { student, id } = await setup();
    const first = await getInterview(student.id, id, at(10));
    const again = await getInterview(student.id, id, at(100));
    expect(first).toMatchObject({ status: 'in_progress', now: at(10).toISOString() });
    if (first.status !== 'in_progress' || again.status !== 'in_progress') throw new Error();
    expect(first.current.deadline).toBe(at(10 + LIMIT).toISOString());
    expect(again.current.deadline).toBe(first.current.deadline);
    expect(again.now).toBe(at(100).toISOString());
    expect(await shownAt(id, 1)).toEqual(at(10));
  });

  it('離開期間倒數照走，回來時顯示下一題，並從這一刻開始計時', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '離開前的草稿' }, at(20));
    const back = await getInterview(student.id, id, at(1000));
    if (back.status !== 'in_progress') throw new Error();
    expect(back.current).toMatchObject({
      seq: 2,
      deadline: at(1000 + LIMIT).toISOString(),
      draft: '',
    });
    expect((await answerOf(id, 1))?.rawText).toBe('離開前的草稿');
    expect(await shownAt(id, 2)).toEqual(at(1000));
  });

  it('回來時帶回目前這題暫存的內容', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '寫了一半' }, at(30));
    const back = await getInterview(student.id, id, at(60));
    if (back.status !== 'in_progress') throw new Error();
    expect(back.current).toMatchObject({ seq: 1, draft: '寫了一半' });
  });
});

describe('作答', () => {
  it('草稿超過字數上限就截斷；截止後送來的草稿不會覆寫', async () => {
    const { student, id } = await setup();
    await configure({ answer_max_chars: 100 });
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '字'.repeat(150) }, at(10));
    expect(Array.from((await answerOf(id, 1))!.rawText)).toHaveLength(100);

    await saveDraft(student.id, id, { seq: 1, text: '截止前最後' }, at(200));
    expect(await saveDraft(student.id, id, { seq: 1, text: '太晚了' }, at(LIMIT + 5))).toEqual({
      saved: false,
      closed: { value: '截止前最後' },
    });
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '截止前最後', autoSubmitted: true });
  });

  it('草稿只能存目前的題號：之後的題號被拒絕，前面的題號被忽略', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await expect(saveDraft(student.id, id, { seq: 2, text: 'x' }, at(1))).rejects.toMatchObject({
      code: 'conflict',
    });
    await submitAnswer(student.id, id, { seq: 1, text: '第一題' }, 'next', at(5));
    await getInterview(student.id, id, at(6));
    expect(await saveDraft(student.id, id, { seq: 1, text: '改寫前一題' }, at(7))).toEqual({
      saved: false,
      closed: { value: '第一題' },
    });
    expect((await answerOf(id, 1))?.rawText).toBe('第一題');
  });

  it('只接受目前的題號：前一題、跳題、還沒顯示的題目都被拒絕', async () => {
    const { student, id } = await setup();
    await expect(
      submitAnswer(student.id, id, { seq: 1, text: 'x' }, 'next', at(0)),
    ).rejects.toMatchObject({ code: 'conflict' });
    await getInterview(student.id, id, at(1));
    await expect(
      submitAnswer(student.id, id, { seq: 2, text: 'x' }, 'next', at(2)),
    ).rejects.toMatchObject({ code: 'conflict' });

    expect(await submitAnswer(student.id, id, { seq: 1, text: '第一題' }, 'next', at(3))).toEqual({
      accepted: true,
      status: 'in_progress',
    });
    await getInterview(student.id, id, at(4));
    await expect(
      submitAnswer(student.id, id, { seq: 1, text: '重送' }, 'next', at(5)),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(
      submitAnswer(student.id, id, { seq: 3, text: '跳題' }, 'next', at(6)),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await answerOf(id, 3)).toBeNull();
    expect((await answerOf(id, 1))?.rawText).toBe('第一題');
  });

  it('截止後才送達的答案不算，保留截止前的暫存', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '截止前的草稿' }, at(250));
    expect(
      await submitAnswer(student.id, id, { seq: 1, text: '太晚送出' }, 'next', at(LIMIT + 2)),
    ).toEqual({ accepted: false, status: 'in_progress' });
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '截止前的草稿', autoSubmitted: true });
  });

  it('送出時字數也會截斷，最後一題要用完成面試，其他題不能用', async () => {
    const { student, id } = await setup(2);
    await configure({ answer_max_chars: 100 });
    await getInterview(student.id, id, at(0));
    await expect(
      submitAnswer(student.id, id, { seq: 1, text: 'x' }, 'finish', at(1)),
    ).rejects.toMatchObject({ code: 'validation_error' });
    await submitAnswer(student.id, id, { seq: 1, text: '字'.repeat(150) }, 'next', at(2));
    expect(Array.from((await answerOf(id, 1))!.rawText)).toHaveLength(100);

    await getInterview(student.id, id, at(3));
    await expect(
      submitAnswer(student.id, id, { seq: 2, text: 'x' }, 'next', at(4)),
    ).rejects.toMatchObject({ code: 'validation_error' });
    expect(await submitAnswer(student.id, id, { seq: 2, text: '收尾' }, 'finish', at(5))).toEqual({
      accepted: true,
      status: 'scoring',
    });
    expect(await interview(id)).toMatchObject({ status: 'scoring', finishedAt: at(5) });
  });

  it('最後一題截止後才按完成，回傳未採用，面試已由自動送出進入評分', async () => {
    const { student, id } = await setup(1);
    await getInterview(student.id, id, at(0));
    expect(
      await submitAnswer(student.id, id, { seq: 1, text: '遲到' }, 'finish', at(LIMIT + 1)),
    ).toEqual({ accepted: false, status: 'scoring' });
    expect(await interview(id)).toMatchObject({ status: 'scoring', finishedAt: at(LIMIT) });
  });

  it('完成之後不能再送出或存草稿', async () => {
    const { student, id } = await setup(1);
    await getInterview(student.id, id, at(0));
    await submitAnswer(student.id, id, { seq: 1, text: '完成' }, 'finish', at(1));
    await expect(
      submitAnswer(student.id, id, { seq: 1, text: '再送' }, 'finish', at(2)),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await saveDraft(student.id, id, { seq: 1, text: '再存' }, at(3))).toEqual({
      saved: false,
      closed: { value: '完成' },
    });
    expect((await answerOf(id, 1))?.rawText).toBe('完成');
  });
});

describe('放棄與紀錄', () => {
  it('放棄後計次、不評分、沒有完成時間，重複放棄結果相同', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    expect(await abandonInterview(student.id, id, at(5))).toEqual({ status: 'abandoned' });
    expect(await abandonInterview(student.id, id, at(6))).toEqual({ status: 'abandoned' });
    expect(await interview(id)).toMatchObject({
      status: 'abandoned',
      finishedAt: null,
      countsTowardLimit: true,
    });
  });

  it('已經進入評分的面試不能放棄', async () => {
    const { student, id } = await setup(1);
    await getInterview(student.id, id, at(0));
    await submitAnswer(student.id, id, { seq: 1, text: 'x' }, 'finish', at(1));
    await expect(abandonInterview(student.id, id, at(2))).rejects.toBeInstanceOf(AppError);
  });

  it('我的紀錄先推進逾期的面試再列出', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    const list = await listInterviews(student.id, at(25 * 3600));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, status: 'abandoned', positionName: '後端工程師' });
  });
});

describe('只有本人能存取', () => {
  it('別人的面試和不存在一樣，所有動作都是找不到', async () => {
    const { id } = await setup();
    const stranger = await seedUser({ role: 'student' });
    const missing = { code: 'not_found' };
    await expect(getInterview(stranger.id, id, at(0))).rejects.toMatchObject(missing);
    await expect(saveDraft(stranger.id, id, { seq: 1, text: 'x' }, at(0))).rejects.toMatchObject(
      missing,
    );
    await expect(
      submitAnswer(stranger.id, id, { seq: 1, text: 'x' }, 'next', at(0)),
    ).rejects.toMatchObject(missing);
    await expect(abandonInterview(stranger.id, id, at(0))).rejects.toMatchObject(missing);
    await expect(getInterview(stranger.id, 'not-a-uuid', at(0))).rejects.toMatchObject(missing);
    expect(await listInterviews(stranger.id, at(0))).toEqual([]);
    expect(await shownAt(id, 1)).toBeNull();
  });
});

describe('草稿的版本', () => {
  it('版本過期的寫入不存並回傳目前的版本，晚到的舊請求蓋不掉新內容', async () => {
    const { student, id } = await setup();
    const first = await getInterview(student.id, id, at(0));
    expect(first).toMatchObject({ current: { draftVersion: null } });
    const save = (text: string, base: string | null, s: number) =>
      saveDraft(student.id, id, { seq: 1, text, base }, at(s));
    const saved = await save('NEW', null, 5);
    expect(saved).toEqual({ saved: true, version: at(5).toISOString() });
    // 舊請求和 NEW 看到的是同一個版本，比較晚到
    expect(await save('OLD', null, 6)).toEqual({
      saved: false,
      conflict: { version: at(5).toISOString(), value: 'NEW' },
    });
    // 同一毫秒再存一次，版本仍然不同
    const again = await save('NEWER', at(5).toISOString(), 5);
    expect(again).toEqual({ saved: true, version: new Date(at(5).getTime() + 1).toISOString() });
    expect(await getInterview(student.id, id, at(7))).toMatchObject({
      current: { draft: 'NEWER', draftVersion: (again as { version: string }).version },
    });
    // 已經交出後才到的暫存：回傳實際交出的內容，不覆寫
    const { version } = again as { version: string };
    await submitAnswer(student.id, id, { seq: 1, text: '交出的', base: version }, 'next', at(8));
    expect(await save('太晚', at(5).toISOString(), 9)).toEqual({
      saved: false,
      closed: { value: '交出的' },
    });
  });
});

describe('交出答案的版本', () => {
  /** 兩個分頁都在 0 秒打開；別的分頁在第 5 秒存了「較新的回答」，舊分頁手上的版本還是 null。 */
  async function staleTab(questions: number) {
    const { student, id } = await setup(questions);
    await getInterview(student.id, id, at(0));
    await saveDraft(student.id, id, { seq: 1, text: '較新的回答', base: null }, at(5));
    const submit = (text: string, base: string | null | undefined, s: number) =>
      submitAnswer(
        student.id,
        id,
        { seq: 1, text, base },
        questions === 1 ? 'finish' : 'next',
        at(s),
      );
    return { student, id, submit };
  }
  const newer = { version: at(5).toISOString(), value: '較新的回答' };
  const untouched = { rawText: '較新的回答', submittedAt: null, draftSavedAt: at(5) };

  it.each([
    ['下一題', 3, 'in_progress'],
    ['完成面試', 1, 'scoring'],
  ])('舊分頁按「%s」：不寫入、不換題，回傳較新的版本；帶著新版本才交得出去', async (...args) => {
    const [, questions, after] = args;
    const { id, submit } = await staleTab(questions);
    expect(await submit('舊的回答', null, 10)).toEqual({
      accepted: false,
      status: 'in_progress',
      conflict: newer,
    });
    expect(await answerOf(id, 1)).toMatchObject(untouched);
    expect((await interview(id)).status).toBe('in_progress');

    expect(await submit('看過之後改的', newer.version, 20)).toEqual({
      accepted: true,
      status: after,
    });
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '看過之後改的', autoSubmitted: false });
  });

  it.each([
    ['下一題', 3, 'in_progress'],
    ['完成面試', 1, 'scoring'],
  ])('「%s」衝突後沒有處理就到時間：以較新的版本自動交出，不會卡住', async (...args) => {
    const [, questions, after] = args;
    const { id, submit } = await staleTab(questions);
    await submit('舊的回答', null, 10);
    await sync(id, at(LIMIT + 1));
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '較新的回答', autoSubmitted: true });
    expect((await interview(id)).status).toBe(after);
    // 截止後舊分頁才送到：不算數，也不是衝突
    expect(await submit('舊的回答', null, LIMIT + 2)).toEqual({ accepted: false, status: after });
    expect((await answerOf(id, 1))?.rawText).toBe('較新的回答');
  });

  it.each([
    ['下一題', 3, 'in_progress'],
    ['完成面試', 1, 'scoring'],
  ])('「%s」重送同一個請求：同時或之後到都算交出，只交一次', async (...args) => {
    const [, questions, after] = args;
    const { id, submit } = await staleTab(questions);
    const accepted = { accepted: true, status: after };
    const send = () => submit('交出的\u200b', newer.version, 10);
    expect(await Promise.all([send(), send()])).toEqual([accepted, accepted]);
    expect(await submit('交出的\u200b', newer.version, 30)).toEqual(accepted);
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '交出的', submittedAt: at(10) });
    // 內容不同就不是重送
    await expect(submit('別的內容', newer.version, 31)).rejects.toMatchObject({ code: 'conflict' });
    expect((await answerOf(id, 1))?.rawText).toBe('交出的');
  });

  it('晚到的同一份內容，這段時間只有它自己的暫存：版本不同也照樣交出', async () => {
    const { id, submit } = await staleTab(3);
    expect(await submit('較新的回答', null, 10)).toEqual({ accepted: true, status: 'in_progress' });
    expect(await answerOf(id, 1)).toMatchObject({ rawText: '較新的回答', submittedAt: at(10) });
  });

  it('沒帶版本（舊網頁）：和存好的不同就拒絕，存好同一份之後可以交出', async () => {
    const { student, id, submit } = await staleTab(3);
    await expect(submit('又多打了幾個字', undefined, 10)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(await answerOf(id, 1)).toMatchObject(untouched);
    // 舊網頁的自動暫存有帶版本
    const draft = { seq: 1, text: '又多打了幾個字', base: newer.version };
    await saveDraft(student.id, id, draft, at(15));
    expect(await submit('又多打了幾個字', undefined, 16)).toEqual({
      accepted: true,
      status: 'in_progress',
    });
  });

  it('沒帶版本（舊網頁）、伺服器上也沒有草稿：沒有東西會被蓋掉，照常交出', async () => {
    const { student, id } = await setup();
    await getInterview(student.id, id, at(0));
    expect(await submitAnswer(student.id, id, { seq: 1, text: '答' }, 'next', at(3))).toEqual({
      accepted: true,
      status: 'in_progress',
    });
  });
});
