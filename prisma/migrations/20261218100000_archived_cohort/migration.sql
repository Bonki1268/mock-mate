-- 匿名化時一併記下當時的屆別，統計依屆別篩選時匿名化的面試才不會消失（OPS-01、ACC-12）。
ALTER TABLE "interviews" ADD COLUMN "archived_cohort_id" UUID;
