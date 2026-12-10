-- 本機與異地的備份各自輪替（OPS-03）：本機檔案刪掉後，異地還有副本的紀錄要留著。
ALTER TABLE "backups" ADD COLUMN "local_deleted_at" TIMESTAMPTZ;
