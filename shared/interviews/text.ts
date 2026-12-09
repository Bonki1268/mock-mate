/** 字數以字元（code point）計算，表情符號算一個字；伺服器截斷與畫面的計數器用同一個算法。 */
export function charCount(text: string): number {
  return Array.from(text).length;
}

export function truncateChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}
