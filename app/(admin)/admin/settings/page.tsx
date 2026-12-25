import type { Metadata } from 'next';
import { TabLinks } from '@/components/admin/tab-links';
import { AiSettingsForm } from '@/components/admin/settings/ai-settings-form';
import { BudgetUsage } from '@/components/admin/settings/budget-usage';
import {
  SettingsSection,
  type FieldGroup,
  type FieldMeta,
} from '@/components/admin/settings/settings-section';
import { TemplatesSection } from '@/components/admin/settings/templates-section';
import Link from 'next/link';
import { requirePage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { SETTINGS, type SettingKey } from '@/server/settings/registry';
import { getCostOverview } from '@/server/services/cost-overview';
import {
  listSettingVersions,
  readAiSettings,
  readEditableSettings,
} from '@/server/services/settings-admin';
import { VersionHistory } from '@/components/admin/version-history';
import { MailTemplates } from '@/shared/schemas/mail';

export const metadata: Metadata = { title: '系統設定' };
export const dynamic = 'force-dynamic';

const TABS = [
  { id: 'general', label: '一般' },
  { id: 'ai', label: 'AI 服務' },
  { id: 'mail', label: '信件' },
  { id: 'budget', label: '費用' },
  { id: 'retention', label: '資料保存與備份' },
  { id: 'versions', label: '版本紀錄' },
] as const;
type Tab = (typeof TABS)[number]['id'];

function meta(key: SettingKey): FieldMeta {
  const def = SETTINGS[key];
  const value = def.default;
  const kind = def.secret
    ? 'secret'
    : Array.isArray(value)
      ? 'list'
      : typeof value === 'number'
        ? 'number'
        : typeof value === 'boolean'
          ? 'boolean'
          : 'text';
  return {
    key,
    kind,
    label: def.label,
    help: def.help,
    // 只有數字有可以「恢復」的建議值；空字串與空清單不是建議值。
    suggested: kind === 'number' ? (value as number) : undefined,
  };
}

// 數字欄的單位放在欄位右側：標籤結尾的（單位）拆出來，沒有的在這裡補。
const UNIT_WITHOUT_LABEL: Partial<Record<SettingKey, string>> = {
  interview_limit_per_student: '場',
  answer_max_chars: '字',
  score_anomaly_min_chars: '字',
  score_anomaly_gap: '分',
  score_anomaly_min_samples: '筆',
};

function generalMeta(key: SettingKey): FieldMeta {
  const base = meta(key);
  if (base.kind !== 'number') return base;
  const m = /^(.+)（([^）]+)）$/.exec(base.label);
  return m ? { ...base, label: m[1]!, unit: m[2] } : { ...base, unit: UNIT_WITHOUT_LABEL[key] };
}

const GENERAL_GROUPS: { title: string; keys: SettingKey[] }[] = [
  {
    title: '註冊',
    keys: ['allowed_email_domains', 'student_id_pattern', 'token_ttl_minutes'],
  },
  {
    title: '面試限制',
    keys: [
      'interview_limit_per_student',
      'interview_resume_hours',
      'answer_time_limit_seconds',
      'voice_max_seconds',
      'answer_max_chars',
    ],
  },
  {
    title: '異常偵測',
    keys: [
      'score_anomaly_min_chars',
      'score_anomaly_gap',
      'score_anomaly_min_samples',
      'injection_check_with_model',
    ],
  },
];

const keysOf = (tab: string) =>
  (Object.keys(SETTINGS) as SettingKey[]).filter((k) => SETTINGS[k].tab === tab);

const BUDGET_KEYS: SettingKey[] = [
  'monthly_budget',
  'interview_estimated_cost',
  'budget_alert_ratio',
];

const KEEP_KEYS: SettingKey[] = ['retention_days', 'backup_keep_count'];

const OFFSITE_KEYS: SettingKey[] = [
  'backup_offsite_endpoint',
  'backup_offsite_bucket',
  'backup_offsite_access_key',
  'backup_offsite_secret_key',
];

const MAIL_SERVER_KEYS: SettingKey[] = [
  'smtp_host',
  'smtp_port',
  'smtp_user',
  'smtp_password',
  'mail_from',
];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const actor = await requirePage(['super_admin']);
  const requested = (await searchParams).tab;
  const tab: Tab = TABS.find((t) => t.id === requested)?.id ?? 'general';
  const [values, me, ai, overview, versions] = await Promise.all([
    readEditableSettings(),
    getDb().user.findUniqueOrThrow({ where: { id: actor.userId } }),
    tab === 'ai' ? readAiSettings() : null,
    tab === 'budget' ? getCostOverview() : null,
    tab === 'versions' ? listSettingVersions() : null,
  ]);

  // 每一區只用自己的欄位當 key：存一區時只有那一區換成新的值，其他區還沒存的內容不會被清掉。
  const sectionKey = (keys: SettingKey[]) => JSON.stringify(keys.map((k) => [k, values[k]]));

  const grouped = new Set(GENERAL_GROUPS.flatMap((g) => g.keys));
  const ungrouped = keysOf('general').filter((k) => !grouped.has(k));
  // 之後新增的一般設定若忘了歸組，也不會從畫面上消失。
  const generalGroups: FieldGroup[] = [
    ...GENERAL_GROUPS,
    ...(ungrouped.length > 0 ? [{ title: '其他', keys: ungrouped }] : []),
  ].map((g) => ({ title: g.title, fields: g.keys.map(generalMeta) }));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">系統設定</h1>
      <TabLinks
        label="設定分頁"
        active={tab}
        tabs={TABS.map((t) => ({ id: t.id, label: t.label, href: `/admin/settings?tab=${t.id}` }))}
      />

      {tab === 'ai' && ai ? (
        <AiSettingsForm key={JSON.stringify(ai)} {...ai} />
      ) : tab === 'budget' && overview ? (
        <>
          <BudgetUsage overview={overview} />
          <SettingsSection
            key={sectionKey(BUDGET_KEYS)}
            title="預算設定"
            description="每月 AI 費用的上限與警示。超過預算後，雲端 AI 會暫停，學生不能開始新的面試。"
            fields={BUDGET_KEYS.map(meta)}
            values={values}
          />
        </>
      ) : tab === 'retention' ? (
        <>
          <SettingsSection
            key={sectionKey(KEEP_KEYS)}
            title="資料保存期限與備份份數"
            description="面試紀錄超過保存天數就匿名化，只留下分數統計。每天自動備份一次，本機與異地各只留最新幾份。這兩個數字也會寫在學生註冊時看到的個資說明裡。"
            fields={KEEP_KEYS.map(meta)}
            values={values}
          />
          <SettingsSection
            key={sectionKey(OFFSITE_KEYS)}
            title="異地備份"
            description="每份備份除了存在這台伺服器，也上傳到另一處的 S3 相容物件儲存。網址留空就不做異地備份，系統狀態頁會顯示成警告。填了網址就要把儲存桶、存取代號與密鑰都填好，否則備份會失敗並通知你。"
            fields={OFFSITE_KEYS.map(meta)}
            values={values}
          />
        </>
      ) : tab === 'versions' && versions ? (
        <div className="flex flex-col gap-4">
          <p className="text-ink-soft">
            每次儲存設定都會留下一個版本，可以比對差異，或一鍵還原成舊版。密碼與金鑰不會留在版本裡，所以不會被還原，AI
            連線設定也不會（請在「AI 服務」分頁修改）。全域規則與評分維度各有自己的版本紀錄：
            <Link href="/admin/rules" className="mx-1 text-primary underline">
              全域規則
            </Link>
            、
            <Link href="/admin/scoring" className="mx-1 text-primary underline">
              評分設定
            </Link>
            。
          </p>
          <VersionHistory
            versions={versions.map((v) => ({ ...v, createdAt: v.createdAt.toISOString() }))}
            restorePath="/api/admin/settings/restore"
            restoreBody={{}}
            consequence="目前的設定會換成這個版本的內容，並存成新的版本，之後仍可以再還原。密碼、金鑰與 AI 連線設定維持現在的值。"
            emptyMessage="還沒有儲存過設定，所以沒有版本紀錄。"
          />
        </div>
      ) : tab === 'general' ? (
        <SettingsSection
          key={sectionKey(keysOf('general'))}
          title="一般設定"
          description="註冊的信箱網域、連結有效時間與面試的基本限制。每個欄位下方都有說明與建議值。"
          fields={generalGroups.flatMap((g) => g.fields)}
          groups={generalGroups}
          values={values}
        />
      ) : (
        <>
          <SettingsSection
            key={sectionKey(MAIL_SERVER_KEYS)}
            title="寄信伺服器"
            description="學生的驗證信與重設密碼信都從這裡設定的伺服器寄出。學校的 SMTP 資訊請向計算機中心索取。"
            fields={MAIL_SERVER_KEYS.map(meta)}
            values={values}
            testEmailTo={me.email}
          />
          <TemplatesSection
            key={JSON.stringify(values.mail_templates)}
            values={MailTemplates.parse(values.mail_templates)}
          />
        </>
      )}
    </div>
  );
}
