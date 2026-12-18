import type { StoredContent, TypeRatio } from './content';
import { DIFFICULTY_LABEL } from './limits';

/**
 * 版本比對時每個欄位顯示的文字（docs/04 §4 版本比對）。每個版本的欄位名稱與順序一致，
 * 比對時文字不同就是有變更。
 */
export function versionFields(
  c: StoredContent,
  names: {
    type: (id: string) => string;
    department: (id: string) => string;
    scoringSet: (id: string) => string;
  },
): { label: string; value: string }[] {
  return [
    { label: '職位名稱', value: c.name },
    { label: '職缺描述', value: c.description },
    { label: '題數', value: `${c.questionCount} 題` },
    {
      label: '題型比例',
      value: c.typeRatio ? describeRatio(c.typeRatio, names.type) : '沿用類別預設',
    },
    { label: '難度', value: DIFFICULTY_LABEL[c.difficulty] },
    {
      label: '必問題',
      value:
        c.mustAsk.length === 0
          ? '沒有'
          : c.mustAsk
              .map((m, i) => `${i + 1}. ${names.type(m.questionTypeId)}：${m.content}`)
              .join('\n'),
    },
    {
      label: '每場精選題',
      value: c.featuredPerInterview === null ? '沿用類別設定' : `${c.featuredPerInterview} 題`,
    },
    {
      label: '評分設定',
      value: c.scoringSetId === null ? '沿用類別' : names.scoringSet(c.scoringSetId),
    },
    { label: '評分重點', value: c.scoringFocus.map((f, i) => `${i + 1}. ${f}`).join('\n') },
    {
      label: '適用系所',
      value: c.departments.all
        ? '全部系所'
        : c.departments.ids.map(names.department).sort().join('、'),
    },
  ];
}

/** 比例的文字，例如「技術 40%、行為 60%」；依題型名稱排序，版本比對時順序才固定。 */
export function describeRatio(ratio: TypeRatio, typeName: (id: string) => string): string {
  return Object.entries(ratio)
    .map(([id, percent]) => `${typeName(id)} ${percent}%`)
    .sort()
    .join('、');
}
