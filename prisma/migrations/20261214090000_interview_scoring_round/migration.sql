-- 每次進入 scoring 加一；評分工作帶著當時的輪次，輪次不符的舊工作什麼都不做。
ALTER TABLE "interviews" ADD COLUMN "scoring_round" INTEGER NOT NULL DEFAULT 0;
