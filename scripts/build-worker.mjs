import { build } from 'esbuild';

// worker 打包成單一檔案，正式環境不需要 tsx 與原始碼。
await build({
  entryPoints: ['server/worker.ts'],
  outfile: 'dist/worker.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: 'tsconfig.json',
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
