import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { seedInitial } from '@/server/seed/initial';

// 建立範例的題型、職位類別、備用題、範例職位、預設評分維度與目前、下一個畢業屆別。
// 可以重複執行，已經存在（或管理員改過、停用過）的資料不會被動到。
async function main() {
  const { created, skipped } = await seedInitial();
  console.log('已建立：');
  console.log(
    `  題型 ${created.questionTypes}、職位類別 ${created.categories}、屆別 ${created.cohorts}`,
  );
  console.log(`  備用題 ${created.fallbackQuestions}、範例職位 ${created.positions}`);
  console.log(`  預設評分維度 ${created.scoringScheme ? '已建立' : '沒有變動'}`);
  if (skipped.length > 0) {
    console.log('\n沒有動到：');
    for (const line of skipped) console.log(`  ${line}`);
  }
  console.log(
    '\n提醒：系所因學校而異，這個指令不會建立。請超級管理員到後台「系所與屆別」新增系所，並填學號代碼。',
  );
}

main()
  .catch((err) => {
    console.error(err instanceof AppError ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => getDb().$disconnect());
