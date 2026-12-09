import type { ScoringPromptInput } from '@/server/ai/scoring-prompt';
import { DEFAULT_DIMENSIONS } from '@/shared/scoring/default-scheme';

/** 後台「試評分」用的固定範例：預設的評分維度、範例職位與兩題範例回答（不含個資）。 */
export const SAMPLE_INTERVIEW: ScoringPromptInput = {
  dimensions: DEFAULT_DIMENSIONS,
  position: {
    name: '後端工程師（範例）',
    categoryName: '軟體工程',
    description: '負責訂單與付款服務的設計、開發與維運，需要和產品、測試同事密切合作。',
    difficulty: 'medium',
    scoringFocus: ['問題分析', '溝通表達'],
  },
  answers: [
    {
      seq: 1,
      question: '請說明一次你處理線上服務異常的經驗。',
      answer:
        '上學期專題的訂單服務在展示前一天回應變慢。我先看監控發現資料庫連線數滿了，再從日誌找到一段沒有關閉連線的程式，修正後加上連線池上限，回應時間從 3 秒降到 300 毫秒。之後我把這次的排查步驟寫成文件給組員。',
    },
    {
      seq: 2,
      question: '你怎麼和不同意你設計的同事溝通？',
      answer: '我會先請對方說明想法，整理兩種做法的優缺點，再用小型的實驗或數據一起判斷。',
    },
  ],
};
