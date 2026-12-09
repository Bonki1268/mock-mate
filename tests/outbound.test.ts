import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addressClass,
  addressAllowed,
  outboundRequest,
  OutboundError,
  type Resolver,
} from '@/server/ai/outbound';

describe('addressClass', () => {
  it.each([
    ['169.254.169.254', 'always'],
    ['100.100.100.200', 'always'],
    ['fd00:ec2::254', 'always'],
    ['::ffff:100.100.100.200', 'always'],
    ['100.100.100.201', 'private'],
    ['fd00:ec2::255', 'private'],
    ['169.254.0.1', 'always'],
    ['0.0.0.0', 'always'],
    ['0.1.2.3', 'always'],
    ['224.0.0.1', 'always'],
    ['239.255.255.250', 'always'],
    ['255.255.255.255', 'always'],
    ['240.0.0.1', 'always'],
    ['fe80::1', 'always'],
    ['febf::1', 'always'],
    ['::', 'always'],
    ['ff02::1', 'always'],
    ['::ffff:169.254.169.254', 'always'],
    ['::ffff:a9fe:a9fe', 'always'],
    ['64:ff9b::a9fe:a9fe', 'always'],
    ['127.0.0.1', 'private'],
    ['127.255.255.254', 'private'],
    ['10.1.2.3', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.1', 'private'],
    ['100.64.0.1', 'private'],
    ['100.127.255.255', 'private'],
    ['::1', 'private'],
    ['fc00::1', 'private'],
    ['fd12:3456::1', 'private'],
    ['::ffff:127.0.0.1', 'private'],
    ['::ffff:10.0.0.1', 'private'],
    ['2002:7f00:1::1', 'private'],
    ['172.15.255.255', 'public'],
    ['172.32.0.1', 'public'],
    ['100.63.255.255', 'public'],
    ['100.128.0.1', 'public'],
    ['169.253.1.1', 'public'],
    ['8.8.8.8', 'public'],
    ['223.255.255.255', 'public'],
    ['2606:4700::1111', 'public'],
    ['2001:4860:4860::8888', 'public'],
    ['fec0::1', 'public'],
    ['::ffff:8.8.8.8', 'public'],
  ])('%s 是 %s', (ip, expected) => {
    expect(addressClass(ip)).toBe(expected);
  });

  it('不是 IP 的字串一律視為不安全', () => {
    for (const bad of ['', 'localhost', '1.2.3', '1.2.3.256', 'gggg::1', '1:2:3:4:5:6:7:8:9']) {
      expect(addressClass(bad)).toBe('always');
    }
  });
});

describe('addressAllowed', () => {
  it('雲端連線只能連公開位址，校內連線可以連內網與本機，但都不能連 metadata 位址', () => {
    expect(addressAllowed('8.8.8.8', false)).toBe(true);
    expect(addressAllowed('10.0.0.5', false)).toBe(false);
    expect(addressAllowed('127.0.0.1', false)).toBe(false);
    expect(addressAllowed('10.0.0.5', true)).toBe(true);
    expect(addressAllowed('127.0.0.1', true)).toBe(true);
    expect(addressAllowed('169.254.169.254', true)).toBe(false);
    expect(addressAllowed('100.100.100.200', true)).toBe(false);
    expect(addressAllowed('fd00:ec2::254', true)).toBe(false);
    expect(addressAllowed('fe80::1', true)).toBe(false);
  });
});

const resolveTo =
  (...addresses: string[]): Resolver =>
  async () =>
    addresses;

const refusal = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('應該被拒絕');
    },
    (e: unknown) => {
      expect(e).toBeInstanceOf(OutboundError);
      return e as OutboundError;
    },
  );

describe('outboundRequest：網址檢查', () => {
  const call = (url: string, isLocal: boolean, resolve?: Resolver) =>
    outboundRequest({ url, method: 'GET', isLocal, timeoutMs: 2000 }, resolve);

  it.each([
    ['ftp://example.com/v1', true],
    ['file:///etc/passwd', true],
    ['http://user:pw@example.com/v1', true],
  ])('%s 被拒絕', async (url, isLocal) => {
    expect((await refusal(call(url, isLocal))).code).toBe('invalid_url');
  });

  it('雲端連線必須是 https', async () => {
    const err = await refusal(call('http://api.example.com/v1', false, resolveTo('8.8.8.8')));
    expect(err.code).toBe('invalid_url');
  });

  it.each([
    'http://169.254.169.254/latest/meta-data',
    'http://[fe80::1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://2852039166/',
  ])('網址直接寫 metadata 位址 %s 被拒絕，連校內連線也一樣', async (url) => {
    expect((await refusal(call(url, true))).code).toBe('blocked_address');
  });

  it('雲端連線的網址是本機或內網位址時被拒絕', async () => {
    for (const url of ['https://127.0.0.1/v1', 'https://[::1]/v1', 'https://10.0.0.8/v1']) {
      expect((await refusal(call(url, false))).code).toBe('blocked_address');
    }
  });

  it('主機名稱解析到 169.254.169.254 時被拒絕，不會連過去', async () => {
    const err = await refusal(
      call('http://metadata.attacker.test/v1', true, resolveTo('169.254.169.254')),
    );
    expect(err.code).toBe('blocked_address');
  });

  it('只要解析結果裡有一個被禁止的位址就拒絕', async () => {
    const err = await refusal(
      call('https://mixed.attacker.test/v1', false, resolveTo('8.8.8.8', '169.254.169.254')),
    );
    expect(err.code).toBe('blocked_address');
  });

  it('雲端連線的主機名稱解析到內網位址時被拒絕', async () => {
    const err = await refusal(
      call('https://internal.attacker.test/', false, resolveTo('10.0.0.5')),
    );
    expect(err.code).toBe('blocked_address');
  });

  it('錯誤訊息是固定的繁體中文，不含網址或位址', async () => {
    const err = await refusal(call('http://169.254.169.254/secret-path', true));
    expect(err.message).toMatch(/[一-鿿]/);
    expect(err.message).not.toContain('169.254');
    expect(err.message).not.toContain('secret-path');
  });
});

describe('outboundRequest：連線到校內伺服器', () => {
  let server: Server;
  let port: number;
  const seen: { host?: string; auth?: string; method?: string; body: string }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        seen.push({
          host: req.headers.host,
          auth: req.headers.authorization,
          method: req.method,
          body: Buffer.concat(chunks).toString(),
        });
        if (req.url === '/redirect') {
          res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
        } else if (req.url === '/big') {
          res.writeHead(200).end(Buffer.alloc(5000, 'x'));
        } else if (req.url === '/slow') {
          setTimeout(() => res.writeHead(200).end('late'), 1000);
        } else if (req.url === '/error') {
          res.writeHead(500).end('internal secret detail');
        } else {
          res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const local = (path: string, over: Partial<Parameters<typeof outboundRequest>[0]> = {}) =>
    outboundRequest(
      {
        url: `http://whisper.school.test:${port}${path}`,
        method: 'POST',
        isLocal: true,
        timeoutMs: 2000,
        ...over,
      },
      resolveTo('127.0.0.1'),
    );

  it('校內連線可連到本機位址，Host 仍是原本的主機名稱，並送出標頭與內容', async () => {
    const res = await local('/v1/x', {
      headers: { authorization: 'Bearer k' },
      body: new TextEncoder().encode('hello'),
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body.toString())).toEqual({ ok: true });
    expect(seen.at(-1)).toMatchObject({
      host: `whisper.school.test:${port}`,
      auth: 'Bearer k',
      method: 'POST',
      body: 'hello',
    });
  });

  it('同一個網址設成雲端連線時，連線前就被拒絕', async () => {
    const before = seen.length;
    const err = await refusal(local('/v1/x', { isLocal: false }));
    expect(['invalid_url', 'blocked_address']).toContain(err.code);
    expect(seen).toHaveLength(before);
  });

  it('不跟隨轉址，3xx 當成錯誤', async () => {
    expect((await refusal(local('/redirect'))).code).toBe('redirect');
  });

  it('回應超過上限時中止', async () => {
    expect((await refusal(local('/big', { maxResponseBytes: 1000 }))).code).toBe('too_large');
  });

  it('超過逾時時中止', async () => {
    expect((await refusal(local('/slow', { timeoutMs: 100 }))).code).toBe('timeout');
  });

  it('非 2xx 的狀態碼回傳給呼叫端判斷，內容不外洩到錯誤訊息', async () => {
    const res = await local('/error');
    expect(res.status).toBe(500);
  });
});
