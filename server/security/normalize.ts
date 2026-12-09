import { truncateChars } from '@/shared/interviews/text';

// 零寬字元、雙向控制字元、Unicode tag 字元（SEC-02）：看不見，卻可以夾帶指令或讓關鍵字比對失效。
const HIDDEN = /[​-‍⁠﻿‎‏‪-‮⁦-⁩\u{E0000}-\u{E007F}]/gu;

/**
 * SEC-02 第 1 層：NFKC（全形英數轉半形、相容字元轉標準字元），再移除隱藏字元。
 * 隱藏字元前後各清一次，所以不會有 NFKC 之後才組出來的殘留，重複執行結果不變。
 */
export function normalizeText(text: string): string {
  return text.replace(HIDDEN, '').normalize('NFKC').replace(HIDDEN, '');
}

/** 學生回答進入系統的唯一寫法：先正規化，再依 answer_max_chars 截斷（以字元計，NFKC 可能讓字數變多，所以最後才截）。 */
export function normalizeAnswer(text: string, maxChars: number): string {
  return truncateChars(normalizeText(text), maxChars);
}
