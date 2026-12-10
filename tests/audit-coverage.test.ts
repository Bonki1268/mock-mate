import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = 'app/api/admin';
// 只呼叫模型或規則來預覽結果、不改任何資料的 POST。
const READ_ONLY = new Set([
  'positions/preview/route.ts',
  'pii-rules/test/route.ts',
  'injection-rules/test/route.ts',
]);

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routes(path) : name === 'route.ts' ? [path] : [];
  });
}

describe('操作日誌的涵蓋範圍（OPS-02）', () => {
  it('每個會改資料的後台 API，呼叫的服務都會寫操作日誌', () => {
    const missing: string[] = [];
    for (const file of routes(ROOT)) {
      const rel = file.slice(ROOT.length + 1);
      const source = readFileSync(file, 'utf8');
      if (!/export const (POST|PATCH|PUT|DELETE)\b/.test(source) || READ_ONLY.has(rel)) continue;
      const services = [...source.matchAll(/from '@\/server\/services\/([\w-]+)'/g)].map(
        (m) => `server/services/${m[1]}.ts`,
      );
      const audited = services.some((s) =>
        /writeAudit|updateSettings|runBackup|requestManualBackup/.test(readFileSync(s, 'utf8')),
      );
      if (!audited) missing.push(rel);
    }
    expect(missing).toEqual([]);
  });
});
