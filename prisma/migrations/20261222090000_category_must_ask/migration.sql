-- 題目來源多一種：職位類別設定的必問題。
ALTER TYPE "QuestionSource" ADD VALUE 'category_must_ask';

-- 類別必問題：這個類別的每個職位每場都問；既有類別沒有必問題，行為不變。
ALTER TABLE "position_categories" ADD COLUMN "must_ask" JSONB NOT NULL DEFAULT '[]';

-- 面試開始時記下類別的必問題，之後改類別不影響已經開始的面試。
ALTER TABLE "interviews" ADD COLUMN "category_must_ask_used" JSONB NOT NULL DEFAULT '[]';
