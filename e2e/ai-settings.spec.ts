import { ADMIN } from './global-setup';
import { expect, test, signIn } from './helpers';

const PURPOSES = ['question', 'scoring', 'classify', 'preview', 'injection_test'];
const step = { connectionId: 'anthropic', model: 'claude-opus-5-5', timeoutSeconds: 60 };
const config = (model: string) => ({
  connections: [{ id: 'anthropic', label: 'Anthropic', kind: 'anthropic' }],
  routes: Object.fromEntries(PURPOSES.map((p) => [p, { steps: [{ ...step, model }] }])),
  prices: [{ connectionId: 'anthropic', model, inputPerMillion: 4, outputPerMillion: 20 }],
});

test('AI 設定：測試通過才能儲存，改了內容就要重測，金鑰失效時說明原因', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=ai');
  await expect(page.getByRole('heading', { name: 'AI 連線與金鑰' })).toBeVisible();

  const save = page.getByRole('button', { name: '儲存設定' });
  await expect(save).toBeDisabled();

  await page.getByRole('button', { name: '設定', exact: true }).click();
  await page.getByLabel('Anthropic 金鑰').fill('fake-bad-key');
  await expect(page.getByText('先通過測試才能儲存')).toBeVisible();
  await expect(save).toBeDisabled();

  await page.getByRole('button', { name: '測試', exact: true }).click();
  const results = page.getByRole('list', { name: '測試結果' });
  await expect(results.getByText('金鑰無效或已被停用')).toBeVisible();
  await expect(results.getByText('失敗')).toBeVisible();
  await expect(save).toBeDisabled();

  await page.getByLabel('Anthropic 金鑰').fill('e2e-key-1234');
  await page.getByRole('button', { name: '測試', exact: true }).click();
  await expect(results.getByText('通過')).toHaveCount(2);
  await expect(results.getByText('用範例職位產生了 4 題')).toBeVisible();
  await expect(results.getByText('試評分')).toBeVisible();
  await expect(save).toBeEnabled();

  // 測試之後再改設定，憑證就不再適用
  const timeout = page.getByLabel('出題步驟 1 的逾時秒數');
  await timeout.fill('90');
  await expect(save).toBeDisabled();
  await timeout.fill('60');
  await expect(save).toBeEnabled();

  await save.click();
  await expect(page.getByText('已儲存 AI 設定。')).toBeVisible();
  await page.reload();
  await expect(page.getByText('已設定（••••1234）')).toBeVisible();
});

test('AI 設定：沒有測試憑證的儲存請求被後端拒絕', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=ai');
  const status = await page.evaluate(
    async (body) => {
      const res = await fetch('/api/admin/settings/ai', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, message: (await res.json()).error.message as string };
    },
    {
      config: config('claude-haiku-5-5'),
      apiKeys: { anthropic: 'sneaky' },
      bannedCheckWithModel: false,
    },
  );
  expect(status.status).toBe(400);
  expect(status.message).toContain('測試');
  await page.reload();
  await expect(page.getByRole('combobox', { name: '出題步驟 1 的連線' })).toBeVisible();
  await expect(page.getByLabel('出題步驟 1 的模型')).toHaveValue('claude-sonnet-5-5');
});

test('費用分頁：顯示本月用量，月預算可以修改', async ({ page }) => {
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=budget');
  await expect(page.getByRole('progressbar', { name: '本月預算使用比例' })).toBeVisible();
  const budget = page.getByLabel('每月 AI 預算（美元）');
  await budget.fill('75');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
  await page.reload();
  await expect(budget).toHaveValue('75');
  await budget.fill('50');
  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存設定。')).toBeVisible();
});
