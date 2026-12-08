-- CreateEnum
CREATE TYPE "Role" AS ENUM ('student', 'dept_admin', 'super_admin');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'disabled');

-- CreateEnum
CREATE TYPE "EmailTokenType" AS ENUM ('verify', 'reset');

-- CreateEnum
CREATE TYPE "PositionStatus" AS ENUM ('active', 'disabled');

-- CreateEnum
CREATE TYPE "Difficulty" AS ENUM ('easy', 'medium', 'hard');

-- CreateEnum
CREATE TYPE "InterviewStatus" AS ENUM ('generating', 'in_progress', 'scoring', 'scored', 'score_failed', 'abandoned', 'system_failed');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('none', 'pending', 'reviewed');

-- CreateEnum
CREATE TYPE "QuestionSource" AS ENUM ('generated', 'fallback', 'followup');

-- CreateEnum
CREATE TYPE "ScoreSource" AS ENUM ('ai', 'human');

-- CreateEnum
CREATE TYPE "InjectionRuleKind" AS ENUM ('keyword', 'regex');

-- CreateEnum
CREATE TYPE "AiPurpose" AS ENUM ('question', 'scoring', 'classify', 'preview', 'injection_test');

-- CreateEnum
CREATE TYPE "AiCallStatus" AS ENUM ('ok', 'timeout', 'error', 'invalid');

-- CreateEnum
CREATE TYPE "BackupType" AS ENUM ('auto', 'manual');

-- CreateEnum
CREATE TYPE "BackupStatus" AS ENUM ('running', 'ok', 'failed');

-- CreateEnum
CREATE TYPE "OffsiteStatus" AS ENUM ('pending', 'ok', 'failed');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "department_id" UUID,
    "cohort_id" UUID,
    "status" "UserStatus" NOT NULL DEFAULT 'active',
    "email_verified_at" TIMESTAMPTZ,
    "consent_at" TIMESTAMPTZ,
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "EmailTokenType" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "email_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "allow_position_edit" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cohorts" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "cohorts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "position_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_types" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "question_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "positions" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "status" "PositionStatus" NOT NULL DEFAULT 'disabled',
    "current_version_id" UUID,
    "all_departments" BOOLEAN NOT NULL DEFAULT false,
    "owner_department_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_versions" (
    "id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "question_count" INTEGER NOT NULL,
    "type_ratio" JSONB NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "scoring_focus" JSONB NOT NULL,
    "department_ids" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "position_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_departments" (
    "position_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "position_departments_pkey" PRIMARY KEY ("position_id","department_id")
);

-- CreateTable
CREATE TABLE "global_rule_versions" (
    "id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "banned_topics" JSONB NOT NULL,
    "tone" TEXT NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "global_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fallback_questions" (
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

    CONSTRAINT "fallback_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interviews" (
    "id" UUID NOT NULL,
    "student_id" UUID,
    "archived_department_id" UUID,
    "position_version_id" UUID NOT NULL,
    "global_rule_version_id" UUID NOT NULL,
    "scoring_scheme_id" UUID NOT NULL,
    "status" "InterviewStatus" NOT NULL,
    "counts_toward_limit" BOOLEAN NOT NULL DEFAULT true,
    "estimated_cost" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "used_fallback" BOOLEAN NOT NULL DEFAULT false,
    "prompt_text" TEXT,
    "model_name" TEXT,
    "scoring_prompt_text" TEXT,
    "scoring_model_name" TEXT,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "total_score" DECIMAL(6,2),
    "feedback_summary" TEXT,
    "flag_reasons" JSONB NOT NULL DEFAULT '[]',
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'none',
    "review_note" TEXT,
    "reviewed_by" UUID,
    "excluded_from_stats" BOOLEAN NOT NULL DEFAULT false,
    "rating" SMALLINT,
    "rating_comment" TEXT,
    "resume_version_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_questions" (
    "id" UUID NOT NULL,
    "interview_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "question_type_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "source" "QuestionSource" NOT NULL,
    "shown_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "interview_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "answers" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "raw_text" TEXT NOT NULL DEFAULT '',
    "masked_text" TEXT NOT NULL DEFAULT '',
    "auto_submitted" BOOLEAN NOT NULL DEFAULT false,
    "injection_risk" DECIMAL(5,4),
    "feedback" TEXT,
    "draft_saved_at" TIMESTAMPTZ,
    "submitted_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_scores" (
    "id" UUID NOT NULL,
    "interview_id" UUID NOT NULL,
    "dimension_id" UUID NOT NULL,
    "score" DECIMAL(6,2) NOT NULL,
    "comment" TEXT,
    "source" "ScoreSource" NOT NULL DEFAULT 'ai',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "interview_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scoring_schemes" (
    "id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "scoring_schemes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scoring_dimensions" (
    "id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "weight" DECIMAL(6,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "scoring_dimensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "is_secret" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "setting_versions" (
    "id" UUID NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "setting_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "injection_rules" (
    "id" UUID NOT NULL,
    "pattern" TEXT NOT NULL,
    "kind" "InjectionRuleKind" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "injection_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "injection_test_cases" (
    "id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "note" TEXT,
    "last_result" JSONB,
    "last_run_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "injection_test_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pii_rules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "replacement" TEXT NOT NULL,
    "is_builtin" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "pii_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_call_logs" (
    "id" UUID NOT NULL,
    "purpose" "AiPurpose" NOT NULL,
    "interview_id" UUID,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost" DECIMAL(12,6) NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "status" "AiCallStatus" NOT NULL,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ai_call_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID,
    "department_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backups" (
    "id" UUID NOT NULL,
    "type" "BackupType" NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'running',
    "offsite_status" "OffsiteStatus" NOT NULL DEFAULT 'pending',
    "file_name" TEXT NOT NULL,
    "size_bytes" BIGINT,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "sent_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_department_id_role_idx" ON "users"("department_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_tokens_token_hash_key" ON "email_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "email_tokens_user_id_idx" ON "email_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_types_name_key" ON "question_types"("name");

-- CreateIndex
CREATE UNIQUE INDEX "positions_current_version_id_key" ON "positions"("current_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "position_versions_position_id_version_no_key" ON "position_versions"("position_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "global_rule_versions_version_no_key" ON "global_rule_versions"("version_no");

-- CreateIndex
CREATE INDEX "fallback_questions_category_id_question_type_id_is_active_idx" ON "fallback_questions"("category_id", "question_type_id", "is_active");

-- CreateIndex
CREATE INDEX "interviews_student_id_started_at_idx" ON "interviews"("student_id", "started_at");

-- CreateIndex
CREATE INDEX "interviews_review_status_idx" ON "interviews"("review_status");

-- CreateIndex
CREATE INDEX "interviews_position_version_id_idx" ON "interviews"("position_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_questions_interview_id_seq_key" ON "interview_questions"("interview_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "answers_question_id_key" ON "answers"("question_id");

-- CreateIndex
CREATE INDEX "interview_scores_interview_id_idx" ON "interview_scores"("interview_id");

-- CreateIndex
CREATE UNIQUE INDEX "scoring_schemes_version_no_key" ON "scoring_schemes"("version_no");

-- CreateIndex
CREATE INDEX "scoring_dimensions_scheme_id_idx" ON "scoring_dimensions"("scheme_id");

-- CreateIndex
CREATE INDEX "ai_call_logs_created_at_purpose_idx" ON "ai_call_logs"("created_at", "purpose");

-- CreateIndex
CREATE INDEX "audit_logs_department_id_created_at_idx" ON "audit_logs"("department_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "cohorts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_tokens" ADD CONSTRAINT "email_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "position_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_current_version_id_fkey" FOREIGN KEY ("current_version_id") REFERENCES "position_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_versions" ADD CONSTRAINT "position_versions_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_departments" ADD CONSTRAINT "position_departments_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "positions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_departments" ADD CONSTRAINT "position_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fallback_questions" ADD CONSTRAINT "fallback_questions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "position_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fallback_questions" ADD CONSTRAINT "fallback_questions_question_type_id_fkey" FOREIGN KEY ("question_type_id") REFERENCES "question_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_position_version_id_fkey" FOREIGN KEY ("position_version_id") REFERENCES "position_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_global_rule_version_id_fkey" FOREIGN KEY ("global_rule_version_id") REFERENCES "global_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_scoring_scheme_id_fkey" FOREIGN KEY ("scoring_scheme_id") REFERENCES "scoring_schemes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_questions" ADD CONSTRAINT "interview_questions_interview_id_fkey" FOREIGN KEY ("interview_id") REFERENCES "interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_questions" ADD CONSTRAINT "interview_questions_question_type_id_fkey" FOREIGN KEY ("question_type_id") REFERENCES "question_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "interview_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_scores" ADD CONSTRAINT "interview_scores_interview_id_fkey" FOREIGN KEY ("interview_id") REFERENCES "interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_scores" ADD CONSTRAINT "interview_scores_dimension_id_fkey" FOREIGN KEY ("dimension_id") REFERENCES "scoring_dimensions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scoring_dimensions" ADD CONSTRAINT "scoring_dimensions_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "scoring_schemes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 每位學生同時只能有一場 generating 的面試（防止並發重複開場）
CREATE UNIQUE INDEX "interviews_student_id_generating_key"
  ON "interviews" ("student_id")
  WHERE "status" = 'generating';
