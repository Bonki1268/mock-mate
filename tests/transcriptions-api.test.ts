import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getRoute } from '@/app/api/interviews/[id]/route';
import { POST as transcribeRoute } from '@/app/api/interviews/[id]/transcriptions/route';
import { FAKE_TRANSCRIPT } from '@/server/ai/e2e-fake';
import { getDb } from '@/server/db';
import { resetRateLimits } from '@/server/http/rate-limit';
import { updateSettings, type SettingsPatch } from '@/server/settings/service';
import type { UserId } from '@/shared/ids';
import { getEnv } from '@/server/env';
import { audioByteLimit } from '@/shared/voice';
import { resetDb, seedDepartment, seedUser } from './helpers/db';
import { seedInProgress, seedOpenPosition } from './helpers/interview';
import { cookieFor, json, params } from './helpers/library';
import { voiceConfig, voiceProvider } from './helpers/ai';

// 預設用假服務商；個別測試把 hook 設成函式，改成在轉寫當下檢查資料庫的鎖。
const hook = vi.hoisted(() => ({
  onTranscribe: undefined as undefined | (() => Promise<void>),
  reported: undefined as undefined | number,
  text: '鎖檢查',
}));
vi.mock('@/server/ai/factory', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/ai/factory')>();
  return {
    ...real,
    createProvider: (input: Parameters<typeof real.createProvider>[0]) => {
      if (!hook.onTranscribe && hook.reported === undefined) return real.createProvider(input);
      return {
        ...voiceProvider(),
        transcribe: async () => {
          await hook.onTranscribe?.();
          return { text: hook.text, reportedSeconds: hook.reported };
        },
      };
    },
  };
});

beforeEach(async () => {
  process.env.MOCKMATE_FAKE_AI = '1';
  hook.onTranscribe = undefined;
  hook.reported = undefined;
  hook.text = '鎖檢查';
  resetRateLimits();
  await resetDb();
});

const configure = (patch: SettingsPatch) =>
  updateSettings({ role: 'super_admin', userId: randomUUID() as UserId }, patch, {
    ip: '127.0.0.1',
  });
const withVoice = (steps: ('ollama' | 'openai')[]) =>
  configure({ ai_config: voiceConfig(steps) as never });

async function setup() {
  const dept = await seedDepartment('資工系');
  const student = await seedUser({ role: 'student', departmentId: dept.id });
  const position = await seedOpenPosition({ questionCount: 3 });
  const id = await seedInProgress(student.id, position);
  const cookie = await cookieFor(student.id);
  // 讀取面試才會寫入第一題的 shown_at，倒數從這裡開始。
  await getRoute(new Request('http://localhost/x', { headers: { cookie } }), params(id));
  return { id, cookie };
}

type Fields = { seq?: unknown; duration?: unknown; audio?: Blob | null };
function send(cookie: string, id: string, fields: Fields = {}) {
  const form = new FormData();
  form.set('seq', String(fields.seq ?? 1));
  form.set('duration', String(fields.duration ?? 5));
  const audio =
    fields.audio === undefined
      ? new Blob([new Uint8Array(2000)], { type: 'audio/webm' })
      : fields.audio;
  if (audio) form.set('audio', audio, 'answer.webm');
  return transcribeRoute(
    new Request(`${getEnv().APP_URL}/api/interviews/${id}/transcriptions`, {
      method: 'POST',
      headers: { cookie, origin: new URL(getEnv().APP_URL).origin },
      body: form,
    }),
    params(id),
  );
}
const errorOf = async (res: Response) =>
  (await json<{ error: { code: string; message: string; details?: { kind?: string } } }>(res))
    .error;

describe('POST /interviews/:id/transcriptions', () => {
  it('未登入 401，管理員 403，別人的面試 404', async () => {
    await withVoice(['ollama']);
    const { id } = await setup();
    expect((await send('', id)).status).toBe(401);
    const admin = await cookieFor((await seedUser({ role: 'super_admin' })).id);
    expect((await send(admin, id)).status).toBe(403);
    const dept = await seedDepartment('企管系');
    const stranger = await cookieFor(
      (await seedUser({ role: 'student', departmentId: dept.id })).id,
    );
    expect((await send(stranger, id)).status).toBe(404);
    expect(await getDb().aiCallLog.count()).toBe(0);
  });

  it('轉成文字回傳；記錄用途、面試與音檔秒數，不動回答，也不留下音檔', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    const res = await send(cookie, id, { duration: 7.5 });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ text: FAKE_TRANSCRIPT });
    const log = await getDb().aiCallLog.findFirstOrThrow();
    expect(log).toMatchObject({ purpose: 'transcribe', interviewId: id, status: 'ok' });
    expect(Number(log.audioSeconds)).toBe(7.5);
    expect(await getDb().answer.count()).toBe(0);
  });

  it('中文字後面的半形標點換成全形，英文與時間裡的不動', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    hook.reported = 3;
    hook.text = '請問需要輪班嗎?如果需要, 我可以配合。我 3:30 有空,OK,沒問題!';
    const res = await send(cookie, id, { duration: 3 });
    expect(await json(res)).toEqual({
      text: '請問需要輪班嗎？如果需要，我可以配合。我 3:30 有空，OK,沒問題！',
    });
  });

  it('只接受目前顯示中的題號，錯誤的題號回 409', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    expect((await send(cookie, id, { seq: 2 })).status).toBe(409);
    expect((await send(cookie, id, { seq: 1 })).status).toBe(200);
  });

  it('已經截止的題目不能轉寫：先自動送出，再回 409 expired', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    await getDb().interviewQuestion.updateMany({
      where: { interviewId: id, seq: 1 },
      data: { shownAt: new Date(Date.now() - 400_000) },
    });
    const res = await send(cookie, id);
    expect(res.status).toBe(409);
    expect((await errorOf(res)).details?.kind).toBe('expired');
    expect((await getDb().answer.findFirstOrThrow()).autoSubmitted).toBe(true);
    expect(await getDb().aiCallLog.count()).toBe(0);
  });

  it('音檔大小上限依該次的秒數上限推算，超過就拒絕', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    await configure({ voice_max_seconds: 30 });
    const audio = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: 'audio/webm' });
    const tooBig = await send(cookie, id, { duration: 1, audio: audio(audioByteLimit(30) + 1) });
    expect(tooBig.status).toBe(400);
    expect((await errorOf(tooBig)).details?.kind).toBe('too_large');
    expect(await getDb().aiCallLog.count()).toBe(0);
    expect((await send(cookie, id, { duration: 1, audio: audio(audioByteLimit(30)) })).status).toBe(
      200,
    );
  });

  it('服務回報的長度超過上限就丟掉文字回 too_long，仍照回報的秒數計費；略超過在容許內', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    await configure({ voice_max_seconds: 30 });
    hook.reported = 90;
    const res = await send(cookie, id, { duration: 1 });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).details).toMatchObject({ kind: 'too_long', limitSeconds: 30 });
    expect(Number((await getDb().aiCallLog.findFirstOrThrow()).audioSeconds)).toBe(90);

    hook.reported = 31;
    expect((await send(cookie, id, { duration: 1 })).status).toBe(200);
  });

  it('計費取宣告秒數與回報秒數中較大的', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    hook.reported = 3;
    expect((await send(cookie, id, { duration: 10 })).status).toBe(200);
    hook.reported = 12;
    expect((await send(cookie, id, { duration: 10 })).status).toBe(200);
    const logs = await getDb().aiCallLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => Number(l.audioSeconds))).toEqual([10, 12]);
  });

  it('長度超過上限或剩餘時間，被拒絕', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    await configure({ voice_max_seconds: 30 });
    const longer = await send(cookie, id, { duration: 31 });
    expect(longer.status).toBe(400);
    expect((await errorOf(longer)).details).toMatchObject({ kind: 'too_long', limitSeconds: 30 });
    expect((await send(cookie, id, { duration: 30 })).status).toBe(200);

    // 剩餘約 60 秒：上限是剩餘秒數加 2 秒的容許。
    await configure({ voice_max_seconds: 600 });
    await getDb().interviewQuestion.updateMany({
      where: { interviewId: id, seq: 1 },
      data: { shownAt: new Date(Date.now() - 240_000) },
    });
    expect((await send(cookie, id, { duration: 90 })).status).toBe(400);
    expect((await send(cookie, id, { duration: 55 })).status).toBe(200);
  });

  it('缺欄位、不是音檔、空檔都回 400', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    expect((await send(cookie, id, { audio: null })).status).toBe(400);
    expect((await send(cookie, id, { seq: 'x' })).status).toBe(400);
    expect((await send(cookie, id, { duration: 0 })).status).toBe(400);
    expect(
      (await send(cookie, id, { audio: new Blob(['x'], { type: 'text/plain' }) })).status,
    ).toBe(400);
    expect((await send(cookie, id, { audio: new Blob([], { type: 'audio/webm' }) })).status).toBe(
      400,
    );
    expect(await getDb().aiCallLog.count()).toBe(0);
  });

  it('轉寫路由沒有步驟時回明確的 voice_off', async () => {
    const { id, cookie } = await setup();
    const res = await send(cookie, id);
    expect(res.status).toBe(409);
    expect((await errorOf(res)).details?.kind).toBe('voice_off');
  });

  it('超過預算：全是雲端步驟時停用，有校內步驟時照常轉寫', async () => {
    await configure({ monthly_budget: 0 });
    const { id, cookie } = await setup();
    await withVoice(['openai']);
    const blocked = await send(cookie, id);
    expect(blocked.status).toBe(409);
    expect((await errorOf(blocked)).details?.kind).toBe('budget_exceeded');
    expect(await getDb().aiCallLog.count()).toBe(0);

    await withVoice(['ollama', 'openai']);
    const ok = await send(cookie, id);
    expect(ok.status).toBe(200);
    expect((await getDb().aiCallLog.findFirstOrThrow()).provider).toBe('ollama');
  });

  it('轉寫服務失敗回 502 與固定訊息，失敗的呼叫仍記錄', async () => {
    const config = voiceConfig(['ollama']);
    config.routes.transcribe.steps[0]!.model = 'whisper-FAKE_FAIL';
    config.prices[config.prices.length - 2]!.model = 'whisper-FAKE_FAIL';
    await configure({ ai_config: config as never });
    const { id, cookie } = await setup();
    const res = await send(cookie, id);
    expect(res.status).toBe(502);
    const error = await errorOf(res);
    expect(error.message).toBe('語音轉文字失敗，請改用打字。');
    expect(error.details?.kind).toBe('failed');
    expect(await getDb().aiCallLog.findFirstOrThrow()).toMatchObject({
      purpose: 'transcribe',
      status: 'error',
    });
  });

  it('呼叫轉寫服務時不持有面試列的鎖', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    let lockFree = false;
    hook.onTranscribe = async () => {
      // 有別的交易鎖著這一列時，NOWAIT 會立刻出錯。
      await getDb().$queryRaw`SELECT id FROM interviews WHERE id = ${id}::uuid FOR UPDATE NOWAIT`;
      lockFree = true;
    };
    expect((await send(cookie, id)).status).toBe(200);
    expect(lockFree).toBe(true);
  });

  it('每位學生每 10 分鐘最多 30 次，超過回 429', async () => {
    await withVoice(['ollama']);
    const { id, cookie } = await setup();
    for (let i = 0; i < 30; i += 1) expect((await send(cookie, id)).status).toBe(200);
    expect((await send(cookie, id)).status).toBe(429);
  });
});

describe('GET /interviews/:id 的 voice 欄位', () => {
  const voiceOf = async (cookie: string, id: string) =>
    (
      await json<{ voice: { maxSeconds: number } | null }>(
        await getRoute(new Request('http://localhost/x', { headers: { cookie } }), params(id)),
      )
    ).voice;

  it('轉寫路由沒有步驟時是 null，有步驟時帶單次錄音上限', async () => {
    const { id, cookie } = await setup();
    expect(await voiceOf(cookie, id)).toBeNull();
    await withVoice(['ollama']);
    expect(await voiceOf(cookie, id)).toEqual({ maxSeconds: 120 });
    await configure({ voice_max_seconds: 45 });
    expect(await voiceOf(cookie, id)).toEqual({ maxSeconds: 45 });
  });

  it('超過預算時，全是雲端步驟就不可用，有校內步驟仍可用', async () => {
    const { id, cookie } = await setup();
    await configure({ monthly_budget: 0 });
    await withVoice(['openai']);
    expect(await voiceOf(cookie, id)).toBeNull();
    await withVoice(['openai', 'ollama']);
    expect(await voiceOf(cookie, id)).toMatchObject({ maxSeconds: 120 });
  });
});
