-- 全域規則同時只能有一個目前版本（ADM-06）；應用程式在交易內切換，這個索引是最後一道防線。
CREATE UNIQUE INDEX "global_rule_versions_one_current_key" ON "global_rule_versions" ("is_current") WHERE "is_current";
