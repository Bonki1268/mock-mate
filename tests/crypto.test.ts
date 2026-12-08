import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '@/server/security/crypto';

describe('crypto', () => {
  it('加密後能還原，且密文不含明文', () => {
    const enc = encryptSecret('sk-secret-1234');
    expect(JSON.stringify(enc)).not.toContain('sk-secret-1234');
    expect(decryptSecret(enc)).toBe('sk-secret-1234');
  });

  it('同一段明文每次加密的結果不同', () => {
    expect(encryptSecret('a').ct).not.toBe(encryptSecret('a').ct);
  });

  it('密文被改動時解密失敗', () => {
    const enc = encryptSecret('sk-secret-1234');
    const ct = Buffer.from(enc.ct, 'base64');
    ct[0] ^= 0xff;
    expect(() => decryptSecret({ ...enc, ct: ct.toString('base64') })).toThrow();
  });

  it('驗證標籤被改動時解密失敗', () => {
    const enc = encryptSecret('sk-secret-1234');
    const tag = Buffer.from(enc.tag, 'base64');
    tag[0] ^= 0xff;
    expect(() => decryptSecret({ ...enc, tag: tag.toString('base64') })).toThrow();
  });
});
