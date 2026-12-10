# Mock Mate

大四畢業生的 AI 模擬面試系統。學生選一個想投遞的職位，系統用 AI 即時出題，學生用文字或語音作答，面試結束後拿到評分與具體的改進建議。

系統交付後由管理員在後台自行維運：職位、出題規則、評分維度、AI 模型、預算、信件範本都是後台設定，改了可以先預覽，改錯可以還原，出問題會主動寄信通知。

## 功能

- **學生**：註冊（學校信箱驗證，可從學號推斷系所與屆別）、選職位開始面試、文字或語音作答、查看評分報告與歷次紀錄
- **系所管理員**：看本系學生的練習狀況與表現、管理本系職位
- **超級管理員**：職位庫與備用題庫、出題規則與禁問題目、評分維度、AI 服務商與模型、月預算、帳號與權限、報表、備份、系統狀態、操作日誌
- **安全**：學生回答的提示詞注入偵測（規則＋模型檢查）、角色權限、機密設定加密保存
- **維運**：每日備份（可加異地備份）、資料保存期限、AI 失敗／超出預算／備份異常的告警信

## 技術

Next.js · React · TypeScript · PostgreSQL 17 · Prisma · pg-boss（背景工作）· Tailwind · Caddy · Docker Compose

AI 呼叫經過一層路由，可以依用途設定服務商與模型，並記錄每次呼叫的費用。

## 本機開發

需要 Node.js 22 以上與 Docker。

```sh
npm install
npm run db:up                 # 啟動開發用的 Postgres（127.0.0.1:55432）與 Mailpit
cp .env.example .env          # 再依下面說明修改
npm run db:migrate
```

本機開發的 `.env`：

```sh
DATABASE_URL=postgresql://mockmate:mockmate@127.0.0.1:55432/mockmate
APP_URL=http://localhost:3000
APP_SECRET=                   # openssl rand -hex 32
BACKUP_DIR=/tmp/mockmate-backups
PG_DUMP_COMMAND=sh scripts/pg-dump-dev.sh   # 本機沒有安裝 pg_dump 17 時
```

建立第一個超級管理員，並放入初始資料（題型、職位類別、備用題、範例職位、評分維度、屆別）：

```sh
npm run create-admin -- --email you@school.edu.tw   # 印出設定密碼的網址，24 小時內有效
npm run db:seed-initial                             # 重複執行不會覆蓋已有的資料
```

啟動（兩個都要開，出題與寄信由 worker 處理）：

```sh
npm run dev       # http://localhost:3000
npm run worker
```

驗證信與通知信會寄到 Mailpit：http://localhost:8025。AI 金鑰在登入後台後，到「系統設定 → AI」填入。

## 測試

```sh
npm run lint
npm run typecheck
npm test            # Vitest，連到 mockmate_test 資料庫
npm run test:e2e    # Playwright，會自己建置並在 3100 port 啟動伺服器與 worker
```

測試一律使用名稱以 `_test` 結尾的資料庫，不會動到開發資料。單元測試與 e2e 共用同一個測試資料庫和 Mailpit，不要同時在兩個資料夾跑。

CI（`.github/workflows/ci.yml`）在每次推到 main 與每個 PR 時跑完上面全部檢查。

## 部署

正式環境用 `compose.yaml`：Caddy（HTTPS）、web、worker、migrate、Postgres 17。推送 `v*` 標籤時，`.github/workflows/release.yml` 會建置 linux/amd64 映像檔並推到 ghcr.io，伺服器只需要拉取映像檔。

首次部署、更新與回復、備份與還原、金鑰更換的完整步驟見 [工程師維運手冊](docs/runbooks/operations.md)。

## 專案結構

```
app/          Next.js 頁面與 API（(student)、(admin)、(auth) 三組路由）
components/   共用 UI 元件
server/       伺服器端：AI 路由、服務層、背景工作、信件、設定、安全檢查
shared/       前後端共用的型別與規則
prisma/       資料庫 schema 與 migration
scripts/      建立管理員、初始資料、備份、還原演練等指令
tests/        Vitest 單元與整合測試
e2e/          Playwright 端對端測試
docs/         規格與交付文件
```

## 文件

| 文件                                          | 內容                           |
| --------------------------------------------- | ------------------------------ |
| [docs/README.md](docs/README.md)              | 文件索引與建議閱讀順序         |
| [PRD](docs/01-PRD.md)                         | 功能需求                       |
| [TRD](docs/02-TRD.md)                         | 技術架構、AI 呼叫層、API       |
| [管理員操作手冊](docs/admin-manual.md)        | 後台每個功能與設定欄位         |
| [工程師維運手冊](docs/runbooks/operations.md) | 部署、更新、備份還原、疑難排解 |
| [測試報告](docs/test-report.md)               | 測試結果、權限矩陣、注入測試集 |

規格以 `docs/` 為準。
