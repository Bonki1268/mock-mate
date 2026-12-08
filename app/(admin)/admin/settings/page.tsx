import type { Metadata } from 'next';
import Link from 'next/link';
import { SettingsSection, type FieldMeta } from '@/components/admin/settings/settings-section';
import { TemplatesSection } from '@/components/admin/settings/templates-section';
import { cn } from '@/lib/cn';
import { requirePage } from '@/server/auth/page';
import { getDb } from '@/server/db';
import { SETTINGS, type SettingKey } from '@/server/settings/registry';
import { readEditableSettings } from '@/server/services/settings-admin';
import { MailTemplates } from '@/shared/schemas/mail';

export const metadata: Metadata = { title: '系統設定' };
export const dynamic = 'force-dynamic';

const TABS = [
  { id: 'general', label: '一般' },
  { id: 'mail', label: '信件' },
] as const;

function meta(key: SettingKey): FieldMeta {
  const def = SETTINGS[key];
  const value = def.default;
  const kind = def.secret
    ? 'secret'
    : Array.isArray(value)
      ? 'list'
      : typeof value === 'number'
        ? 'number'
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

const keysOf = (tab: string) =>
  (Object.keys(SETTINGS) as SettingKey[]).filter((k) => SETTINGS[k].tab === tab);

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
  const tab = (await searchParams).tab === 'mail' ? 'mail' : 'general';
  const [values, me] = await Promise.all([
    readEditableSettings(),
    getDb().user.findUniqueOrThrow({ where: { id: actor.userId } }),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-title font-semibold">系統設定</h1>
      <nav aria-label="設定分頁" className="flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/admin/settings?tab=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cn(
              '-mb-px flex min-h-11 items-center border-b-2 border-transparent px-4 text-ink-soft hover:text-ink',
              tab === t.id && 'border-primary font-medium text-primary',
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === 'general' ? (
        <SettingsSection
          key={JSON.stringify(values)}
          title="一般設定"
          description="註冊的信箱網域、連結有效時間與面試的基本限制。每個欄位下方都有說明與建議值。"
          fields={keysOf('general').map(meta)}
          values={values}
        />
      ) : (
        <>
          <SettingsSection
            key={JSON.stringify(values)}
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
