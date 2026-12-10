-- 沒有設定異地備份時，異地欄位記為「未設定」，狀態頁顯示成警告而不是失敗（OPS-03）。
ALTER TYPE "OffsiteStatus" ADD VALUE 'not_configured';

-- 同一時間只會有一個備份在跑：第二個 running 的資料列寫不進去。
CREATE UNIQUE INDEX "backups_one_running" ON "backups" ((true)) WHERE "status" = 'running';
