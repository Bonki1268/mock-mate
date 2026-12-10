import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeS3 = {
  url: string;
  /** 路徑（含 bucket）對內容。 */
  objects: Map<string, Buffer>;
  authorizations: string[];
  failing: boolean;
  /** 只讓上傳失敗、刪除照常成功（例如儲存桶容量滿了）。 */
  failingPuts: boolean;
  /** 讓下一個上傳停在伺服器端，直到呼叫 release。 */
  pauseNextPut(): { arrived: Promise<void>; release: () => void };
  close(): Promise<void>;
};

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** 行程內的 S3 相容 HTTP 伺服器：只支援這支程式用到的 PutObject 與 DeleteObject（路徑式）。 */
export async function startFakeS3(): Promise<FakeS3> {
  const fake: FakeS3 = {
    url: '',
    objects: new Map(),
    authorizations: [],
    failing: false,
    failingPuts: false,
    pauseNextPut() {
      let arrive!: () => void;
      let release!: () => void;
      const arrived = new Promise<void>((r) => (arrive = r));
      const released = new Promise<void>((r) => (release = r));
      paused = { arrive, released };
      return { arrived, release };
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  let paused: { arrive: () => void; released: Promise<void> } | undefined;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname.slice(1));
      const data = await body(req);
      if (paused && req.method === 'PUT') {
        const { arrive, released } = paused;
        paused = undefined;
        arrive();
        await released;
      }
      fake.authorizations.push(String(req.headers.authorization ?? ''));
      if (fake.failing || (fake.failingPuts && req.method === 'PUT')) {
        res.writeHead(500, { 'content-type': 'application/xml' });
        res.end('<Error><Code>InternalError</Code><Message>boom</Message></Error>');
        return;
      }
      if (req.method === 'PUT') {
        fake.objects.set(path, data);
        res.writeHead(200, { etag: '"fake"' });
      } else if (req.method === 'DELETE') {
        fake.objects.delete(path);
        res.writeHead(204);
      } else {
        res.writeHead(405);
      }
      res.end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
