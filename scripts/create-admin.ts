import { parseArgs } from 'node:util';
import { getDb } from '@/server/db';
import { AppError } from '@/server/errors';
import { createFirstSuperAdmin } from '@/server/cli/create-admin';

async function main() {
  const { values } = parseArgs({ options: { email: { type: 'string' } } });
  if (!values.email) {
    console.error('用法：npm run create-admin -- --email <信箱>');
    process.exitCode = 2;
    return;
  }
  const { url } = await createFirstSuperAdmin(values.email);
  console.log(`已建立超級管理員 ${values.email}。請在 24 小時內開啟下面的網址設定密碼：\n`);
  console.log(url);
}

main()
  .catch((err) => {
    console.error(err instanceof AppError ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => getDb().$disconnect());
