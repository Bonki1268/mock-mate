import { truncateChars } from '@/shared/interviews/text';

// 零寬字元、雙向控制字元、Unicode tag 字元（SEC-02）：看不見，卻可以夾帶指令或讓關鍵字比對失效。
const HIDDEN = /[​-‍⁠﻿‎‏‪-‮⁦-⁩\u{E0000}-\u{E007F}]/gu;

// 軟連字號 U+00AD、函數應用 U+2061、組合字素連接符 U+034F、蒙古文母音分隔符 U+180E、韓文填充字 U+115F、U+3164 等，
// 同樣不顯示、可以打斷關鍵字。只用在偵測與評分的那一份，存回答時不動（變體選擇符等在正常文字裡也會出現）。
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * SEC-02 第 1 層：NFKC（全形英數轉半形、相容字元轉標準字元），再移除隱藏字元與預設可忽略的字元。
 * 前後各清一次，所以不會有 NFKC 之後才組出來的殘留（例如 U+3164 轉成 U+1160），重複執行結果不變。
 */
export function normalizeText(text: string): string {
  const clean = (t: string) => t.replace(HIDDEN, '').replace(IGNORABLE, '');
  return clean(clean(text).normalize('NFKC'));
}

/**
 * 存回答時用：只移除隱藏字元並截斷。不做 NFKC，否則學生回頭看到的中文全形標點（，？（））
 * 都被改成半形。完整的正規化留給送去遮蔽、偵測與評分的那一份。
 */
export function stripHidden(text: string, maxChars = Infinity): string {
  return truncateChars(text.replace(HIDDEN, ''), maxChars);
}

/** 送去遮蔽、偵測與評分前用：正規化後依 answer_max_chars 截斷（NFKC 可能讓字數變多，所以最後才截）。 */
export function normalizeAnswer(text: string, maxChars: number): string {
  return truncateChars(normalizeText(text), maxChars);
}
