import type { Page } from '@playwright/test';
import {
  disableAllPositions,
  expect,
  seedPosition,
  seedStudent,
  setVoiceRoute,
  signIn,
  test,
} from './helpers';

const PASSWORD = 'student password 9';
const SPOKEN = '這是語音轉出來的測試句子。';

// 讓 Chromium 自動允許麥克風，並用內建的假麥克風送出測試音。
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
});
test.afterAll(async () => {
  await setVoiceRoute(null);
  await disableAllPositions();
});

async function startInterview(page: Page, label: string) {
  const position = `${label}-${Date.now()}`;
  await seedPosition(position, 2);
  await signIn(page, await seedStudent(PASSWORD), PASSWORD);
  await page.getByLabel('搜尋職位').fill(position);
  await page.getByRole('link', { name: new RegExp(position) }).click();
  await page.getByRole('button', { name: '開始面試' }).click();
  await expect(page.getByText('第 1 題 / 共 2 題')).toBeVisible();
}

test('錄音、停止、轉成文字放進回答框，學生可以修改後送出', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  await startInterview(page, '語音職位');

  const answer = page.getByLabel('你的回答');
  await answer.fill('我先說明背景。');
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByRole('timer', { name: '已錄音時間' })).toContainText(/錄音中 00:0\d/);
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: '停止錄音' }).click();

  await expect(answer).toHaveValue(`我先說明背景。${SPOKEN}`);
  await expect(page.getByText('已自動暫存')).toBeVisible();
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeEnabled();

  await answer.fill(`${SPOKEN}補充一句。`);
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('第 2 題 / 共 2 題')).toBeVisible();
  await expect(answer).toHaveValue('');
});

test('沒有設定轉寫步驟時不顯示錄音按鈕', async ({ page }) => {
  await setVoiceRoute(null);
  await startInterview(page, '無語音職位');
  await expect(page.getByLabel('你的回答')).toBeVisible();
  await expect(page.getByRole('button', { name: '開始錄音' })).toHaveCount(0);
});

test('轉寫失敗時說明原因，回答框的內容不變', async ({ page }) => {
  await setVoiceRoute('whisper-FAKE_FAIL');
  await startInterview(page, '失敗職位');

  const answer = page.getByLabel('你的回答');
  await answer.fill('原本寫的內容');
  await page.getByRole('button', { name: '開始錄音' }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: '停止錄音' }).click();

  await expect(
    page.getByRole('alert').filter({ hasText: '語音轉文字失敗，請改用打字' }),
  ).toBeVisible();
  await expect(answer).toHaveValue('原本寫的內容');
  await expect(page.getByRole('button', { name: '下一題' })).toBeEnabled();
});

test('不允許使用麥克風時，說明可以改用打字', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await startInterview(page, '拒絕職位');

  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: '無法使用麥克風，請改用打字' }),
  ).toBeVisible();
  await expect(page.getByLabel('你的回答')).toBeEditable();
});
