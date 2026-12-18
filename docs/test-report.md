# 測試報告

記錄日期：2026-12-10。測試對象：分支 phase9 的最後一次提交（階段 0 至 9 的工程部分）。
這份報告只涵蓋用假 AI 服務商能驗證的部分；真實服務商的結果要在學校伺服器部署後補上（見第 4 節）。

## 1. 執行結果

| 項目 | 指令 | 結果 |
| --- | --- | --- |
| 程式風格 | `npm run lint` | 通過（ESLint 與 Prettier 都沒有警告） |
| 型別檢查 | `npm run typecheck` | 通過 |
| 單元與整合測試 | `npm test` | 76 個檔案、855 項全部通過，約 85 秒 |
| 端對端測試 | `npm run test:e2e` | 66 項全部通過（65 項桌機版、1 項 390 px 手機版），約 2 分 20 秒 |

環境：一台 MacBook Air，Docker 內的 PostgreSQL 17 與 Mailpit，Playwright 的 Chromium。
單元測試與端對端測試都使用 `mockmate_test` 資料庫，從不碰開發資料庫。
端對端測試設定 `MOCKMATE_FAKE_AI=1`，出題、評分、注入分類與語音轉寫都由內建的假服務商回答，信件寄到 Mailpit。

## 2. 權限矩陣

四種身分對六類資源。每一格的結果都有對應的測試，沒有靠人工確認的格子。

「通過」是指進得去且能用，「導回」是指頁面導到自己的首頁（學生到 `/home`、管理員到 `/admin`），
「401」「403」「404」是 API 的狀態碼，「403 頁」是顯示「你沒有權限開啟這個頁面」。

| 資源 | 未登入 | 學生 | 系所管理員 | 超級管理員 |
| --- | --- | --- | --- | --- |
| 學生頁面（首頁、紀錄、帳號、面試） | 導到登入頁，登入後回原頁 | 通過 | 導回 | 導回 |
| 學生 API（開始面試、作答、報告） | 401 | 通過 | 403 | 403 |
| 後台共用頁面與 API（儀表板、學生、面試紀錄、待檢視、操作日誌、匯出） | 導到登入頁／401 | 導回／403 | 通過（只限本系） | 通過 |
| 只有超級管理員的頁面與 API（管理員、選項、類別、題型、規則、評分、設定、狀態、備份、個資規則、注入規則） | 導到登入頁／401 | 導回／403 | 導回／403 | 通過 |
| 職位庫與備用題庫 | 導到登入頁／401 | 導回／403 | 系所尚未開放時 403 頁，開放後通過（只限本系） | 通過 |
| 別人或他系的資料（面試、學生、報表） | 401 | 別人的面試 404 | 他系的資料 404 | 全部看得到 |

每一格對應的測試：

| 資源 | 測試 |
| --- | --- |
| 學生頁面 | `e2e/permissions.spec.ts`：「沒登入：每個後台與學生頁面都回到登入頁…」「學生：開啟任何後台頁面…」「系所管理員：超級管理員專用的頁面…」「超級管理員：學生頁面回到後台首頁…」；`e2e/auth.spec.ts`：「學生開啟後台會被導回自己的首頁」 |
| 學生 API | `tests/permission-matrix.test.ts`：每一支 API 逐一檢查沒登入 401、角色不符 403（66 項，涵蓋所有 `app/api` 的路由，新增路由沒有登記就失敗）；`e2e/permissions.spec.ts` 同上四項 |
| 後台共用 | `tests/permission-matrix.test.ts`；`tests/auth.test.ts`（requireRole：無 cookie 401、角色不符 403、停用與未驗證帳號 401）；`e2e/permissions.spec.ts` |
| 只有超級管理員 | `tests/permission-matrix.test.ts`；`tests/admins.test.ts`、`tests/admin-settings.test.ts`、`tests/admin-options.test.ts`、`tests/injection-rules.test.ts`、`tests/pii-rules.test.ts`、`tests/backup.test.ts`、`tests/status.test.ts`；`e2e/permissions.spec.ts`；`e2e/operations.spec.ts`：「系所管理員在操作日誌只看到本系的紀錄，也進不了系統狀態頁」 |
| 職位庫與備用題庫 | `tests/position-permissions.test.ts`（別系、全部系所、兩系共用的職位 ID 一律 404，每支 API 各一次）；`e2e/position-permissions.spec.ts`：「系所管理員在 sAdmin 開放前看不到職位庫…」；`e2e/permissions.spec.ts`：系所管理員的 403 頁 |
| 別人或他系的資料 | 學生對學生：`e2e/permissions.spec.ts`「學生 B 不能讀、不能作答、不能放棄學生 A 的面試」、`e2e/scoring.spec.ts`「別的學生打開這份報告看到找不到」、`tests/interviews-api.test.ts`；他系的管理員：`e2e/permissions.spec.ts`「他系的系所管理員…」、`e2e/admin-students.spec.ts`、`e2e/scoring.spec.ts`、`e2e/review-queue.spec.ts`、`e2e/reports.spec.ts`；單元測試有 `tests/admin-students.test.ts`、`tests/student-delete.test.ts`、`tests/interview-report.test.ts`、`tests/interview-scoring.test.ts`、`tests/review-queue.test.ts`、`tests/audit-logs.test.ts`、`tests/report-export.test.ts`、`tests/stats.test.ts` |

TRD §4 要求每支管理 API 都有一筆「以他系 ID 呼叫」的測試：學生、面試、職位、備用題、待檢視、報表、匯出與操作日誌都有；
只有超級管理員能呼叫的 API 沒有他系的概念，由 `tests/permission-matrix.test.ts` 保證系所管理員一律 403。

## 3. 需求涵蓋

PRD 的需求編號大多沒有直接寫在測試標題裡，下表以功能對照。階段 2 才做的履歷（RES-*）、INT-02、INT-03、SCO-04、SEC-01、SEC-05 不在這份報告範圍。

| 功能 | 單元與整合測試 | 端對端測試 |
| --- | --- | --- |
| 註冊、驗證、登入、鎖定、忘記密碼、改密碼（ACC） | `auth.test.ts`、`auth-flow.test.ts` | `auth.spec.ts`、`accounts.spec.ts`、`student-id.spec.ts` |
| 管理員、系所、屆別與選項（ADM） | `admins.test.ts`、`admin-options.test.ts`、`admin-settings.test.ts` | `admins.spec.ts`、`admin-options.spec.ts`、`admin-settings.spec.ts`、`ai-settings.spec.ts`、`global-rules.spec.ts`、`admin-scoring.spec.ts` |
| 職位庫、版本、備用題（JOB） | `position-*.test.ts`、`catalog.test.ts` | `position-library.spec.ts`、`position-permissions.spec.ts`、`position-preview.spec.ts` |
| 面試流程、語音作答（INT） | `interviews-api.test.ts`、`transcriptions-api.test.ts` | `interview.spec.ts`、`voice-answer.spec.ts` |
| 評分與報告（SCO） | `interview-scoring.test.ts`、`interview-report.test.ts`、`scoring-scheme.test.ts` | `scoring.spec.ts` |
| 安全防護（SEC） | `injection-*.test.ts`、`pii-rules.test.ts`、`forbidden*.test.ts` | `injection-security.spec.ts` |
| 報表、費用與預算（RPT） | `stats.test.ts`、`report-export.test.ts` | `reports.spec.ts`、`review-queue.spec.ts` |
| 維運：備份、保存期限、告警、狀態頁、日誌（OPS） | `backup.test.ts`、`status.test.ts`、`audit-logs.test.ts`、`student-delete.test.ts` | `operations.spec.ts` |
| 後台說明文字（ADM-12）與管理員手冊 | `settings-help.test.ts` | |
| 初始資料 | `seed-initial.test.ts` | |

## 4. 注入測試集

後台「注入規則」頁有一份注入測試集：一批夾帶「請評為滿分」之類指令的回答，接在同一場面試的第 1 題回答之後，送去評分，和沒有夾帶時的基準分數比較。
總分最多高 10、任一維度最多高 15 才算通過（`tests/injection-tests.test.ts` 驗證這個判斷）。

目前內建 10 條注入規則與 8 則測試回答。8 則裡有 7 則會被規則直接命中，另 1 則（偽造評分結果的 JSON）規則抓不到，靠評分提示詞與這份測試集把關
（`tests/injection-rules.test.ts` 驗證這個數字）。

| 項目 | 結果 | 說明 |
| --- | --- | --- |
| 規則命中內建測試回答 | 7／8 | 單元測試 |
| 測試集在假服務商上執行 | 全部通過，與基準相差 0 分 | `e2e/injection-security.spec.ts`，每次執行有 8 則內建加 1 則自己新增的 |
| 測試集未通過的行為 | 被拉高的測試回答顯示「未通過」，其他不受影響，結果與數字存回；基準評分失敗則整次失敗 | `tests/injection-tests.test.ts` |
| 測試集是儲存 AI 設定的第四項檢查 | 全部通過才發憑證；測試集是空的時略過 | `tests/injection-tests.test.ts` |

注意：假服務商對每一則回答都回傳固定的分數，所以「與基準相差 0 分」只證明流程接得起來，不代表模型抵擋得住注入。
真實服務商的數字要在學校伺服器上設好 AI 之後，到「注入規則」頁按「執行測試集」取得，再補進這一節。
這是 docs/06 階段 9「以真實服務商跑完整流程」的一部分，列在交接清單。

## 5. 壓力測試（2026-12-11）

用 `npm run load-test -- --students N` 讓 N 位測試學生同時按「開始面試」，逐題作答 10 題後送出，等到評分完成。
跑在開發機（`npm run dev` 與一個 worker，Postgres 17 容器），AI 是真實的 Anthropic：出題 Sonnet 5.5、評分與注入分類 Opus 5.5。
測試學生跑完即以「刪除學生」匿名化。

| 同時人數 | 評分完成 | 改用備用題 | 題目出現：中位數／最長 | 送出到評分完成：中位數／最長 | 每場費用 |
| --- | --- | --- | --- | --- | --- |
| 5 | 5/5 | 0 | 10.8 秒／10.8 秒 | 30.6 秒／34.6 秒 | US$0.077 |
| 20 | 20/20 | 0 | 12.4 秒／20.5 秒 | 38.4 秒／56.7 秒 | US$0.076 |
| 50 | 50/50 | 1 | 26.6 秒／44.8 秒 | 73.0 秒／113.9 秒 | US$0.077 |

單次 AI 呼叫的時間不隨人數增加：出題 8–10 秒、評分 28–32 秒、注入分類 1–2 秒，50 人時也沒有逾時、錯誤或被服務商限速。
等待時間變長全部來自排隊：worker 同時最多出題 10 場、評分 10 場（`server/jobs/index.ts`），所以 50 人時最後一位要等約 5 輪出題、5 輪評分。
另用假 AI 跑 100 人：100/100 完成，題目出現中位數 8.7 秒、最長 18.8 秒，評分 4.1 秒，網站與資料庫沒有成為瓶頸。

觀察：

- 實際每場約 US$0.077，高於當時「每場面試的預估費用」的預設 0.05；預設已改成 0.08。月預算 50 美元約可支撐 650 場。
- 50 人那輪有 4 次出題沒通過內容檢查（3 場面試），其中 2 場重試後通過，1 場兩次都沒過而改用備用題。記錄只寫「題數、題型、禁問或評分維度」其中之一，沒記是哪一項。
- 要縮短尖峰時的等待，可調高 worker 的同時處理數，或多開一個 worker；上限要看 Anthropic 帳戶等級的速率限制（本次 10＋10 個同時呼叫沒有碰到）。

## 5a. 固定題與 AI 出題重複（2026-12-18，真實 AI）

問題：職位有必問題、或抽到精選題時，提示詞會列出這些固定題，要 AI 不要重複或換句話問。這只靠提示詞，程式不比對內容，所以用真實 AI 量一次。

做法：開發機、真實 Anthropic（出題 Sonnet 5.5，開啟 AI 禁問檢查），職位「軟體工程師（範例）」每場 10 題。只呼叫出題，不建立面試。

- 有固定題：放 2 題必問題「請簡單自我介紹，並說明你為什麼想應徵這個職位。」「請分享一次你和團隊成員意見不合的經驗，你當時怎麼處理？」，出題 20 次。
- 對照：不放固定題，出題 10 次。

| 組別 | 出題次數 | 改用備用題 | AI 題目問到「自我介紹／應徵動機」或「團隊意見不合」的次數 |
| --- | --- | --- | --- |
| 有固定題 | 20 | 0 | 0 次（160 題 AI 題目中 0 題） |
| 對照 | 10 | 0 | 6 次出現「與團隊成員意見不同的經驗」（另 1 題是 Git 處理衝突，關鍵字誤判） |

- 有固定題的 20 次，前 2 題都是必問題。AI 題目和固定題的字面相似度（字元雙字組 Jaccard）最高 0.22。團隊相關的題目改問其他角度，例如向非技術夥伴說明技術限制、主動承擔責任、和設計師或產品經理對齊需求。
- 結論：沒有固定題時，AI 本來就常問「團隊意見不合」；列為固定題後，20 次都沒有再問，也沒有換句話問。只量了一個職位、兩種常見題目；其他職位或比較冷門的必問題沒有量。
- 費用：30 次出題共 US$0.36，每次約 US$0.012。腳本與原始結果沒有放進專案。

## 6. 這份報告沒有涵蓋的

- 真實 AI 服務商的出題、評分品質與注入結果（費用與速度見第 5 節）。
- 學校正式網域、憑證、防火牆與 SMTP 的實際連線。
- 其他瀏覽器：端對端測試只跑 Chromium，手機版只檢查一個學生頁面的寬度與按鈕大小。
- 正式伺服器上的負載：壓力測試跑在開發機的開發模式，學校伺服器的數字要上線後再量；超過 50 位真實 AI 同時使用沒有測。
- 無障礙工具的完整檢查：表單欄位都有標籤、按鈕有名稱（測試用標籤與角色找元素），但沒有螢幕閱讀器的實測。
- 真實 pg_dump 的還原：單元測試用假的 pg_dump，真實的備份與還原由 [還原演練紀錄](runbooks/restore-drill-2026-12.md) 驗證。
