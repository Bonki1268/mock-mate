/**
 * 壓力測試：N 位測試學生同時開始面試、逐題作答、送出，等到評分完成，量出等待時間與 AI 呼叫的表現。
 * 打的是正在跑的系統（npm run dev 或正式環境）與它的 worker，用的是後台設定的真實 AI，會花錢。
 *
 * 用法：npm run load-test -- --students 10 [--position <職位 ID>] [--base http://localhost:3000] [--keep]
 * 跑完預設把測試學生刪掉（面試匿名化，分數與 AI 費用紀錄保留，和管理員刪除學生相同）；--keep 則保留。
 */
import { parseArgs } from 'node:util';
import { getDb } from '@/server/db';
import { createSession, sessionCookie } from '@/server/auth/session';
import { deleteStudent } from '@/server/services/students';
import type { UserId } from '@/shared/ids';

const { values } = parseArgs({
  options: {
    students: { type: 'string', default: '10' },
    position: { type: 'string' },
    base: { type: 'string', default: process.env.APP_URL ?? 'http://localhost:3000' },
    keep: { type: 'boolean', default: false },
  },
});
const N = Number(values.students);
const BASE = values.base!.replace(/\/$/, '');
const POLL_MS = 1000;
const TIMEOUT_MS = 30 * 60_000;

const ANSWERS = [
  '我在大學專題負責後端，和組員分工後每週對進度。遇到需求變動時，我會先整理影響範圍再跟老師討論，最後準時完成並拿到不錯的評價。',
  '我會先確認問題的範圍和優先順序，找出最主要的原因，再列出幾個可行的做法比較優缺點，選定之後執行並追蹤結果，有需要就調整。',
  '之前在社團辦活動時和學長意見不同，我先聽完他的考量，再提出我的資料和想法，最後我們各退一步，活動也順利完成。',
  '我會把工作拆成小步驟，排出時間表，每天檢查進度。遇到卡關會先查資料，真的解決不了就請教有經驗的同事，不讓問題拖太久。',
];

type Result = {
  i: number;
  interviewId?: string;
  startStatus?: number;
  waitForQuestionsMs?: number;
  answerMs?: number;
  waitForScoreMs?: number;
  finalStatus?: string;
  error?: string;
};

type View = {
  id?: string;
  status: string;
  questionCount?: number;
  current?: { seq: number; draftVersion: string | null };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(cookie: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      cookie,
      origin: BASE,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: View;
  try {
    json = JSON.parse(text) as View;
  } catch {
    json = { status: `非 JSON 回應：${text.slice(0, 200)}` };
  }
  return { status: res.status, json };
}

async function waitFor(cookie: string, id: string, done: (s: string) => boolean) {
  const t0 = Date.now();
  for (;;) {
    const { status, json } = await api(cookie, 'GET', `/api/interviews/${id}`);
    if (status !== 200) throw new Error(`GET 面試回 ${status}：${JSON.stringify(json)}`);
    if (done(json.status)) return { view: json, ms: Date.now() - t0 };
    if (Date.now() - t0 > TIMEOUT_MS) throw new Error(`等了 30 分鐘仍是 ${json.status}`);
    await sleep(POLL_MS);
  }
}

async function runOne(
  i: number,
  cookie: string,
  positionId: string,
  startAt: number,
): Promise<Result> {
  const r: Result = { i };
  try {
    await sleep(startAt - Date.now());
    const start = await api(cookie, 'POST', '/api/interviews', { positionId });
    r.startStatus = start.status;
    if (start.status !== 201)
      throw new Error(`開始面試回 ${start.status}：${JSON.stringify(start.json)}`);
    const id = start.json.id!;
    r.interviewId = id;

    const ready = await waitFor(cookie, id, (s) => s !== 'generating');
    r.waitForQuestionsMs = ready.ms;
    if (ready.view.status !== 'in_progress') throw new Error(`出題結果是 ${ready.view.status}`);

    const t1 = Date.now();
    let view = ready.view;
    while (view.status === 'in_progress') {
      const { seq, draftVersion: base } = view.current!;
      const last = seq === view.questionCount;
      const res = await api(
        cookie,
        'POST',
        `/api/interviews/${id}/${last ? 'finish' : 'answers'}`,
        {
          seq,
          text: ANSWERS[(seq + i) % ANSWERS.length],
          base,
        },
      );
      if (res.status !== 200)
        throw new Error(`第 ${seq} 題送出回 ${res.status}：${JSON.stringify(res.json)}`);
      view = (await api(cookie, 'GET', `/api/interviews/${id}`)).json;
    }
    r.answerMs = Date.now() - t1;

    const scored = await waitFor(cookie, id, (s) => s !== 'scoring');
    r.waitForScoreMs = scored.ms;
    r.finalStatus = scored.view.status;
  } catch (e) {
    r.error = e instanceof Error ? e.message : String(e);
  }
  return r;
}

function stats(ms: number[]) {
  if (!ms.length) return '—';
  const s = [...ms].sort((a, b) => a - b);
  const p = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
  const sec = (v: number) => (v / 1000).toFixed(1);
  return `中位數 ${sec(p(0.5))} 秒、P90 ${sec(p(0.9))} 秒、最長 ${sec(s.at(-1)!)} 秒`;
}

async function main() {
  if (!Number.isInteger(N) || N < 1 || N > 500) throw new Error('--students 要是 1 到 500 的整數');
  const db = getDb();

  const health = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!health?.ok) throw new Error(`${BASE} 連不上，請先啟動 npm run dev 與 npm run worker`);

  const position = values.position
    ? await db.position.findUniqueOrThrow({
        where: { id: values.position },
        include: { currentVersion: true },
      })
    : await db.position.findFirst({
        where: { status: 'active', allDepartments: true },
        include: { currentVersion: true },
        orderBy: { createdAt: 'asc' },
      });
  if (!position || position.status !== 'active')
    throw new Error('找不到上架中、開放所有系所的職位，請用 --position 指定');
  const department = await db.department.findFirst({ where: { isActive: true } });
  const cohort = await db.cohort.findFirst({ where: { isActive: true } });
  const admin = await db.user.findFirst({ where: { role: 'super_admin', status: 'active' } });
  if (!department || !cohort || !admin)
    throw new Error('需要至少一個啟用中的系所、屆別與超級管理員');

  const runId = Date.now().toString(36);
  console.log(
    `職位：${position.currentVersion?.name}（${position.currentVersion?.questionCount} 題）`,
  );
  console.log(`建立 ${N} 位測試學生（loadtest-${runId}-*）…`);
  const students = [];
  for (let i = 0; i < N; i++) {
    const user = await db.user.create({
      data: {
        email: `loadtest-${runId}-${i}@loadtest.invalid`,
        passwordHash: 'x',
        role: 'student',
        departmentId: department.id,
        cohortId: cohort.id,
        emailVerifiedAt: new Date(),
        consentAt: new Date(),
      },
    });
    const { token } = await createSession(user.id as UserId);
    students.push({ user, cookie: sessionCookie(token).split(';')[0]! });
  }

  const startAt = Date.now() + 1000;
  const t0 = new Date();
  console.log(`${N} 位學生同時按「開始面試」…`);
  const results = await Promise.all(
    students.map((s, i) => runOne(i, s.cookie, position.id, startAt)),
  );
  const wall = Date.now() - startAt;

  const ok = results.filter((r) => r.finalStatus === 'scored');
  const failed = results.filter((r) => r.finalStatus !== 'scored');
  const ids = results.flatMap((r) => (r.interviewId ? [r.interviewId] : []));
  const fallback = await db.interview.count({ where: { id: { in: ids }, usedFallback: true } });

  console.log('\n===== 結果 =====');
  console.log(`同時人數 ${N}，全部跑完 ${(wall / 1000).toFixed(0)} 秒`);
  console.log(`評分完成 ${ok.length}／${N}；改用備用題 ${fallback} 場`);
  console.log(`按下開始到題目出現：${stats(results.flatMap((r) => r.waitForQuestionsMs ?? []))}`);
  console.log(`送出最後一題到評分完成：${stats(results.flatMap((r) => r.waitForScoreMs ?? []))}`);
  for (const r of failed) console.log(`  學生 ${r.i}：${r.finalStatus ?? ''} ${r.error ?? ''}`);

  const calls = await db.$queryRaw<
    {
      purpose: string;
      status: string;
      n: bigint;
      avg_s: number;
      p90_s: number;
      max_s: number;
      cost: number;
    }[]
  >`
    SELECT purpose::text, status::text, count(*) AS n,
           round(avg(latency_ms) / 1000.0, 1)::float AS avg_s,
           round((percentile_cont(0.9) WITHIN GROUP (ORDER BY latency_ms) / 1000.0)::numeric, 1)::float AS p90_s,
           round(max(latency_ms) / 1000.0, 1)::float AS max_s,
           sum(cost)::float AS cost
    FROM ai_call_logs
    WHERE created_at >= ${t0} AND (interview_id = ANY(${ids}::uuid[]) OR interview_id IS NULL)
    GROUP BY 1, 2 ORDER BY 1, 2`;
  console.log('\nAI 呼叫（用途／狀態／次數／平均／P90／最長／費用）：');
  let total = 0;
  for (const c of calls) {
    total += c.cost;
    console.log(
      `  ${c.purpose} ${c.status} ×${c.n}  ${c.avg_s}s / ${c.p90_s}s / ${c.max_s}s  US$${c.cost.toFixed(4)}`,
    );
  }
  console.log(
    `  合計 US$${total.toFixed(4)}，平均每場 US$${(total / Math.max(1, ids.length)).toFixed(4)}`,
  );

  if (values.keep) {
    console.log(`\n保留測試學生（信箱 loadtest-${runId}-*@loadtest.invalid）。`);
  } else {
    for (const s of students) {
      await deleteStudent(
        { role: 'super_admin', userId: admin.id as UserId },
        s.user.id,
        s.user.email,
        { ip: 'load-test' },
      ).catch((e) => console.log(`刪除 ${s.user.email} 失敗：${e.message}`));
    }
    console.log(`\n已刪除 ${N} 位測試學生（面試已匿名化，費用紀錄保留）。`);
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => getDb().$disconnect());
