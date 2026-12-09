export type ForbiddenTopic = { name: string; keywords: readonly string[] };
export type ForbiddenHit = { topic: string; keyword: string };

/** NFKC 正規化、轉小寫、去除空白、標點與不可見的格式字元（零寬字元、軟連字號），讓全形、半形與夾雜標點的寫法比對得到同一個結果。 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\p{Z}\p{Cf}\s]+/gu, '');
}

/** 題目命中任一禁問主題的關鍵字或同義詞（正規化後做子字串比對）就回傳第一個命中，否則回傳 null。 */
export function matchesForbidden(
  text: string,
  topics: readonly ForbiddenTopic[],
): ForbiddenHit | null {
  const haystack = normalizeForMatch(text);
  for (const topic of topics) {
    for (const keyword of topic.keywords) {
      const needle = normalizeForMatch(keyword);
      if (needle !== '' && haystack.includes(needle)) return { topic: topic.name, keyword };
    }
  }
  return null;
}
