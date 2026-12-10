-- AI 連續失敗通知（ADM-09）看的是路由呼叫的最終結果，不是每一步的嘗試：一次呼叫可能寫好幾筆 ai_call_logs。
CREATE TABLE "ai_routed_calls" (
    "id" UUID NOT NULL,
    "purpose" "AiPurpose" NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ai_routed_calls_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_routed_calls_created_at_idx" ON "ai_routed_calls"("created_at");
