import { getSetting } from '@/server/settings/service';
import type { MailKind } from '@/shared/schemas/mail';

export type TemplateVars = { link: string; email: string; minutes: number };

export function fillTemplate(text: string, vars: TemplateVars): string {
  return text
    .replaceAll('{{link}}', vars.link)
    .replaceAll('{{email}}', vars.email)
    .replaceAll('{{minutes}}', String(vars.minutes));
}

/** 取出後台設定的範本並套入變數。 */
export async function renderTemplate(
  kind: MailKind,
  vars: TemplateVars,
): Promise<{ subject: string; text: string }> {
  const t = (await getSetting('mail_templates'))[kind];
  return { subject: fillTemplate(t.subject, vars), text: fillTemplate(t.body, vars) };
}
