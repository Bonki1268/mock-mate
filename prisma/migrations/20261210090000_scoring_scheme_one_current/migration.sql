-- 評分方案同時只能有一個目前版本（SCO-01）；應用程式在交易內切換，這個索引是最後一道防線。
CREATE UNIQUE INDEX "scoring_schemes_one_current_key" ON "scoring_schemes" ("is_current") WHERE "is_current";
