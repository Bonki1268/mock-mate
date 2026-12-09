import 'dotenv/config';

const DEV_DEFAULT = 'postgresql://mockmate:mockmate@127.0.0.1:55432/mockmate';

/**
 * 測試會清空資料庫，所以一律改用名稱結尾是 _test 的資料庫，絕不碰開發資料庫：
 * DATABASE_URL 指向 mockmate 時改成 mockmate_test；本來就是 _test 的照用。
 */
export function testDatabaseUrl(url = process.env.DATABASE_URL ?? DEV_DEFAULT): string {
  const parsed = new URL(url);
  const name = parsed.pathname.slice(1);
  if (!name.endsWith('_test')) parsed.pathname = `/${name}_test`;
  return parsed.toString();
}
