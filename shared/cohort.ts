/** 屆別的學號入學年度代碼顯示成「113 學年度入學」；沒填代碼回傳空字串。 */
export const entryYearLabel = (code: string | null | undefined) =>
  code ? `${code} 學年度入學` : '';

/** 下拉選單用：「116 屆（113 學年度入學）」，沒填代碼只顯示屆別名稱。 */
export const cohortOptionLabel = (c: { label: string; studentIdCode: string | null }) =>
  c.studentIdCode ? `${c.label}（${entryYearLabel(c.studentIdCode)}）` : c.label;
