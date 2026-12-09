-- 學號裡的系所代碼與入學年度代碼，註冊時用來判斷系所與畢業屆別；由超級管理員填寫。
ALTER TABLE "departments" ADD COLUMN "student_id_code" TEXT;
ALTER TABLE "cohorts" ADD COLUMN "student_id_code" TEXT;
CREATE UNIQUE INDEX "departments_student_id_code_key" ON "departments"("student_id_code");
CREATE UNIQUE INDEX "cohorts_student_id_code_key" ON "cohorts"("student_id_code");
