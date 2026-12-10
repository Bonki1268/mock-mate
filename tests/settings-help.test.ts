import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTINGS } from '@/server/settings/registry';

describe('ADM-12：每個設定欄位附說明與建議值', () => {
  it.each(Object.entries(SETTINGS))('%s 有名稱、說明與建議值', (_key, def) => {
    expect(def.label.trim()).not.toBe('');
    expect(def.help).toMatch(/建議/);
  });
});

describe('管理員手冊涵蓋每個設定欄位', () => {
  const manual = readFileSync(join(process.cwd(), 'docs/admin-manual.md'), 'utf8');
  it.each(Object.entries(SETTINGS))('%s 在手冊的欄位一覽裡', (_key, def) => {
    expect(manual).toContain(`| ${def.label} |`);
  });
});
