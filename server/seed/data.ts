import type { DifficultyValue } from '@/shared/positions/limits';

export type SeedQuestionType = { name: string; description: string };

export const SEED_QUESTION_TYPES: readonly SeedQuestionType[] = [
  { name: '技術', description: '考專業知識與實作經驗。' },
  { name: '行為', description: '請學生用過去的具體經驗，說明團隊合作、溝通與責任感。' },
  { name: '情境', description: '給一個工作情境，看判斷與解決問題的方法。' },
];

type TypeName = (typeof SEED_QUESTION_TYPES)[number]['name'];

export type SeedCategory = {
  name: string;
  /** 各題型的備用題；題數都要夠上面範例職位一場的需求。 */
  fallback: Record<TypeName, readonly string[]>;
  position: {
    name: string;
    description: string;
    scoringFocus: readonly string[];
  };
};

/** 每個類別的行為題都一樣，不針對類別。 */
const BEHAVIOR = [
  '請分享一次你在團隊中和同學意見不同的經驗，你怎麼處理？',
  '請描述一次你在期限壓力下完成工作的經驗，你如何安排優先順序？',
  '請說一個你從失敗中學到最多的經驗，之後你做了什麼改變？',
  '請描述一次你主動學習新技能來完成任務的經驗。',
  '請分享你曾經協助別人解決問題的經驗，你做了什麼？',
] as const;

export const EXAMPLE_POSITION = {
  questionCount: 10,
  difficulty: 'medium' as DifficultyValue,
  /** 題型名稱與比例（合計 100）；每場 10 題時是技術 4、行為 4、情境 2。 */
  ratio: { 技術: 40, 行為: 40, 情境: 20 } satisfies Record<TypeName, number>,
};

export const SEED_CATEGORIES: readonly SeedCategory[] = [
  {
    name: '資訊科技',
    fallback: {
      技術: [
        '請說明你做過的一個專案中，你負責的部分用了哪些技術，為什麼這樣選擇？',
        '當一段程式的執行速度太慢時，你會怎麼找出原因並改善？',
        '請說明你如何確保自己寫的程式是正確的？你會做哪些測試？',
        '請描述你如何使用版本控制（例如 Git）與團隊成員協作，遇到衝突時怎麼處理？',
        '請說明一個你遇到過的程式錯誤，你是怎麼除錯並找到原因的？',
      ],
      行為: BEHAVIOR,
      情境: [
        '你負責的功能預計明天上線，今天測試發現一個嚴重的錯誤，但時程無法延後，你會怎麼做？',
        '主管要你在一週內完成一項你沒做過的技術，你會如何規劃？',
        '同組成員寫的程式影響到你負責的部分，但對方不覺得有問題，你會如何溝通？',
      ],
    },
    position: {
      name: '軟體工程師（範例）',
      description:
        '負責網站或應用程式功能的開發、測試與維護，與設計、產品與其他工程師協作。需要具備程式設計基礎、解決問題與團隊溝通的能力。',
      scoringFocus: ['技術選擇與解決問題的思路', '程式品質與測試意識', '團隊合作與溝通'],
    },
  },
  {
    name: '行政管理',
    fallback: {
      技術: [
        '請說明你會如何安排與追蹤一場活動或會議的籌備工作？',
        '請描述你如何整理與管理大量的文件與資料，讓同事可以快速找到？',
        '你會用哪些工具處理試算表或文書工作？請舉一個你用它提升效率的例子。',
        '請說明你如何預先編列與控管一項活動的預算？',
        '請描述你如何撰寫一份清楚的公告或會議紀錄，並確保相關人員都收到？',
      ],
      行為: BEHAVIOR,
      情境: [
        '同時有三位主管交辦緊急事項，時間上無法全部完成，你會怎麼處理？',
        '你發現上個月的報表數字有錯，而且已經送給主管，你會怎麼做？',
        '一位同事的請求與公司規定不符，但對方很堅持，你會如何回應？',
      ],
    },
    position: {
      name: '行政助理（範例）',
      description:
        '支援部門日常行政運作，包含文件管理、會議與活動籌備、資料整理與跨單位聯繫。需要細心、有條理，並能同時處理多項工作。',
      scoringFocus: ['組織與時間管理', '細心與正確性', '溝通與主動協助'],
    },
  },
  {
    name: '行銷業務',
    fallback: {
      技術: [
        '請說明你會如何為一項新產品或活動規劃行銷方案？',
        '請描述你如何使用數據（例如點擊率、轉換率）來評估一次行銷活動的成效？',
        '請說明你會如何找出目標客群，並決定溝通的管道與內容？',
        '請描述你如何撰寫一則吸引人、又不誇大的文案？',
        '請說明你如何與客戶建立信任，並持續跟進一筆潛在的業務？',
      ],
      行為: BEHAVIOR,
      情境: [
        '活動預算被刪減三成，但目標不變，你會如何調整做法？',
        '客戶對你的提案不滿意，要求重做，但時間已經不多，你會怎麼處理？',
        '你發現競爭對手推出類似的產品並且降價，你會如何建議因應？',
      ],
    },
    position: {
      name: '行銷專員（範例）',
      description:
        '協助規劃與執行行銷活動，包含內容製作、社群經營與成效分析，並與業務及客戶溝通。需要創意、對數據的敏感度與表達能力。',
      scoringFocus: ['行銷思維與創意', '數據分析與成效判斷', '溝通與客戶導向'],
    },
  },
];
