-- 題目來源多兩種：從類別精選題庫抽出的題目、職位設定的必問題。
ALTER TYPE "QuestionSource" ADD VALUE 'featured';
ALTER TYPE "QuestionSource" ADD VALUE 'must_ask';

-- 類別設定每場抽幾題精選題；既有類別為 0，行為不變。
ALTER TABLE "position_categories" ADD COLUMN "featured_per_interview" INTEGER NOT NULL DEFAULT 0;

-- 職位版本：featured_per_interview 為 null 代表沿用類別；必問題隨版本保存，既有版本沒有必問題。
ALTER TABLE "position_versions" ADD COLUMN "featured_per_interview" INTEGER,
ADD COLUMN "must_ask" JSONB NOT NULL DEFAULT '[]';

-- 精選題庫：與備用題同形。
CREATE TABLE "featured_questions" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "question_type_id" UUID NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "content" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "owner_department_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "featured_questions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "featured_questions_category_id_question_type_id_is_active_idx" ON "featured_questions"("category_id", "question_type_id", "is_active");

ALTER TABLE "featured_questions" ADD CONSTRAINT "featured_questions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "position_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "featured_questions" ADD CONSTRAINT "featured_questions_question_type_id_fkey" FOREIGN KEY ("question_type_id") REFERENCES "question_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
