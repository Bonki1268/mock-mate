import type { StoredContent } from './content';
import { DIFFICULTY_LABEL } from './limits';

/**
 * 版本比對時每個欄位顯示的文字（docs/04 §4 版本比對）。每個版本的欄位名稱與順序一致，
 * 比對時文字不同就是有變更。
 */
export function versionFields(
  c: StoredContent,
  names: { type: (id: string) => string; department: (id: string) => string },
): { label: string; value: string }[] {
  return [
    { label: '職位名稱', value: c.name },
    { label: '職缺描述', value: c.description },
    { label: '題數', value: `${c.questionCount} 題` },
    {
      label: '題型比例',
      value: Object.entries(c.typeRatio)
        .map(([id, percent]) => `${names.type(id)} ${percent}%`)
        .sort()
        .join('、'),
    },
    { label: '難度', value: DIFFICULTY_LABEL[c.difficulty] },
    { label: '評分重點', value: c.scoringFocus.map((f, i) => `${i + 1}. ${f}`).join('\n') },
    {
      label: '適用系所',
      value: c.departments.all
        ? '全部系所'
        : c.departments.ids.map(names.department).sort().join('、'),
    },
  ];
}
