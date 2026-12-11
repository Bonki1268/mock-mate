// 用法：npm run dev:all
// 先啟動開發用的 Postgres 與 Mailpit，再同時開網站、背景 worker 與本機 Whisper 語音轉寫。
// 每行輸出前面標上來源；Ctrl-C 一次全部關掉，任何一個停掉時其餘也一起停。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

const WHISPER_DIR = process.env.WHISPER_DIR ?? join(homedir(), 'whisper-models');
const WHISPER_MODEL = join(WHISPER_DIR, 'ggml-large-v3-turbo-q5_0.bin');
const WHISPER_PORT = 8178;
const WEB_PORT = 3000;

const COLORS = { web: 36, worker: 35, whisper: 33 };

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });
}

function onPath(command) {
  return spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;
}

/** 要啟動的服務；Whisper 沒裝或已經在跑時略過，並說明原因。 */
async function services() {
  if (await portInUse(WEB_PORT)) {
    console.error(
      `${WEB_PORT} port 已經有程式在用。先關掉它（例如另一個 npm run dev）再執行，` +
        '否則網站會換到別的 port，和 .env 的 APP_URL 對不上，登入會被擋下。',
    );
    process.exit(1);
  }
  const list = [
    { name: 'web', command: 'npm', args: ['run', 'dev'] },
    { name: 'worker', command: 'npm', args: ['run', 'worker'] },
  ];
  if (await portInUse(WHISPER_PORT)) {
    console.log(`[whisper] ${WHISPER_PORT} port 已經有 Whisper 在跑，沿用它。`);
  } else if (!onPath('whisper-server') || !existsSync(WHISPER_MODEL)) {
    console.log(
      '[whisper] 沒有找到 whisper-server 或模型，略過語音轉寫；學生按語音會提示改用打字。安裝方式見 README「語音作答」。',
    );
  } else {
    list.push({
      name: 'whisper',
      command: 'whisper-server',
      args: [
        '-m',
        WHISPER_MODEL,
        '--host',
        '127.0.0.1',
        '--port',
        String(WHISPER_PORT),
        '--inference-path',
        '/v1/audio/transcriptions',
        '--convert',
        '--public',
        join(WHISPER_DIR, 'public'),
        '-l',
        'zh',
        '-t',
        '4',
      ],
    });
  }
  return list;
}

function prefixed(name, stream, out) {
  const tag = `\x1b[${COLORS[name]}m[${name}]\x1b[0m `;
  let rest = '';
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) out.write(tag + line + '\n');
  });
  stream.on('end', () => rest && out.write(tag + rest + '\n'));
}

console.log('啟動 Postgres 與 Mailpit…');
if (spawnSync('npm', ['run', 'db:up'], { stdio: 'inherit' }).status !== 0) {
  console.error('資料庫沒有啟動成功。確認 Docker Desktop 有開著，再執行一次。');
  process.exit(1);
}

const children = [];
let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 3000).unref();
  Promise.all(
    children.map((c) => c.exitCode === null && new Promise((r) => c.once('exit', r))),
  ).then(() => process.exit(code));
}

for (const { name, command, args } of await services()) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  prefixed(name, child.stdout, process.stdout);
  prefixed(name, child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`[${name}] 停止了（${signal ?? `結束代碼 ${code}`}），其餘服務一起關閉。`);
    stopAll(code || 1);
  });
  children.push(child);
}

console.log(
  '\n網站 http://localhost:3000 · 後台 /admin · 收信 http://localhost:8025 · 按 Ctrl-C 全部關閉\n',
);
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
