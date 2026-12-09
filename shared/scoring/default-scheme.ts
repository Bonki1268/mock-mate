export type DefaultDimension = { name: string; description: string; weight: number };

/** 還沒有任何評分方案時，第一場面試開始前寫入的第 1 版；第 5 階段提供編輯畫面。權重合計 100。 */
export const DEFAULT_DIMENSIONS: readonly DefaultDimension[] = [
  {
    name: '內容完整度',
    description: '回答是否切題、有條理地涵蓋題目問的重點，並提供具體的事例或數據。',
    weight: 30,
  },
  {
    name: '專業能力',
    description: '回答展現的專業知識、判斷與解決問題的方法是否正確、適合該職位。',
    weight: 30,
  },
  {
    name: '溝通表達',
    description: '用字清楚、結構分明、重點明確，讓面試官容易理解。',
    weight: 25,
  },
  {
    name: '態度與成長',
    description: '是否展現責任感、學習意願，以及從經驗中反省與改進的能力。',
    weight: 15,
  },
];
