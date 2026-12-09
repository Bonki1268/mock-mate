import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

/**
 * openai_compatible 連線是管理員填的網址，伺服器會替他去連，所以所有外送請求都走這裡（issue #2）：
 * 先檢查網址，自己解析主機名稱，檢查每個位址，再只連到檢查過的位址（防 DNS rebinding）。
 */

export type OutboundErrorCode =
  'invalid_url' | 'blocked_address' | 'redirect' | 'too_large' | 'timeout' | 'network';

const MESSAGES: Record<OutboundErrorCode, string> = {
  invalid_url:
    '連線網址不符合規定：只能用 http 或 https，雲端連線必須用 https，網址內不能帶帳號密碼。',
  blocked_address: '連線網址指向不允許的位址，系統不會連過去。',
  redirect: '對方回應轉址，基於安全不會跟隨，請直接填寫最後的網址。',
  too_large: '對方回應的內容過大，已中止。',
  timeout: '對方沒有在時間內回應。',
  network: '連不上對方的伺服器，請檢查網址與伺服器的網路。',
};

/** 訊息是固定文字，不帶網址、位址或對方回傳的內容。 */
export class OutboundError extends Error {
  constructor(readonly code: OutboundErrorCode) {
    super(MESSAGES[code]);
  }
}

/** always：任何連線都不能連；private：本機與內網，只有校內連線可以連；public：其餘。 */
export type AddressClass = 'always' | 'private' | 'public';

function parseV4(text: string): number[] | undefined {
  const parts = text.split('.');
  if (parts.length !== 4) return undefined;
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return bytes.every((b) => b <= 255) ? bytes : undefined;
}

function parseV6(text: string): number[] | undefined {
  const [address = '', zone] = text.split('%');
  if (zone === '') return undefined;
  const halves = address.split('::');
  if (halves.length > 2) return undefined;
  const groups = (part: string): number[] | undefined => {
    if (part === '') return [];
    const words: number[] = [];
    const pieces = part.split(':');
    for (const [i, piece] of pieces.entries()) {
      if (i === pieces.length - 1 && piece.includes('.')) {
        const v4 = parseV4(piece);
        if (!v4) return undefined;
        words.push(v4[0]! * 256 + v4[1]!, v4[2]! * 256 + v4[3]!);
      } else if (/^[0-9a-f]{1,4}$/i.test(piece)) {
        words.push(parseInt(piece, 16));
      } else {
        return undefined;
      }
    }
    return words;
  };
  const head = groups(halves[0]!);
  const tail = groups(halves[1] ?? '');
  if (!head || !tail) return undefined;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const words = [...head, ...Array<number>(halves.length === 1 ? 0 : missing).fill(0), ...tail];
  return words.flatMap((w) => [w >> 8, w & 255]);
}

function classifyV4([a, b, c, d]: number[]): AddressClass {
  if (a === 100 && b === 100 && c === 100 && d === 200) return 'always'; // 阿里雲 metadata
  if (a === 0 || (a === 169 && b === 254) || a! >= 224) return 'always';
  if (a === 127 || a === 10 || (a === 172 && b! >= 16 && b! <= 31)) return 'private';
  if ((a === 192 && b === 168) || (a === 100 && b! >= 64 && b! <= 127)) return 'private';
  return 'public';
}

const AWS_IMDS_V6 = [0xfd, 0x00, 0x0e, 0xc2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x54];

function classifyV6(bytes: number[]): AddressClass {
  const zeroUntil = (n: number) => bytes.slice(0, n).every((b) => b === 0);
  if (zeroUntil(15) && bytes[15] === 0) return 'always';
  if (zeroUntil(15) && bytes[15] === 1) return 'private';
  if (bytes[0] === 0xff) return 'always';
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return 'always';
  if (AWS_IMDS_V6.every((b, i) => bytes[i] === b)) return 'always';
  if ((bytes[0]! & 0xfe) === 0xfc) return 'private';
  const embedded = (from: number) => classifyV4(bytes.slice(from, from + 4));
  if (zeroUntil(10) && bytes[10] === 0xff && bytes[11] === 0xff) return embedded(12);
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
    if (bytes.slice(4, 12).every((b) => b === 0)) return embedded(12);
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return embedded(2);
  return 'public';
}

/** 位址解析失敗（不是 IP）一律當作不安全。 */
export function addressClass(address: string): AddressClass {
  const v4 = parseV4(address);
  if (v4) return classifyV4(v4);
  const v6 = parseV6(address);
  return v6 ? classifyV6(v6) : 'always';
}

export function addressAllowed(address: string, isLocal: boolean): boolean {
  const kind = addressClass(address);
  return kind === 'public' || (kind === 'private' && isLocal);
}

export type Resolver = (hostname: string) => Promise<string[]>;

const systemResolver: Resolver = async (hostname) =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map((a) => a.address);

/** 連線時才呼叫的解析函式：任何一個位址不合規就整個拒絕，合規的才交給 socket 連線。 */
function pinnedLookup(isLocal: boolean, resolve: Resolver): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0 || !addresses.every((a) => addressAllowed(a, isLocal))) {
          callback(new OutboundError('blocked_address'), '', 4);
          return;
        }
        if (options.all) {
          callback(
            null,
            addresses.map((address) => ({ address, family: isIP(address) })),
          );
        } else {
          callback(null, addresses[0]!, isIP(addresses[0]!));
        }
      },
      () => callback(new OutboundError('network'), '', 4),
    );
  };
}

export type OutboundRequest = {
  url: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: Uint8Array;
  isLocal: boolean;
  timeoutMs: number;
  maxResponseBytes?: number;
};
export type OutboundResponse = { status: number; body: Buffer };

const DEFAULT_MAX_RESPONSE_BYTES = 1_000_000;

function checkedUrl(raw: string, isLocal: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OutboundError('invalid_url');
  }
  const schemeOk = url.protocol === 'https:' || (url.protocol === 'http:' && isLocal);
  if (!schemeOk || url.username || url.password) throw new OutboundError('invalid_url');
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && !addressAllowed(literal, isLocal))
    throw new OutboundError('blocked_address');
  return url;
}

/**
 * 不跟隨轉址、不重用連線（連線池不分政策，重用會讓內網連線被雲端設定沿用），
 * 回應超過上限就中止，非 2xx 的狀態碼交給呼叫端判斷；錯誤一律是 OutboundError。
 */
export async function outboundRequest(
  req: OutboundRequest,
  resolve: Resolver = systemResolver,
): Promise<OutboundResponse> {
  const url = checkedUrl(req.url, req.isLocal);
  const limit = req.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolvePromise, reject) => {
    let settled = false;
    const finish = (outcome: OutboundResponse | OutboundError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (outcome instanceof OutboundError) {
        call.destroy();
        reject(outcome);
      } else {
        resolvePromise(outcome);
      }
    };
    const call = send(
      url,
      {
        method: req.method,
        headers: { ...req.headers, ...(req.body ? { 'content-length': req.body.byteLength } : {}) },
        agent: false,
        lookup: pinnedLookup(req.isLocal, resolve),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) return finish(new OutboundError('redirect'));
        if (Number(res.headers['content-length']) > limit) {
          return finish(new OutboundError('too_large'));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) finish(new OutboundError('too_large'));
          else chunks.push(chunk);
        });
        res.on('end', () => finish({ status, body: Buffer.concat(chunks) }));
        res.on('error', () => finish(new OutboundError('network')));
      },
    );
    const timer = setTimeout(() => finish(new OutboundError('timeout')), req.timeoutMs);
    call.on('error', (error) =>
      finish(error instanceof OutboundError ? error : new OutboundError('network')),
    );
    call.end(req.body);
  });
}
