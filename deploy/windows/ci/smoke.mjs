// 由 test.ps1 呼叫，從外面打正在執行的網站。每個請求都開新連線，來源的連接埠才會每次不同。
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';

const [command, base, ...rest] = process.argv.slice(2);
const EMAIL = 'admin@example.com';
const PASSWORD = 'windows ci password 1';

function send(path, { method = 'GET', body, headers = {}, origin = base } = {}) {
  const url = new URL(path, origin);
  const payload = body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method,
        agent: false,
        rejectUnauthorized: false, // 測試用自簽憑證
        headers: {
          origin: base,
          ...(payload === undefined
            ? {}
            : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            raw: res.rawHeaders,
            text,
            json: () => JSON.parse(text),
          });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

async function login() {
  const res = await send('/api/auth/login', {
    method: 'POST',
    body: { email: EMAIL, password: PASSWORD },
  });
  assert.equal(res.status, 200, res.text);
  const cookie = res.headers['set-cookie'][0];
  return { cookie: cookie.split(';')[0], raw: cookie };
}

const createDepartment = (cookie, name, headers = {}) =>
  send('/api/admin/departments', {
    method: 'POST',
    body: { name },
    headers: { cookie, ...headers },
  });

const commands = {
  /** 用 create-admin 的連結設定密碼、登入、建立系所，再從後台手動備份一次。 */
  async setup(link) {
    const token = new URL(link).searchParams.get('token');
    const reset = await send('/api/auth/reset-password', {
      method: 'POST',
      body: { token, password: PASSWORD },
    });
    assert.equal(reset.status, 200, reset.text);
    const { cookie } = await login();
    assert.equal((await createDepartment(cookie, '測試系')).status, 201);
    const started = await send('/api/admin/backups', { method: 'POST', headers: { cookie } });
    assert.equal(started.status, 202, started.text);
    for (let i = 0; ; i++) {
      const { items } = (await send('/api/admin/backups', { headers: { cookie } })).json();
      if (items[0].status !== 'running') {
        assert.equal(items[0].status, 'succeeded', JSON.stringify(items[0]));
        break;
      }
      assert.ok(i < 60, '備份沒有在 60 秒內完成');
      await new Promise((r) => setTimeout(r, 1000));
    }
  },

  async login() {
    await login();
  },

  async department(name) {
    const { cookie } = await login();
    assert.equal((await createDepartment(cookie, name)).status, 201);
  },

  /** 經過 IIS 的行為。 */
  async iis() {
    const host = new URL(base).host;

    const redirect = await send('/login?next=%2Fhome%20a', { origin: `http://${host}` });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.location, `${base}/login?next=%2Fhome%20a`);

    const page = await send('/login', { headers: { 'x-forwarded-proto': 'http' } });
    assert.equal(page.status, 200);
    assert.match(page.text, /登入/);
    const names = page.raw.filter((_, i) => i % 2 === 0).map((n) => n.toLowerCase());
    for (const name of ['x-frame-options', 'x-content-type-options', 'content-security-policy']) {
      assert.equal(names.filter((n) => n === name).length, 1, `${name} 要剛好一個`);
    }
    // 程式只在 X-Forwarded-Proto 是 https 時送 HSTS：上面帶了假的 http，仍然要有。
    assert.ok(names.includes('strict-transport-security'), '客戶端的 X-Forwarded-Proto 沒有被蓋掉');
    assert.ok(!names.includes('x-powered-by'));

    const asset = page.text.match(/\/_next\/static\/[^"\\]+\.(?:js|css)/)[0];
    assert.equal((await send(asset)).status, 200);

    const home = await send('/');
    assert.ok([200, 307].includes(home.status), `首頁回 ${home.status}`);

    const errors = [
      [await send('/api/admin/departments'), 401],
      [await send('/api/auth/login', { method: 'POST', body: {} }), 400],
      [
        await send('/api/auth/login', {
          method: 'POST',
          body: {},
          headers: { origin: 'https://evil.example' },
        }),
        403,
      ],
      // 比最長的錄音大；要由程式回答，不是 IIS 擋下。
      [
        await send('/api/interviews/00000000-0000-4000-8000-000000000000/transcriptions', {
          method: 'POST',
          body: Buffer.alloc(8_000_000),
        }),
        401,
      ],
    ];
    for (const [res, status] of errors) {
      assert.equal(res.status, status, res.text.slice(0, 300));
      assert.ok(res.json().error.message);
    }

    const { cookie, raw } = await login();
    assert.match(raw, /; Secure/);
    const created = await createDepartment(cookie, '經過 IIS', { 'x-forwarded-for': '6.6.6.6' });
    assert.equal(created.status, 201, created.text);
  },

  /** 登入次數依真實 IP 計算：換連接埠、偽造 X-Forwarded-For 都不能重新計算。 */
  async limit() {
    let last;
    for (let i = 0; i < 205; i++) {
      last = await send('/api/auth/login', {
        method: 'POST',
        body: {},
        headers: { 'x-forwarded-for': `6.6.6.${i}` },
      });
    }
    assert.equal(last.status, 429, last.text);
    assert.equal(last.json().error.code, 'rate_limited');
  },
};

await commands[command](...rest);
console.log(`${command} 通過`);
