import { describe, expect, it } from 'vitest';
import { consentPoints } from '@/shared/consent';

describe('個資同意說明', () => {
  it('寫出面試紀錄的保存天數，以及備份最長還會留的天數', () => {
    const text = consentPoints(365, 14).join('\n');
    expect(text).toContain('保存 365 天');
    expect(text).toContain('最長再保留 14 天');
  });

  it('天數跟著設定變，沒有寫死的數字', () => {
    const text = consentPoints(90, 30).join('\n');
    expect(text).toContain('保存 90 天');
    expect(text).toContain('最長再保留 30 天');
    expect(text).not.toContain('365');
    expect(text).not.toContain('14 天');
  });

  it('仍說明回答會遮蔽個資後送到校外的 AI 服務', () => {
    expect(consentPoints(365, 14).join('\n')).toContain('遮蔽');
  });
});
