import type { Page } from '@playwright/test';
import {
  disableAllPositions,
  doubleTap,
  expect,
  seedPosition,
  seedStudent,
  setVoiceRoute,
  signIn,
  skipToSecondsLeft,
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

/** 麥克風晚一點才給，並記下要了幾次、每一支麥克風是否已關掉。 */
async function slowMicrophone(page: Page, delayMs: number) {
  await page.addInitScript((delay) => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const tracks: MediaStreamTrack[] = [];
    const mic = { requests: 0, tracks };
    (window as unknown as { mic: typeof mic }).mic = mic;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      mic.requests += 1;
      // 同時啟動真的麥克風，啟動時間才不會加在 delay 上面。
      const [stream] = await Promise.all([
        real(constraints),
        new Promise((r) => setTimeout(r, delay)),
      ]);
      tracks.push(...stream.getTracks());
      return stream;
    };
  }, delayMs);
  return () =>
    page.evaluate(() => {
      const { mic } = window as unknown as {
        mic: { requests: number; tracks: MediaStreamTrack[] };
      };
      return { requests: mic.requests, states: mic.tracks.map((t) => t.readyState) };
    });
}

test('等待麥克風時連按「語音輸入」只開一個錄音，按停止後麥克風關掉', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  const mic = await slowMicrophone(page, 800);
  await startInterview(page, '連按語音');
  const record = page.getByRole('button', { name: '開始錄音' });
  await doubleTap(page, record, 200);
  await expect(page.getByRole('button', { name: '停止錄音' })).toBeVisible();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: '停止錄音' }).click();
  await expect(page.getByLabel('你的回答')).toHaveValue(SPOKEN);
  expect(await mic()).toEqual({ requests: 1, states: ['ended'] });
});

test('等待麥克風時換題或離開頁面，晚到的麥克風會關掉，不會開始錄音', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  const mic = await slowMicrophone(page, 1500);
  await startInterview(page, '換題語音');
  const record = page.getByRole('button', { name: '開始錄音' });

  // 送出失敗也會取消等待，留在原題後可以再錄
  await page.route(/\/answers$/, (route) => route.abort(), { times: 1 });
  await page.getByLabel('你的回答').fill('先打字');
  await record.click();
  await expect(page.getByRole('button', { name: '正在開啟麥克風…' })).toBeDisabled();
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('還不確定第 1 題有沒有交出')).toBeVisible();
  await expect(record).toBeEnabled();
  await expect.poll(async () => (await mic()).states).toEqual(['ended']);

  await record.click();
  await page.getByRole('button', { name: '下一題' }).click();
  await expect(page.getByText('第 2 題 / 共 2 題')).toBeVisible();
  await expect.poll(async () => (await mic()).states).toEqual(['ended', 'ended']);
  await expect(page.getByRole('button', { name: '停止錄音' })).toHaveCount(0);

  await record.click();
  await page.getByRole('link', { name: '我的紀錄' }).click();
  await expect.poll(async () => (await mic()).states).toEqual(['ended', 'ended', 'ended']);
});

test('拒絕麥克風後可以再按一次，允許後正常錄音', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let asked = 0;
    navigator.mediaDevices.getUserMedia = (constraints) =>
      ++asked === 1
        ? Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
        : real(constraints);
  });
  await startInterview(page, '再試語音');
  const record = page.getByRole('button', { name: '開始錄音' });
  const denied = page.getByText('無法使用麥克風，請改用打字');
  await record.click();
  await expect(denied).toBeVisible();
  await record.click();
  await expect(page.getByRole('button', { name: '停止錄音' })).toBeVisible();
  await expect(denied).toHaveCount(0);
});

test('剩 8 秒時等 5.1 秒才拿到麥克風：說明時間不夠並關掉麥克風，不會開始錄音', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  await page.clock.install();
  // 用瀏覽器的時鐘計時，5.1 秒到了才給麥克風
  const mic = await slowMicrophone(page, 5100);
  await startInterview(page, '時間不夠');
  await page.getByLabel('你的回答').fill('打字的部分');
  await skipToSecondsLeft(page, 8);
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByRole('button', { name: '正在開啟麥克風…' })).toBeVisible();
  await page.clock.runFor(5100);
  await expect(page.getByText('剩下的時間不夠錄音，請改用打字')).toBeVisible();
  expect(await mic()).toEqual({ requests: 1, states: ['ended'] });
  await expect(page.getByRole('button', { name: '停止錄音' })).toHaveCount(0);
  await expect(page.getByLabel('你的回答')).toHaveValue('打字的部分');
});

test('錄音時發現別的分頁改過這一題：錄音停止、麥克風關掉，也不能再錄', async ({ page }) => {
  await setVoiceRoute('whisper-local');
  const mic = await slowMicrophone(page, 0);
  await startInterview(page, '錄音衝突');
  const { origin, pathname } = new URL(page.url());
  const other = await page.request.put(`/api${pathname}/draft`, {
    data: { seq: 1, text: '另一個分頁寫的', base: null },
    headers: { origin },
  });
  expect(await other.json()).toMatchObject({ saved: true });
  await page.getByLabel('你的回答').fill('打字的部分');
  await page.getByRole('button', { name: '開始錄音' }).click();
  await expect(page.getByRole('button', { name: '停止錄音' })).toBeVisible();

  // 等自動暫存發現衝突
  await expect(page.getByText('另一個分頁改過這一題')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeDisabled();
  await expect.poll(mic).toEqual({ requests: 1, states: ['ended'] });
  await page.getByRole('button', { name: '重新載入' }).click();
  await expect(page.getByLabel('你的回答')).toHaveValue('另一個分頁寫的');
  await expect(page.getByLabel('你在這裡寫的內容')).toHaveValue('打字的部分');
  await expect(page.getByRole('button', { name: '開始錄音' })).toBeEnabled();
});
