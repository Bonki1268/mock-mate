import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, navForRole } from '@/components/admin/nav';

const labels = (role: 'dept_admin' | 'super_admin', libraryAccess?: boolean) =>
  navForRole(role, { libraryAccess }).flatMap((g) => g.items.map((i) => i.label));

describe('後台選單', () => {
  it('系所管理員看不到只屬於超級管理員的項目', () => {
    const items = labels('dept_admin', true);
    for (const hidden of [
      '系統設定',
      '系統狀態',
      '管理員',
      '職位類別',
      '題型清單',
      '全域規則',
      '評分設定',
      '個資遮蔽',
      '注入規則',
    ]) {
      expect(items).not.toContain(hidden);
    }
    expect(items).toEqual(
      expect.arrayContaining(['儀表板', '學生', '面試紀錄', '待檢視', '資料匯出', '操作日誌']),
    );
  });

  it('超級管理員看得到全部項目，依群組排列', () => {
    expect(navForRole('super_admin').map((g) => g.group)).toEqual([
      '總覽',
      '學生',
      '題庫',
      '評分',
      '系統',
      '紀錄',
    ]);
    expect(labels('super_admin')).toContain('系統設定');
    expect(labels('super_admin')).toEqual(
      expect.arrayContaining(['職位庫', '備用題庫', '資料匯出']),
    );
  });

  it('系所管理員只有在 sAdmin 開放時才看得到職位庫、備用題庫與精選題庫', () => {
    expect(labels('dept_admin', false)).not.toContain('職位庫');
    expect(labels('dept_admin', false)).not.toContain('備用題庫');
    expect(labels('dept_admin', false)).not.toContain('精選題庫');
    expect(labels('dept_admin')).not.toContain('職位庫');
    expect(labels('dept_admin', true)).toEqual(
      expect.arrayContaining(['職位庫', '備用題庫', '精選題庫']),
    );
  });

  it('每個選單項目都連到已經存在的頁面', () => {
    const missing = ADMIN_NAV.map((i) => i.href).filter(
      (href) => !existsSync(`app/(admin)${href}/page.tsx`),
    );
    expect(missing).toEqual([]);
  });
});
