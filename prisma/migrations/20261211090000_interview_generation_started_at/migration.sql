-- 出題工作開始處理的時間；還在佇列裡排隊的面試為空，掃描工作的逾時從這一刻起算。
ALTER TABLE "interviews" ADD COLUMN "generation_started_at" TIMESTAMPTZ;
