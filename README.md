# 中金院模擬面試

AI 模擬面試系統，程式與文件裡的代號是 Mock Mate。學生選一個想投遞的職位，系統用 AI 即時出題，學生用文字或語音作答，面試結束後拿到評分與具體的改進建議。

系統交付後由管理員在後台自行維運：職位、出題規則、評分設定、AI 模型、預算、信件範本都是後台設定，改了可以先預覽，改錯可以還原，出問題會主動寄信通知。

## 功能

- **學生**：註冊（學校信箱驗證，可從學號推斷系所與屆別）、選職位開始面試、文字或語音作答（語音轉成繁體中文，學生確認後再送出）、查看評分報告與歷次紀錄
- **系所管理員**：看本系學生的練習狀況、面試紀錄與表現；超級管理員開放權限後，可維護本系職位與備用題
- **超級管理員**：
  - 職位庫：以職位類別整理，類別的整類設定（預設題型比例、每場抽幾題精選題、類別必問題、評分設定）由該類別的職位沿用，職位也可以改成自訂
  - 題庫：備用題庫（含題型清單）、精選題庫（備用題可一鍵加入）、全域出題規則與禁問題目
  - 評分：可建立多套評分設定，各自有維度、權重與版本，指定給類別或職位；面試記下當時用的版本
  - 其他：AI 服務商與模型、月預算、帳號與權限、報表與資料匯出、備份、系統狀態、操作日誌
- **安全**：學生回答的提示詞注入偵測（規則＋模型檢查）、角色權限、機密設定加密保存
- **介面**：學生端與後台從 320 px 寬的手機到桌機都能使用，不會出現橫向捲軸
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

建立第一個超級管理員，並放入初始資料（題型、職位類別、備用題、範例職位、評分設定「通用」、屆別）：

```sh
npm run create-admin -- --email you@school.edu.tw   # 印出設定密碼的網址，24 小時內有效
npm run db:seed-initial                             # 重複執行不會覆蓋已有的資料
```

啟動：

```sh
npm run dev:all   # http://localhost:3000
```

拉下新版程式後，如果 `prisma/migrations/` 有新的資料夾，先執行 `npm run db:migrate`，把資料庫結構更新到新版（既有資料會保留；已經是最新時不會做任何事）。測試資料庫在跑測試前也要更新一次：

```sh
DATABASE_URL=postgresql://mockmate:mockmate@127.0.0.1:55432/mockmate_test npm run db:migrate
```

`dev:all` 會先啟動 Postgres 與 Mailpit，再同時開網站、worker（出題、評分與寄信）和本機 Whisper（語音轉寫，沒安裝時略過），每行輸出前面標上來源。按 Ctrl-C 全部關閉，任何一個停掉時其餘也一起停。3000 port 已經有程式在用時會拒絕啟動，因為網站換 port 會和 `APP_URL` 對不上。也可以分開執行 `npm run dev` 與 `npm run worker`。

驗證信與通知信會寄到 Mailpit：http://localhost:8025，不會寄到真正的信箱。AI 金鑰在登入後台後，到「系統設定 → AI 服務」填入；存檔前要先按「測試」，全部通過才能儲存。

### 語音作答

語音轉文字要另外接一個相容 OpenAI 的轉寫服務（Anthropic 沒有語音轉寫）。「語音轉寫」路由沒有步驟時，作答頁不會出現錄音按鈕。建議本機的 Whisper 放第一步，OpenAI 放第二步當備援。

本機 Whisper（macOS，用 whisper.cpp）：

```sh
brew install whisper-cpp ffmpeg
mkdir -p ~/whisper-models/public/v1
curl -L -o ~/whisper-models/ggml-large-v3-turbo-q5_0.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin   # 約 550 MB
# 後台「測試連線」會讀 /v1/models，whisper.cpp 沒有這個端點，用靜態檔補上
echo '{"object":"list","data":[{"id":"whisper-large-v3-turbo","object":"model"}]}' > ~/whisper-models/public/v1/models

whisper-server -m ~/whisper-models/ggml-large-v3-turbo-q5_0.bin \
  --host 127.0.0.1 --port 8178 --inference-path /v1/audio/transcriptions \
  --convert --public ~/whisper-models/public -l zh -t 4
```

`--convert` 讓伺服器用 ffmpeg 把瀏覽器錄的 webm 轉成 wav。裝好之後 `npm run dev:all` 會自動用這組參數啟動它；模型放在別的資料夾時，設定環境變數 `WHISPER_DIR`。

接著到後台「系統設定 → AI 服務」：

1. 新增連線：網址 `http://127.0.0.1:8178/v1`，勾「這是校內伺服器」，不勾「需要金鑰」。
2. 「語音轉寫」路由新增步驟：選這個連線，模型填 `whisper-large-v3-turbo`，逾時 60 秒。
3. 要 OpenAI 備援時，在「語音轉寫」按「加入 OpenAI 雲端備援」，會帶入 OpenAI 連線、`gpt-4o-mini-transcribe` 與每分鐘 US$0.003，再貼上 OpenAI 金鑰。
4. 按「測試」，全部通過後儲存。

8 秒的中文語音在 M 系列 Mac 上約 3 秒轉完。轉寫請求會帶一句繁體中文的提示，轉出來的字是繁體，中文後面的半形標點會換成全形。

## 測試

```sh
npm run lint
npm run typecheck
npm test            # Vitest，連到 mockmate_test 資料庫
npm run test:e2e    # Playwright，會自己建置並在 3100 port 啟動伺服器與 worker
```

測試一律使用名稱以 `_test` 結尾的資料庫，不會動到開發資料。單元測試與 e2e 共用同一個測試資料庫和 Mailpit，不要同時在兩個資料夾跑。測試開始時會清空 Mailpit，正在等驗證信或重設密碼信時先別跑。

CI（`.github/workflows/ci.yml`）在每次推到 main 與每個 PR 時跑完上面全部檢查。

## 壓力測試

`npm run load-test -- --students N` 會讓 N 位測試學生同時按「開始面試」，逐題答完 10 題後送出，等到評分完成，最後列出等待時間與 AI 費用。測試學生跑完會自動匿名化，加 `--keep` 可保留。會呼叫真實 AI、產生費用，跑之前先確認預算。

2026-12-11 在開發機上的實測結果（一個 web、一個 worker，Postgres 17；出題用 Sonnet 5.5，評分用 Opus 5.5）：

| 同時人數 | 評分完成                | 題目出現：中位數／最長 | 送出到評分完成：中位數／最長 | 每場費用 |
| -------- | ----------------------- | ---------------------- | ---------------------------- | -------- |
| 5        | 5/5                     | 10.8 秒／10.8 秒       | 30.6 秒／34.6 秒             | US$0.077 |
| 20       | 20/20                   | 12.4 秒／20.5 秒       | 38.4 秒／56.7 秒             | US$0.076 |
| 50       | 50/50（1 場改用備用題） | 26.6 秒／44.8 秒       | 73.0 秒／113.9 秒            | US$0.077 |

- 單次 AI 呼叫的時間不隨人數增加：出題 8–10 秒、評分約 30 秒。50 人時沒有逾時、錯誤或被服務商限速。
- 上表 50 人的等待變長，是因為當時 worker 同時只處理 10 場出題、10 場評分，其他人要排隊。之後已把同時處理數提高到 50 場，並改成有新工作就立刻喚醒 worker、網頁每 1 秒查詢一次。用模擬 10 秒延遲的假 AI 跑 50 人，題目出現的最長等待從 51.8 秒降到 11.1 秒，系統本身的額外等待不到 1 秒。調整後還沒有用真實 AI 重測。
- 用假 AI 跑 100 人全部完成，網站與資料庫不是瓶頸。
- 每場約 US$0.077，所以「每場面試的預估費用」預設是 0.08。月預算 50 美元約可支撐 650 場。

完整數據與觀察見 [測試報告 §5](docs/test-report.md)。

## 部署

正式環境用 `compose.yaml`：Caddy（HTTPS）、web、worker、migrate、Postgres 17。推送 `v*` 標籤時，`.github/workflows/release.yml` 會建置 linux/amd64 映像檔並推到 ghcr.io，伺服器只需要拉取映像檔。

資料庫結構的更新不用手動執行：`docker compose up -d` 時，`migrate` 服務會先套用新的 migration，成功後才啟動 web 與 worker；失敗時網站不會上線，用 `docker compose logs migrate` 看原因。更新前先在後台「系統狀態」手動備份一次。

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

| 文件                                           | 內容                           |
| ---------------------------------------------- | ------------------------------ |
| [docs/README.md](docs/README.md)               | 文件索引與建議閱讀順序         |
| [PRD](docs/01-PRD.md)                          | 功能需求                       |
| [TRD](docs/02-TRD.md)                          | 技術架構、AI 呼叫層、API       |
| [管理員操作手冊](docs/admin-manual.md)         | 後台每個功能與設定欄位         |
| [工程師維運手冊](docs/runbooks/operations.md)  | 部署、更新、備份還原、疑難排解 |
| [Windows 試用](docs/runbooks/windows-trial.md) | 不用 Docker 的小規模試用       |
| [測試報告](docs/test-report.md)                | 測試結果、權限矩陣、注入測試集 |

規格以 `docs/` 為準。
