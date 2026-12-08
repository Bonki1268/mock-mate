import { randomBytes } from 'node:crypto';
import type { Prisma } from '@/server/generated/prisma/client';
import { AppError } from '@/server/errors';
import { hashToken } from '@/server/auth/actor';
import type { UserId } from '@/shared/ids';

type EmailTokenType = 'verify' | 'reset';

/** 產生一次性連結的 token；資料庫只存雜湊，同類型尚未使用的舊 token 一併作廢。 */
export async function issueEmailToken(
  tx: Prisma.TransactionClient,
  userId: UserId,
  type: EmailTokenType,
  ttlMinutes: number,
): Promise<string> {
  const now = new Date();
  await tx.emailToken.updateMany({
    where: { userId, type, usedAt: null },
    data: { usedAt: now },
  });
  const raw = randomBytes(32).toString('base64url');
  await tx.emailToken.create({
    data: {
      userId,
      type,
      tokenHash: hashToken(raw),
      expiresAt: new Date(now.getTime() + ttlMinutes * 60_000),
    },
  });
  return raw;
}

/** 一次性使用：過期、用過、類型不符或不存在都回同一種錯誤。 */
export async function consumeEmailToken(
  tx: Prisma.TransactionClient,
  raw: string,
  type: EmailTokenType,
): Promise<UserId> {
  const now = new Date();
  const row = await tx.emailToken.findUnique({ where: { tokenHash: hashToken(raw) } });
  if (!row || row.type !== type || row.usedAt || row.expiresAt <= now) throw invalidToken();
  // 同時有兩個請求用同一個連結時，只有一個能把 used_at 從空值改成有值。
  const claimed = await tx.emailToken.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) throw invalidToken();
  return row.userId as UserId;
}

function invalidToken(): AppError {
  return new AppError('invalid_token', '這個連結已經失效或用過了。請重新取得新的連結。');
}
