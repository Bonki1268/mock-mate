import { z } from 'zod';
import { AiApiKeys, AiConfig, AI_PURPOSES } from '@/shared/schemas/ai';
import { DEFAULT_MAIL_TEMPLATES, MailTemplates } from '@/shared/schemas/mail';

export type SettingTab = 'general' | 'ai' | 'mail' | 'budget' | 'retention';

export type SettingDef<S extends z.ZodType> = {
  schema: S;
  default: z.infer<S>;
  secret: boolean;
  tab: SettingTab;
  label: string; // 後台顯示的名稱（ADM-12）
  help: string; // 一句說明與建議值
};

function def<S extends z.ZodType>(d: SettingDef<S>): SettingDef<S> {
  return d;
}

const nonNegInt = z.number().int().min(0);
const posInt = z.number().int().min(1);

// 出題與試題預覽用 Sonnet（較便宜，題目品質已足夠），其餘用途用 Opus。
const QUESTION_PURPOSES: ReadonlySet<string> = new Set(['question', 'preview']);

// 預設只有一個雲端連線與每個用途一步；本地端伺服器上線後再在後台新增連線與步驟。
const DEFAULT_AI_CONFIG: AiConfig = AiConfig.parse({
  connections: [{ id: 'anthropic', label: 'Anthropic', kind: 'anthropic' }],
  routes: {
    ...Object.fromEntries(
      AI_PURPOSES.filter((p) => p !== 'transcribe').map((p) => [
        p,
        {
          steps: [
            {
              connectionId: 'anthropic',
              model: QUESTION_PURPOSES.has(p) ? 'claude-sonnet-5-5' : 'claude-opus-5-5',
              timeoutSeconds: p === 'scoring' ? 120 : 60,
            },
          ],
        },
      ]),
    ),
    // 語音作答預設關閉；有校內的 Whisper 伺服器或 OpenAI 連線後再加步驟。
    transcribe: { steps: [] },
  },
  // Anthropic 官方價格（2026-11），服務商調價時由 sAdmin 在後台修改。
  prices: [
    {
      connectionId: 'anthropic',
      model: 'claude-opus-5-5',
      inputPerMillion: 4,
      outputPerMillion: 20,
    },
    {
      connectionId: 'anthropic',
      model: 'claude-sonnet-5-5',
      inputPerMillion: 2,
      outputPerMillion: 10,
    },
  ],
});

/** 唯一擁有所有設定鍵的表（docs/05 §6）。 */
export const SETTINGS = {
  // 一般
  allowed_email_domains: def({
    schema: z.array(z.string().min(1)),
    default: [],
    secret: false,
    tab: 'general',
    label: '可註冊的信箱網域',
    help: '只有這些網域的信箱能註冊，例如 school.edu.tw。留空代表暫不開放註冊。建議只填學校發給學生的信箱網域，一行一個。',
  }),
  student_id_pattern: def({
    schema: z.string().refine((v) => {
      try {
        new RegExp(v);
        return true;
      } catch {
        return false;
      }
    }, '格式寫法不正確'),
    default: '',
    secret: false,
    tab: 'general',
    label: '學號格式',
    help: '信箱 @ 前面必須符合的格式，不分大小寫。例如 b\\d{8} 代表 b 開頭加 8 位數字。留空代表不檢查，建議填上學校學號的格式。想讓系統從學號判斷系所與畢業屆別，就用具名群組標出位置：year 是入學年度，dept 是系所，例如 b(?<year>\\d{3})(?<dept>\\d{2})\\d{3}。再到「系所與屆別」頁填各代碼的意思；沒有這兩個群組就不判斷。',
  }),
  token_ttl_minutes: def({
    schema: posInt.max(10080),
    default: 60,
    secret: false,
    tab: 'general',
    label: '驗證信與重設密碼連結的有效時間（分鐘）',
    help: '建議 60 分鐘。',
  }),
  interview_limit_per_student: def({
    schema: nonNegInt,
    default: 5,
    secret: false,
    tab: 'general',
    label: '每位學生的面試次數上限',
    help: '建議 5 次。系統失敗的面試不計次數。',
  }),
  interview_resume_hours: def({
    schema: z.number().int().min(1).max(720),
    default: 24,
    secret: false,
    tab: 'general',
    label: '續答期限（小時）',
    help: '開始面試後超過這段時間還沒完成，就標為中途放棄，仍計入次數、不評分。建議 24 小時。',
  }),
  answer_time_limit_seconds: def({
    schema: z.number().int().min(30).max(3600),
    default: 300,
    secret: false,
    tab: 'general',
    label: '每題回答時間（秒）',
    help: '建議 300 秒。',
  }),
  voice_max_seconds: def({
    schema: z.number().int().min(10).max(600),
    default: 120,
    secret: false,
    tab: 'general',
    label: '單次錄音上限（秒）',
    help: '語音作答時每次錄音的最長秒數，也不會超過該題剩餘的作答時間。建議 120 秒。',
  }),
  answer_max_chars: def({
    schema: z.number().int().min(100).max(20000),
    default: 2000,
    secret: false,
    tab: 'general',
    label: '每題回答字數上限',
    help: '建議 2000 字。',
  }),
  score_anomaly_min_chars: def({
    schema: nonNegInt,
    default: 50,
    secret: false,
    tab: 'general',
    label: '分數異常檢查的最低字數',
    help: '回答字數低於此值卻拿高分，會被標記待檢視。建議 50 字。',
  }),
  score_anomaly_gap: def({
    schema: z.number().min(0).max(100),
    default: 30,
    secret: false,
    tab: 'general',
    label: '分數異常的差距',
    help: '與同職位平均相差超過此分數時標記待檢視。建議 30 分。',
  }),
  score_anomaly_min_samples: def({
    schema: posInt,
    default: 10,
    secret: false,
    tab: 'general',
    label: '分數異常檢查的最少樣本數',
    help: '同職位的面試場數少於此值時不做比較。建議 10 場。',
  }),
  injection_check_with_model: def({
    schema: z.boolean(),
    default: false,
    secret: false,
    tab: 'general',
    label: '用 AI 再檢查注入',
    help: '開啟後，規則沒有命中的回答再交給 AI 判斷有沒有注入企圖，風險 0.7 以上標記待檢視；AI 失敗不影響評分。每場面試約多一筆分類費用，使用「分類檢查」的模型。建議關閉，先靠規則。',
  }),
  // AI 服務
  ai_config: def({
    schema: AiConfig,
    default: DEFAULT_AI_CONFIG,
    secret: false,
    tab: 'ai',
    label: 'AI 連線與用途路由',
    help: '設定要用哪些 AI 服務，以及每個用途依序嘗試哪些模型。建議本地端模型放前面、雲端放後面，本地失敗時自動改用雲端。',
  }),
  ai_api_keys: def({
    schema: AiApiKeys,
    default: {} as AiApiKeys,
    secret: true,
    tab: 'ai',
    label: 'AI 金鑰',
    help: '依連線分別保存，儲存後只顯示末四碼。建議只填雲端連線的金鑰；本地端伺服器通常不需要金鑰。',
  }),
  banned_check_with_model: def({
    schema: z.boolean(),
    default: false,
    secret: false,
    tab: 'ai',
    label: '用 AI 再檢查禁問題目',
    help: '開啟後，出題結果由 AI 判斷是否觸及禁問主題，關鍵字只負責挑出可疑題目；AI 無法判斷時才照關鍵字擋下。量測時擋下 100% 的改寫禁問題、誤擋不到 1%，只用關鍵字是 66% 與 15%。每場約多一筆分類費用，使用「分類檢查」的模型。建議預算允許就開啟。',
  }),
  // 信件
  smtp_host: def({
    schema: z.string(),
    default: '',
    secret: false,
    tab: 'mail',
    label: 'SMTP 主機',
    help: '學校提供的寄信伺服器位址。建議向計算機中心索取，例如 smtp.school.edu.tw。',
  }),
  smtp_port: def({
    schema: z.number().int().min(1).max(65535),
    default: 587,
    secret: false,
    tab: 'mail',
    label: 'SMTP 連接埠',
    help: '建議 587。',
  }),
  smtp_user: def({
    schema: z.string(),
    default: '',
    secret: false,
    tab: 'mail',
    label: 'SMTP 帳號',
    help: '寄信伺服器的登入帳號。建議使用專用的寄信帳號，不要用個人帳號。',
  }),
  smtp_password: def({
    schema: z.string(),
    default: '',
    secret: true,
    tab: 'mail',
    label: 'SMTP 密碼',
    help: '寄信伺服器的登入密碼，儲存後只顯示末四碼。建議定期更換，更換後按「寄送測試信」確認。',
  }),
  mail_from: def({
    schema: z.string(),
    default: '',
    secret: false,
    tab: 'mail',
    label: '寄件人',
    help: '信件顯示的寄件人，例如 模擬面試 <mock@school.edu.tw>。建議用學校網域的信箱，比較不會被當成垃圾信。',
  }),
  mail_templates: def({
    schema: MailTemplates,
    default: DEFAULT_MAIL_TEMPLATES,
    secret: false,
    tab: 'mail',
    label: '信件範本',
    help: '{{link}} 會換成實際連結，{{email}} 換成收件人的信箱，{{minutes}} 換成連結的有效分鐘數。建議先用預設範本，只改學校名稱與語氣。',
  }),
  // 費用
  monthly_budget: def({
    schema: z.number().min(0),
    default: 50,
    secret: false,
    tab: 'budget',
    label: '每月 AI 預算（美元）',
    help: '超過後暫停新的面試。建議略低於 AI 服務商帳戶的硬上限。',
  }),
  interview_estimated_cost: def({
    schema: z.number().min(0),
    default: 0.08,
    secret: false,
    tab: 'budget',
    label: '每場面試的預估費用（美元）',
    help: '開始面試時先預留這筆費用，避免多人同時開始而超過預算。建議 0.08 美元（2026-12 實測出題 Sonnet、評分 Opus 每場約 0.077 美元），可參考實際的單場費用調整。',
  }),
  budget_alert_ratio: def({
    schema: z.number().min(0).max(1),
    default: 0.8,
    secret: false,
    tab: 'budget',
    label: '預算警示比例',
    help: '用量達到預算的這個比例時通知超級管理員。建議 0.8；填 0 代表不寄這封警示（用完預算時仍會通知）。',
  }),
  // 資料保存
  retention_days: def({
    schema: posInt,
    default: 365,
    secret: false,
    tab: 'retention',
    label: '資料保存天數',
    help: '超過天數的面試會匿名化，只留分數與系所供統計。建議 365 天（一個學年）。',
  }),
  backup_keep_count: def({
    schema: posInt,
    default: 14,
    secret: false,
    tab: 'retention',
    label: '保留備份份數',
    help: '每天備份一份，本機與異地都只保留最近這幾份，也是刪除後資料最長還會留在備份的天數。建議 14 份。',
  }),
  backup_offsite_endpoint: def({
    schema: z.string(),
    default: '',
    secret: false,
    tab: 'retention',
    label: '異地備份網址',
    help: 'S3 相容物件儲存的網址，例如 https://s3.example.edu.tw。留空代表不做異地備份；建議一定要設定，備份才不會跟系統放在同一台機器。',
  }),
  backup_offsite_bucket: def({
    schema: z.string(),
    default: '',
    secret: false,
    tab: 'retention',
    label: '異地備份儲存桶',
    help: '存放備份檔的 bucket 名稱。建議專用一個 bucket，不要和其他資料混用。',
  }),
  backup_offsite_access_key: def({
    schema: z.string(),
    default: '',
    secret: false,
    tab: 'retention',
    label: '異地備份存取代號',
    help: 'Access key。建議使用只能讀寫這個 bucket 的專用金鑰。',
  }),
  backup_offsite_secret_key: def({
    schema: z.string(),
    default: '',
    secret: true,
    tab: 'retention',
    label: '異地備份密鑰',
    help: 'Secret key，儲存後只顯示末四碼。建議定期更換。',
  }),
} satisfies Record<string, SettingDef<z.ZodType>>;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]['schema']>;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
