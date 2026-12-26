import argon2 from 'argon2';
import pg from 'pg';
import { test as base, expect, type APIResponse, type Locator, type Page } from '@playwright/test';
import { testDatabaseUrl } from '../tests/database-url';
import { COHORT, DEPARTMENT } from './global-setup';

const MAILPIT = 'http://127.0.0.1:8025/api/v1';

export { expect };

/**
 * 每個測試用自己的來源位址（X-Forwarded-For），登入與註冊的頻率限制才不會被
 * 同一台機器上的其他測試用完。頻率限制本身另有整合測試涵蓋。
 */
export const test = base.extend({
  extraHTTPHeaders: async ({}, use) => {
    const octet = () => 1 + Math.floor(Math.random() * 250);
    await use({ 'x-forwarded-for': `10.${octet()}.${octet()}.${octet()}` });
  },
});

export function uniqueEmail(prefix = 'student'): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@school.edu.tw`;
}

/** 等 Mailpit 收到寄給某信箱的信，回傳內文裡的第一個連結。 */
export async function linkInMail(to: string, subjectIncludes?: string): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = (await (
      await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${to}`)}`, {
        signal: AbortSignal.timeout(5000),
      })
    ).json()) as { messages: { ID: string; Subject: string }[] };
    const hit = list.messages.find((m) => !subjectIncludes || m.Subject.includes(subjectIncludes));
    if (hit) {
      const detail = (await (
        await fetch(`${MAILPIT}/message/${hit.ID}`, { signal: AbortSignal.timeout(5000) })
      ).json()) as {
        Text: string;
      };
      const link = /https?:\/\/\S+/.exec(detail.Text)?.[0];
      if (link) return link;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`等不到寄給 ${to} 的信`);
}

export async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('學校信箱').fill(email);
  await page.getByLabel('密碼').fill(password);
  await page.getByRole('button', { name: '登入' }).click();
}

export async function register(
  page: Page,
  email: string,
  password: string,
  department = '資訊工程系',
) {
  await page.goto('/register');
  await page.getByLabel('學校信箱').fill(email);
  await page.getByLabel('密碼').fill(password);
  await page.getByLabel('系所').selectOption({ label: department });
  await page.getByLabel('畢業屆別').selectOption({ label: '115 屆' });
  await page.getByLabel('我已閱讀並同意').check();
  await page.getByRole('button', { name: '註冊' }).click();
  await expect(page.getByText('請到信箱收驗證信')).toBeVisible();
}

/** 登入並等到離開登入頁，之後再 goto 才不會打斷還在送出的登入。 */
export async function signIn(page: Page, email: string, password: string) {
  await login(page, email, password);
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** 登出並等到回到登入頁；還沒登出完就開 /login，會因為仍在登入狀態被導回首頁。 */
export async function signOut(page: Page) {
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await page.waitForURL(/\/login/);
}

/** 直接在資料庫建立一位系所管理員（已驗證、已設好密碼），省去寄信與設定密碼的步驟。 */
export async function seedDeptAdmin(departmentName: string, password: string): Promise<string> {
  const email = uniqueEmail('deptadmin');
  const client = new pg.Client({
    connectionString: testDatabaseUrl(),
  });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO users (id, email, password_hash, role, department_id, email_verified_at, updated_at)
       SELECT gen_random_uuid(), $1, $2, 'dept_admin', d.id, now(), now() FROM departments d WHERE d.name = $3`,
      [email, await argon2.hash(password, { type: argon2.argon2id }), departmentName],
    );
  } finally {
    await client.end();
  }
  return email;
}

/**
 * 點連結換頁後，等網址換好再操作表單。Next 換頁時，頁面會先顯示一次、在更新網址的同一刻重新建立，
 * 這之前輸入的內容會被清掉；真人不會在幾十毫秒內開始輸入，自動化測試會。
 */
export async function settle(page: Page, url: RegExp) {
  await page.waitForURL(url);
  await page.waitForTimeout(300);
}

function dbClient() {
  return new pg.Client({ connectionString: testDatabaseUrl() });
}

/** 直接在資料庫建立一位已驗證的學生（資訊工程系、115 屆），省去註冊與收信。 */
export async function seedStudent(password: string): Promise<string> {
  const email = uniqueEmail('student');
  const client = dbClient();
  await client.connect();
  try {
    await client.query(
      `INSERT INTO users (id, email, password_hash, role, department_id, cohort_id, email_verified_at, consent_at, updated_at)
       SELECT gen_random_uuid(), $1, $2, 'student', d.id, c.id, now(), now(), now()
       FROM departments d, cohorts c WHERE d.name = $3 AND c.label = $4`,
      [email, await argon2.hash(password, { type: argon2.argon2id }), DEPARTMENT, COHORT],
    );
  } finally {
    await client.end();
  }
  return email;
}

/**
 * 直接在資料庫建立一個上架、適用全部系所的職位（一個題型、一個類別，不建備用題）。
 * 出題由 MOCKMATE_FAKE_AI 的假服務商回答；職位名稱含 FAKE_FAIL 時假服務商會失敗，因為沒有備用題，整場出題失敗。
 */
export async function seedPosition(name: string, questionCount = 3): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    const { rows } = await client.query<{ type_id: string; category_id: string }>(
      `WITH t AS (INSERT INTO question_types (id, name, sort_order, updated_at) VALUES (gen_random_uuid(), $1, 0, now()) RETURNING id),
            c AS (INSERT INTO position_categories (id, name, updated_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id)
       SELECT t.id AS type_id, c.id AS category_id FROM t, c`,
      [`${name}-類`],
    );
    const { type_id: typeId, category_id: categoryId } = rows[0]!;
    const creator = '00000000-0000-0000-0000-000000000000';
    const position = await client.query<{ id: string }>(
      `INSERT INTO positions (id, category_id, status, all_departments, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 'active', true, $2, now()) RETURNING id`,
      [categoryId, creator],
    );
    const positionId = position.rows[0]!.id;
    const version = await client.query<{ id: string }>(
      `INSERT INTO position_versions (id, position_id, version_no, name, description, question_count, type_ratio, difficulty, scoring_focus, department_ids, created_by, updated_at)
       VALUES (gen_random_uuid(), $1, 1, $2, '負責後端服務的設計與維護。', $3, $4, 'medium', '["問題分析"]', '{"all":true,"ids":[]}', $5, now()) RETURNING id`,
      [positionId, name, questionCount, JSON.stringify({ [typeId]: 100 }), creator],
    );
    await client.query('UPDATE positions SET current_version_id = $1 WHERE id = $2', [
      version.rows[0]!.id,
      positionId,
    ]);
  } finally {
    await client.end();
  }
}

/** 把所有職位停用，讓之後的測試看到沒有職位的首頁。 */
export async function disableAllPositions(): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    await client.query("UPDATE positions SET status = 'disabled', updated_at = now()");
  } finally {
    await client.end();
  }
}

const PURPOSES = ['question', 'scoring', 'classify', 'preview', 'injection_test'];
const CLAUDE_STEP = { connectionId: 'anthropic', model: 'claude-opus-5-5', timeoutSeconds: 60 };

/**
 * 直接寫入 ai_config：文字用途照預設用 Anthropic，語音轉寫接一個校內的 openai_compatible 連線。
 * model 為 null 代表轉寫路由沒有步驟（語音作答關閉）；MOCKMATE_FAKE_AI 讓這個連線不會真的連出去。
 */
export async function setVoiceRoute(model: string | null): Promise<void> {
  const config = {
    connections: [
      { id: 'anthropic', label: 'Anthropic', kind: 'anthropic' },
      {
        id: 'whisper',
        label: '校內 Whisper',
        kind: 'openai_compatible',
        baseUrl: 'http://whisper.school.test:8000/v1',
        isLocal: true,
        structuredOutput: 'prompt_only',
        maxConcurrency: 1,
        requiresApiKey: false,
      },
    ],
    routes: {
      ...Object.fromEntries(PURPOSES.map((p) => [p, { steps: [CLAUDE_STEP] }])),
      transcribe: {
        steps: model ? [{ connectionId: 'whisper', model, timeoutSeconds: 30 }] : [],
      },
    },
    prices: [
      {
        connectionId: 'anthropic',
        model: 'claude-opus-5-5',
        inputPerMillion: 4,
        outputPerMillion: 20,
      },
    ],
  };
  const client = dbClient();
  await client.connect();
  try {
    await client.query(
      `INSERT INTO settings (key, value, is_secret, updated_at) VALUES ('ai_config', $1, false, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(config)],
    );
  } finally {
    await client.end();
  }
}

/** 刪掉一個設定，回到預設值；用在會改設定的測試結束時，不靠畫面操作還原。 */
export async function resetSetting(key: string): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    await client.query('DELETE FROM settings WHERE key = $1', [key]);
  } finally {
    await client.end();
  }
}

export async function seedDepartment(name: string): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    await client.query(
      'INSERT INTO departments (id, name, updated_at) VALUES (gen_random_uuid(), $1, now())',
      [name],
    );
  } finally {
    await client.end();
  }
}

export async function setInterviewStatus(id: string, status: string): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    await client.query(
      'UPDATE interviews SET status = $1::"InterviewStatus", updated_at = now() WHERE id = $2::uuid',
      [status, id],
    );
  } finally {
    await client.end();
  }
}

/** 直接寫一筆操作日誌；departmentName 為 null 代表全站的紀錄（沒有系所）。 */
export async function insertAudit(action: string, departmentName: string | null): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, action, target_type, department_id, ip, updated_at)
       VALUES (gen_random_uuid(), NULL, $1, 'e2e', (SELECT id FROM departments WHERE name = $2), 'system', now())`,
      [action, departmentName],
    );
  } finally {
    await client.end();
  }
}

/** 像真人連按：按下去後不等畫面，隔一小段時間在同一個位置再按一次。 */
export async function doubleTap(page: Page, button: Locator, gapMs = 150) {
  await expect(button).toBeEnabled();
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(x, y);
  await page.waitForTimeout(gapMs);
  await page.mouse.click(x, y);
}

/** 把目前這題第一次顯示的時間往前移，讓它在幾秒後到時間（每題預設 300 秒）。 */
export async function expireCurrentQuestionIn(email: string, seconds: number): Promise<void> {
  const client = dbClient();
  await client.connect();
  try {
    await client.query(
      `UPDATE interview_questions SET shown_at = now() - make_interval(secs => 300 - $2)
       WHERE id = (
         SELECT q.id FROM interview_questions q
         JOIN interviews i ON i.id = q.interview_id
         JOIN users u ON u.id = i.student_id
         WHERE u.email = $1 AND q.shown_at IS NOT NULL ORDER BY q.seq DESC LIMIT 1)`,
      [email, seconds],
    );
  } finally {
    await client.end();
  }
}

/** 直接問伺服器目前這題的草稿（用登入中的身分）。 */
export async function serverDraft(page: Page, interviewId: string): Promise<string> {
  const view = await (await page.request.get(`/api/interviews/${interviewId}`)).json();
  return view.current.draft;
}

/** 資料庫裡這一題的回答；還沒有任何內容是 null。 */
export async function dbAnswer(interviewId: string, seq: number) {
  const client = dbClient();
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT a.raw_text AS text, a.auto_submitted AS auto, a.submitted_at IS NOT NULL AS submitted
       FROM answers a JOIN interview_questions q ON q.id = a.question_id
       WHERE q.interview_id = $1 AND q.seq = $2`,
      [interviewId, seq],
    );
    return (rows[0] as { text: string; auto: boolean; submitted: boolean } | undefined) ?? null;
  } finally {
    await client.end();
  }
}

/** 資料庫裡這場面試的評價。 */
export async function dbRating(interviewId: string) {
  const client = dbClient();
  await client.connect();
  try {
    const { rows } = await client.query(
      'SELECT rating, rating_comment FROM interviews WHERE id = $1',
      [interviewId],
    );
    return [rows[0].rating, rows[0].rating_comment] as [number | null, string | null];
  } finally {
    await client.end();
  }
}

export type HeldWrite = {
  body: { text?: string; [key: string]: unknown };
  /** 伺服器的回答；還沒送到伺服器是 null。存好要看 result.saved，不是有回應就算。 */
  result: { saved?: boolean; [key: string]: unknown } | null;
  /** 讓請求現在送到伺服器。瀏覽器已經中止的也會送到，和真的網路一樣。 */
  arrive: () => Promise<HeldWrite['result']>;
  /** 把伺服器的回答交給瀏覽器；瀏覽器已經不等了就沒有作用。 */
  respond: () => Promise<void>;
};

/** 攔住寫入請求：held 列出的第幾個（從 0 開始）停住，由測試決定何時送到、何時回應；其他照常。 */
export async function holdWrites(page: Page, url: RegExp, held: number[]) {
  const writes: HeldWrite[] = [];
  await page.route(url, async (route) => {
    const request = route.request();
    let response: APIResponse | null = null;
    const write: HeldWrite = {
      body: request.postDataJSON(),
      result: null,
      arrive: async () => {
        response = await page.request.fetch(request.url(), {
          method: request.method(),
          data: request.postDataJSON(),
          headers: { origin: new URL(request.url()).origin },
        });
        return (write.result = await response.json());
      },
      respond: async () => {
        if (!response) await write.arrive();
        await route.fulfill({ response: response! }).catch(() => undefined);
      },
    };
    // 測試結束時可能還有一筆在路上；結果沒寫進 result，要看它的測試自己會失敗。
    if (!held.includes(writes.push(write) - 1)) await write.respond().catch(() => undefined);
  });
  return writes;
}

/** 像 holdWrites，但第 n 個請求延遲 delays[n] 毫秒後自己送到並回應；'never' 一直沒有回應。 */
export async function delayWrites(page: Page, url: RegExp, delays: (number | 'never')[]) {
  const writes = await holdWrites(
    page,
    url,
    delays.map((_, i) => i),
  );
  const push = writes.push.bind(writes);
  writes.push = (write) => {
    const delay = delays[writes.length];
    if (typeof delay === 'number') setTimeout(() => void write.respond(), delay);
    return push(write);
  };
  return writes;
}

/** 把瀏覽器的時鐘快轉到這題剩下幾秒（要先 page.clock.install）；伺服器的時間不變。 */
export async function skipToSecondsLeft(page: Page, seconds: number) {
  const timer = page.getByRole('timer', { name: '剩餘時間' });
  const [m, s] = (await timer.innerText()).split(':').map(Number);
  await page.clock.fastForward((m! * 60 + s! - seconds) * 1000);
}

/** 停住下一次讀取（GET）：到了才算 arrived；release 時才真的去問伺服器，再把結果交給畫面。 */
export async function holdNextRead(page: Page, url: RegExp) {
  let arrived = false;
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    url,
    async (route) => {
      arrived = true;
      await released;
      await route.continue();
    },
    { times: 1 },
  );
  return { arrived: () => arrived, release };
}
