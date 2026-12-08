import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getEnv } from '@/server/env';

export const EncryptedValue = z.object({
  v: z.literal(1),
  iv: z.string(),
  tag: z.string(),
  ct: z.string(),
});
export type EncryptedValue = z.infer<typeof EncryptedValue>;

let cachedKey: { secret: string; key: Buffer } | undefined;

// 由 APP_SECRET 以 HKDF-SHA256 衍生 32 bytes 的 AES 金鑰。
function key(): Buffer {
  const secret = getEnv().APP_SECRET;
  if (cachedKey?.secret !== secret) {
    const derived = hkdfSync('sha256', secret, 'mock-mate', 'settings-secret-v1', 32);
    cachedKey = { secret, key: Buffer.from(derived) };
  }
  return cachedKey.key;
}

export function encryptSecret(plain: string): EncryptedValue {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

/** 密文或標籤被改動時會丟出錯誤。 */
export function decryptSecret(value: EncryptedValue): string {
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(value.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(value.ct, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
