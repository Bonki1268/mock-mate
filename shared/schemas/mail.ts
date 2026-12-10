import { z } from 'zod';

export const MAIL_KINDS = [
  'verify',
  'reset',
  'set_password',
  'already_registered',
  'generation_failed',
  'scoring_failed',
  'budget_alert',
  'budget_exceeded',
] as const;
export type MailKind = (typeof MAIL_KINDS)[number];

export const MAIL_KIND_LABELS: Record<MailKind, string> = {
  verify: '驗證信箱',
  reset: '重設密碼',
  set_password: '設定密碼（新管理員）',
  already_registered: '已經有帳號',
  generation_failed: '出題失敗通知（寄給超級管理員）',
  scoring_failed: '評分失敗通知（寄給超級管理員）',
  budget_alert: '預算警示通知（寄給超級管理員）',
  budget_exceeded: '預算用完通知（寄給超級管理員）',
};

/** 範本裡可用的占位符；{{link}} 在「已經有帳號」信裡是登入頁網址，在「出題失敗通知」裡是後台首頁，在「評分失敗通知」裡是評分失敗的面試清單，在兩種預算通知裡是系統設定的「費用」分頁。 */
export const MAIL_PLACEHOLDERS = ['{{link}}', '{{email}}', '{{minutes}}'] as const;

export const MailTemplate = z.object({
  subject: z.string().trim().min(1, '請填寫信件標題。'),
  body: z.string().trim().min(1, '請填寫信件內容。'),
});
export type MailTemplate = z.infer<typeof MailTemplate>;

const GENERATION_FAILED_TEMPLATE: MailTemplate = {
  subject: '有一場面試無法出題',
  body: '你好，\n\n有一位學生開始面試時，AI 與備用題庫都沒能產生題目，這一場已標為系統故障，不會扣學生的次數。\n\n請檢查 AI 設定與備用題庫是否足夠：\n{{link}}',
};

const SCORING_FAILED_TEMPLATE: MailTemplate = {
  subject: '有一場面試評分失敗',
  body: '你好，\n\n有一位學生完成面試後，系統自動重試了 3 次仍然無法評分，這一場已標為評分失敗，學生暫時看不到報告。\n\n請檢查 AI 設定後，在面試詳情頁按「重新評分」：\n{{link}}',
};

const BUDGET_ALERT_TEMPLATE: MailTemplate = {
  subject: '本月 AI 費用已接近預算',
  body: '你好，\n\n本月的 AI 費用已經達到預算的警示比例。預算用完後，出題、評分與語音轉寫的雲端 AI 會暫停，學生不能開始新的面試。\n\n請到「系統設定」的「費用」分頁查看用量，必要時調整預算：\n{{link}}',
};

const BUDGET_EXCEEDED_TEMPLATE: MailTemplate = {
  subject: '本月 AI 預算已用完',
  body: '你好，\n\n本月的 AI 費用已經達到預算，雲端 AI 已暫停，學生暫時不能開始新的面試，進行中的面試可以照常完成。下個月會自動恢復。\n\n如果需要現在恢復，請到「系統設定」的「費用」分頁調整預算：\n{{link}}',
};

// 之後新增的信件種類在舊的設定裡沒有值，補上預設範本，已儲存的設定才讀得出來。
export const MailTemplates = z.object({
  verify: MailTemplate,
  reset: MailTemplate,
  set_password: MailTemplate,
  already_registered: MailTemplate,
  generation_failed: MailTemplate.default(GENERATION_FAILED_TEMPLATE),
  scoring_failed: MailTemplate.default(SCORING_FAILED_TEMPLATE),
  budget_alert: MailTemplate.default(BUDGET_ALERT_TEMPLATE),
  budget_exceeded: MailTemplate.default(BUDGET_EXCEEDED_TEMPLATE),
});
export type MailTemplates = z.infer<typeof MailTemplates>;

export const DEFAULT_MAIL_TEMPLATES: MailTemplates = {
  verify: {
    subject: '請驗證你的信箱',
    body: '你好，\n\n請在 {{minutes}} 分鐘內點選下方連結，完成信箱驗證：\n{{link}}\n\n如果你沒有註冊，請忽略這封信。',
  },
  reset: {
    subject: '重設你的密碼',
    body: '你好，\n\n請在 {{minutes}} 分鐘內點選下方連結，設定新的密碼：\n{{link}}\n\n如果不是你要求的，請忽略這封信，原本的密碼不會改變。',
  },
  set_password: {
    subject: '你的管理員帳號已建立，請設定密碼',
    body: '你好，\n\n系統已為 {{email}} 建立管理員帳號。請在 {{minutes}} 分鐘內點選下方連結設定密碼：\n{{link}}\n\n連結逾時的話，請請超級管理員重新寄送。',
  },
  already_registered: {
    subject: '你已經有帳號了',
    body: '你好，\n\n{{email}} 已經註冊過了，不需要再註冊一次。請直接登入：\n{{link}}\n\n忘記密碼的話，可以在登入頁選擇「忘記密碼」。如果不是你操作的，請忽略這封信。',
  },
  generation_failed: GENERATION_FAILED_TEMPLATE,
  scoring_failed: SCORING_FAILED_TEMPLATE,
  budget_alert: BUDGET_ALERT_TEMPLATE,
  budget_exceeded: BUDGET_EXCEEDED_TEMPLATE,
};
