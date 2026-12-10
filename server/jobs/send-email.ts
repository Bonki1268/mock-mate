import { getDb } from '@/server/db';
import { getEnv } from '@/server/env';
import { issueEmailToken } from '@/server/auth/tokens';
import { sendMail } from '@/server/mail/send';
import { renderTemplate } from '@/server/mail/templates';
import { getSetting } from '@/server/settings/service';
import type { MailKind } from '@/shared/schemas/mail';
import type { UserId } from '@/shared/ids';

export const SEND_EMAIL_QUEUE = 'send-email';

/** 佇列裡只放「寄哪一種信給誰」，連結與 token 在寄出的當下才產生，不會留在佇列資料表。 */
export type SendEmailJob = { kind: MailKind; userId: string };

function appLink(path: string, params: Record<string, string> = {}): string {
  const url = new URL(path, getEnv().APP_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

export async function handleSendEmail({ kind, userId }: SendEmailJob): Promise<void> {
  const user = await getDb().user.findUnique({ where: { id: userId } });
  if (!user) return;
  const minutes = await getSetting('token_ttl_minutes');

  let link: string;
  if (kind === 'already_registered') {
    link = appLink('/login');
  } else if (kind === 'generation_failed') {
    link = appLink('/admin');
  } else if (kind === 'scoring_failed') {
    link = appLink('/admin/interviews', { status: 'score_failed' });
  } else if (kind === 'ai_failures' || kind === 'backup_failed' || kind === 'storage_low') {
    link = appLink('/admin/status');
  } else if (kind === 'budget_alert' || kind === 'budget_exceeded') {
    link = appLink('/admin/settings', { tab: 'budget' });
  } else {
    if (kind === 'verify' && user.emailVerifiedAt) return;
    const type = kind === 'verify' ? 'verify' : 'reset';
    const token = await getDb().$transaction((tx) =>
      issueEmailToken(tx, user.id as UserId, type, minutes),
    );
    link =
      kind === 'verify'
        ? appLink('/verify-email', { token })
        : appLink('/reset-password', kind === 'set_password' ? { token, welcome: '1' } : { token });
  }
  const { subject, text } = await renderTemplate(kind, { link, email: user.email, minutes });
  await sendMail({ to: user.email, subject, text });
}
