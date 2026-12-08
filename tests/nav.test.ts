import { describe, expect, it } from 'vitest';
import { navForRole } from '@/components/admin/nav';

const labels = (role: 'dept_admin' | 'super_admin') =>
  navForRole(role).flatMap((g) => g.items.map((i) => i.label));

describe('後台選單', () => {
  it('系所管理員看不到只屬於超級管理員的項目', () => {
    const items = labels('dept_admin');
    for (const hidden of ['系統設定', '管理員', '評分設定', '安全規則', '系統狀態', '職位類別']) {
      expect(items).not.toContain(hidden);
    }
    expect(items).toEqual(expect.arrayContaining(['儀表板', '學生', '待檢視', '操作日誌']));
  });

  it('超級管理員看得到全部項目，分成六組', () => {
    expect(navForRole('super_admin').map((g) => g.group)).toEqual([
      '總覽',
      '學生',
      '題庫',
      '評分',
      '系統',
      '紀錄',
    ]);
    expect(labels('super_admin')).toContain('系統設定');
  });
});
