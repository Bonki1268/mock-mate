import nodemailer from 'nodemailer';
import { AppError } from '@/server/errors';
import { getSetting } from '@/server/settings/service';

export type MailMessage = { to: string; subject: string; text: string };

type MailConfig = { host: string; port: number; user: string; password: string; from: string };

async function loadConfig(): Promise<MailConfig> {
  const [host, port, user, password, from] = await Promise.all([
    getSetting('smtp_host'),
    getSetting('smtp_port'),
    getSetting('smtp_user'),
    getSetting('smtp_password'),
    getSetting('mail_from'),
  ]);
  return { host, port, user, password, from };
}

const NOT_CONFIGURED = '還沒有設定寄信伺服器。請超級管理員到「系統設定」的「信件」分頁填寫後再試。';

/** 把寄信失敗的原因翻成管理員看得懂的話，最後附上伺服器回報的原文方便轉給校內網管。 */
export function describeMailError(err: unknown): string {
  const e = err as { code?: string; message?: string };
  const detail = e.message ? `（伺服器回報：${e.message}）` : '';
  // nodemailer 常把系統層的原因（ECONNREFUSED 等）放在 message，code 只有 ESOCKET，所以兩者一起看。
  const hint = `${e.code ?? ''} ${e.message ?? ''}`;
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EDNS/.test(hint)) {
    return `連不上寄信伺服器，請檢查主機名稱與連接埠是否正確。${detail}`;
  }
  if (/ETIMEDOUT|ESOCKET|ECONNECTION|ECONNRESET/.test(hint)) {
    return `寄信伺服器沒有回應，請確認主機、連接埠與學校網路是否允許連線。${detail}`;
  }
  if (e.code === 'EAUTH') return `寄信伺服器拒絕了帳號或密碼，請檢查後再試。${detail}`;
  if (e.code === 'EENVELOPE') {
    return `寄件人或收件人的信箱格式不被接受，請檢查後再試。${detail}`;
  }
  return `寄信沒有成功，請檢查寄信設定後再試。${detail}`;
}

/** 依後台目前儲存的設定寄信；失敗時丟出已翻成中文的 AppError。 */
export async function sendMail(msg: MailMessage): Promise<void> {
  const cfg = await loadConfig();
  if (!cfg.host || !cfg.from) throw new AppError('validation_error', NOT_CONFIGURED);
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: cfg.user ? { user: cfg.user, pass: cfg.password } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  try {
    await transport.sendMail({ from: cfg.from, ...msg });
  } catch (err) {
    throw new AppError('conflict', describeMailError(err));
  } finally {
    transport.close();
  }
}
