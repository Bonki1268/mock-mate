import { build } from 'esbuild';

// worker、create-admin 與 seed-initial 各打包成單一檔案，正式環境不需要 tsx 與原始碼。
// argon2 含原生檔案，不打包進去，執行時由映像檔內的 node_modules 提供。
const shared = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: 'tsconfig.json',
  external: ['argon2'],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
};

await build({ ...shared, entryPoints: ['server/worker.ts'], outfile: 'dist/worker.mjs' });
await build({
  ...shared,
  entryPoints: ['scripts/create-admin.ts'],
  outfile: 'dist/create-admin.mjs',
});
await build({
  ...shared,
  entryPoints: ['scripts/seed-initial.ts'],
  outfile: 'dist/seed-initial.mjs',
});
