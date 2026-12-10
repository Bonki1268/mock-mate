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
  'ai_failures',
  'backup_failed',
  'storage_low',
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
  ai_failures: 'AI 連續失敗通知（寄給超級管理員）',
  backup_failed: '備份失敗通知（寄給超級管理員）',
  storage_low: '儲存空間不足通知（寄給超級管理員）',
};

/** 範本裡可用的占位符；{{link}} 在「已經有帳號」信裡是登入頁網址，在「出題失敗通知」裡是後台首頁，在「評分失敗通知」裡是評分失敗的面試清單，在兩種預算通知裡是系統設定的「費用」分頁，在 AI 連續失敗、備份失敗與空間不足通知裡是系統狀態頁。 */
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

const AI_FAILURES_TEMPLATE: MailTemplate = {
  subject: 'AI 服務連續呼叫失敗',
  body: '你好，\n\n系統呼叫 AI 服務已經連續失敗多次，學生可能暫時無法開始面試或看到評分結果。\n\n請到系統狀態頁查看失敗的原因，並檢查 AI 設定與服務商的狀態：\n{{link}}',
};

const BACKUP_FAILED_TEMPLATE: MailTemplate = {
  subject: '資料庫備份失敗',
  body: '你好，\n\n系統的資料庫備份沒有成功（本機或異地備份其中一處失敗）。在修好之前，最近的資料沒有完整的備份。\n\n請到系統狀態頁查看失敗的原因，必要時手動備份一次：\n{{link}}',
};

const STORAGE_LOW_TEMPLATE: MailTemplate = {
  subject: '備份儲存空間快滿了',
  body: '你好，\n\n存放備份檔的磁碟剩餘空間不足（低於 10% 或不到 2 GB）。空間用完後，每日備份會失敗。\n\n請到系統狀態頁查看用量，並清出空間或調降「保留備份份數」：\n{{link}}',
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
  ai_failures: MailTemplate.default(AI_FAILURES_TEMPLATE),
  backup_failed: MailTemplate.default(BACKUP_FAILED_TEMPLATE),
  storage_low: MailTemplate.default(STORAGE_LOW_TEMPLATE),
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
  ai_failures: AI_FAILURES_TEMPLATE,
  backup_failed: BACKUP_FAILED_TEMPLATE,
  storage_low: STORAGE_LOW_TEMPLATE,
};
