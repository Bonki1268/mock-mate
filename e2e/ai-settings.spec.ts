import { ADMIN } from './global-setup';
import { expect, resetSetting, test, signIn } from './helpers';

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
  await expect(results.getByText('通過')).toHaveCount(4);
  await expect(results.getByText('用範例職位產生了 4 題')).toBeVisible();
  await expect(results.getByText('試評分', { exact: true })).toBeVisible();
  await expect(results.getByText('用範例面試評了 4 個維度')).toBeVisible();
  await expect(results.getByText('注入測試', { exact: true })).toBeVisible();
  await expect(results.getByText(/則注入測試回答的分數都沒有被拉高/)).toBeVisible();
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

test.afterAll(() => resetSetting('ai_config'));

test('AI 設定：新增 openai_compatible 連線、設定語音轉寫與每分鐘單價，試轉寫通過後儲存；改網址後不沿用原金鑰', async ({
  page,
}) => {
  await resetSetting('ai_config');
  await signIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/admin/settings?tab=ai');

  const claudeKey = page.getByLabel('Anthropic 金鑰');
  await page
    .getByRole('button', { name: /^(設定|更換)$/ })
    .first()
    .click();
  await claudeKey.fill('e2e-key-1234');

  const results = page.getByRole('list', { name: '測試結果' });
  await expect(page.getByText('目前沒有步驟，語音作答是關閉的。')).toBeVisible();
  await expect(page.getByRole('button', { name: '新增步驟' })).toBeDisabled();
  await expect(results.getByText('試轉寫')).toHaveCount(0);

  await page.getByRole('button', { name: '新增連線' }).click();
  await page.getByLabel('伺服器網址').fill('http://whisper.school.test:8000/v1');
  await page.getByLabel('需要金鑰').check();
  await page.getByRole('button', { name: '設定', exact: true }).first().click();
  await page.getByLabel('校內伺服器 金鑰').fill('whisper-key-9999');

  await page.getByRole('button', { name: '新增步驟' }).click();
  await page.getByLabel('語音轉寫步驟 1 的模型').fill('whisper-large');
  await expect(page.getByLabel('出題步驟 1 的連線')).not.toContainText('校內伺服器');
  await expect(page.getByLabel('whisper-large 的每分鐘單價')).toBeVisible();
  await expect(page.getByLabel('whisper-large 的輸入單價')).toHaveCount(0);

  await page.getByRole('button', { name: '測試', exact: true }).click();
  await expect(results.getByText('通過')).toHaveCount(6);
  await expect(results.getByText('試轉寫')).toBeVisible();
  await expect(results.getByText(/範例音檔轉出了 \d+ 個字/)).toBeVisible();

  await page.getByRole('button', { name: '儲存設定' }).click();
  await expect(page.getByText('已儲存 AI 設定。')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('語音轉寫步驟 1 的模型')).toHaveValue('whisper-large');
  await expect(page.getByText('已設定（••••9999）')).toBeVisible();

  // 連線改指到另一個網址：原金鑰不會沿用，畫面當作尚未設定。
  await page.getByLabel('伺服器網址').fill('http://other.school.test:8000/v1');
  await expect(page.getByText(/尚未設定（連線的網址或種類改了/)).toBeVisible();
  await page.getByRole('button', { name: '測試', exact: true }).click();
  await expect(results.getByText('還沒有設定這個連線的金鑰。')).toBeVisible();
  await expect(page.getByRole('button', { name: '儲存設定' })).toBeDisabled();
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
