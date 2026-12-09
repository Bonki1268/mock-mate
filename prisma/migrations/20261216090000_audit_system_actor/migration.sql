-- 系統自己做的事（例如評分時標記待檢視）沒有操作者，actor_id 允許為空（SEC-04、OPS-02）。
ALTER TABLE "audit_logs" ALTER COLUMN "actor_id" DROP NOT NULL;
