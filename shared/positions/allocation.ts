import type { QuestionTypeId } from '@/shared/ids';

export type RatioEntry = { typeId: QuestionTypeId; percent: number };

/**
 * 題型比例換算題數（PRD 5「職位庫細節」）：最大餘數法，同分時依題型清單的順序。
 * 表單的即時顯示、上架檢查與出題（第 3 階段）都用這一個函式，數字才不會對不上。
 * 比例合計須為 100；回傳的題數加總一定等於 questionCount，順序與題型清單相同。
 *
 * @param order 題型清單的順序（question_types.sort_order）；沒有列在裡面的題型排在最後，彼此依輸入順序。
 */
export function allocateQuestions(
  questionCount: number,
  ratio: readonly RatioEntry[],
  order: readonly QuestionTypeId[],
): Map<QuestionTypeId, number> {
  const rank = new Map(order.map((id, i) => [id, i]));
  const rankOf = (id: QuestionTypeId) => rank.get(id) ?? order.length;
  const rows = ratio
    .map((e, i) => ({ ...e, input: i }))
    .sort((a, b) => rankOf(a.typeId) - rankOf(b.typeId) || a.input - b.input)
    .map((e) => ({
      typeId: e.typeId,
      // 全部用整數運算：商是底數，餘數拿來比大小。
      count: Math.floor((questionCount * e.percent) / 100),
      remainder: (questionCount * e.percent) % 100,
    }));

  let left = questionCount - rows.reduce((sum, r) => sum + r.count, 0);
  // Array#sort 是穩定排序：餘數相同時維持題型清單的順序。
  for (const r of [...rows].sort((a, b) => b.remainder - a.remainder)) {
    if (left <= 0) break;
    r.count += 1;
    left -= 1;
  }
  return new Map(rows.map((r) => [r.typeId, r.count]));
}

/** 比例大於 0 卻分到 0 題的題型；表單顯示提醒，不算錯誤。 */
export function starvedTypes(
  ratio: readonly RatioEntry[],
  counts: ReadonlyMap<QuestionTypeId, number>,
): QuestionTypeId[] {
  return ratio
    .filter((e) => e.percent > 0 && (counts.get(e.typeId) ?? 0) === 0)
    .map((e) => e.typeId);
}
