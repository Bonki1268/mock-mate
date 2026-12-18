import { describe, expect, it } from 'vitest';
import type { StoredContent } from '@/shared/positions/content';
import { versionFields } from '@/shared/positions/format';

const names = {
  type: (id: string) => ({ t1: '技術', t2: '行為' })[id] ?? id,
  department: (id: string) => ({ d1: '資工系', d2: '企管系' })[id] ?? id,
  scoringSet: (id: string) => ({ s1: '技術職' })[id] ?? id,
};
const content: StoredContent = {
  name: '後端工程師',
  description: '寫程式',
  questionCount: 6,
  typeRatio: { t1: 50, t2: 50 },
  difficulty: 'medium',
  mustAsk: [{ questionTypeId: 't2', content: '請自我介紹。' }],
  featuredPerInterview: null,
  scoringSetId: null,
  scoringFocus: ['問題分析', '溝通'],
  departments: { all: false, ids: ['d2', 'd1'] },
};

describe('版本比對的欄位文字', () => {
  it('把版本內容轉成可讀的文字，系所與題型用名稱', () => {
    expect(
      Object.fromEntries(versionFields(content, names).map((f) => [f.label, f.value])),
    ).toEqual({
      職位名稱: '後端工程師',
      職缺描述: '寫程式',
      題數: '6 題',
      題型比例: '技術 50%、行為 50%',
      難度: '中等',
      必問題: '1. 行為：請自我介紹。',
      每場精選題: '沿用類別設定',
      評分設定: '沿用類別',
      評分重點: '1. 問題分析\n2. 溝通',
      適用系所: '企管系、資工系',
    });
  });

  it('只有真的不同的欄位文字才不同；順序不同的系所與題型視為相同', () => {
    const other: StoredContent = {
      ...content,
      questionCount: 8,
      typeRatio: { t2: 50, t1: 50 },
      departments: { all: false, ids: ['d1', 'd2'] },
    };
    const a = versionFields(content, names);
    const b = versionFields(other, names);
    expect(a.filter((f, i) => f.value !== b[i]!.value).map((f) => f.label)).toEqual(['題數']);
    expect(
      versionFields({ ...content, departments: { all: true, ids: [] } }, names).at(-1)!.value,
    ).toBe('全部系所');
  });

  it('自訂的評分設定顯示那套的名稱，和沿用類別比對時算有變更', () => {
    const custom = versionFields({ ...content, scoringSetId: 's1' }, names);
    const inherited = versionFields(content, names);
    expect(custom.find((f) => f.label === '評分設定')!.value).toBe('技術職');
    expect(custom.filter((f, i) => f.value !== inherited[i]!.value).map((f) => f.label)).toEqual([
      '評分設定',
    ]);
  });
});
