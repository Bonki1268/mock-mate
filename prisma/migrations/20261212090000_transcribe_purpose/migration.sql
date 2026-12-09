-- 語音轉寫（INT-13）：新的呼叫用途，以及轉寫音檔秒數（費用依每分鐘單價計算）。
ALTER TYPE "AiPurpose" ADD VALUE 'transcribe';
ALTER TABLE "ai_call_logs" ADD COLUMN "audio_seconds" DECIMAL(10,3);
