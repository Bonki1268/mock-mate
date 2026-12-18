# Backend Schema：資料怎麼存

資料庫使用 PostgreSQL，共 30 張資料表，分成五組：帳號、職位庫、面試與評分、設定與安全、紀錄與維運。

共通規則：

- 主鍵一律為 `id`（uuid）；每張表都有 `created_at` 與 `updated_at`（timestamptz），下方不再列出。
- 需要保留歷史的資料只停用、不刪除，以 `is_active` 或 `status` 表示。
- 版本類資料表只新增、不修改；還原等於以舊版內容新增一版。

## 1. 登入流程

密碼與各種 token 都只存雜湊值，資料庫外洩時無法直接拿來登入。

1. 註冊：檢查信箱網域後建立 `users`，`email_verified_at` 為空；建立 `email_tokens`（type = verify）並寄出驗證信。
2. 驗證：比對 token 雜湊，確認未過期且未使用，填入 `email_verified_at` 與 `used_at`。
3. 登入：確認帳號為啟用、已驗證、未鎖定，再以 argon2id 驗證密碼；成功後建立 `sessions` 並寫入 httpOnly cookie。
4. 登入失敗：累加 `failed_login_count`；連續 5 次失敗鎖定 15 分鐘，寫入 `locked_until`。
5. 每次請求：以 cookie 的 token 查 `sessions`，取得使用者的角色與系所。
6. 登出：刪除該筆 session。帳號被停用或重設密碼時，刪除該使用者的所有 session。
7. 忘記密碼：不論信箱是否存在都顯示相同訊息；存在時建立 `email_tokens`（type = reset）並寄信，設定新密碼後該 token 失效。

## 2. 關聯圖

```mermaid
erDiagram
    departments ||--o{ users : "所屬"
    users ||--o{ interviews : "參加"
    interviews ||--o{ interview_questions : "包含"
    interview_questions ||--|| answers : "對應"
    interviews ||--o{ interview_scores : "得分"
    position_categories ||--o{ positions : "分類"
    question_types ||--o{ fallback_questions : "題型"
    question_types ||--o{ interview_questions : "題型"
    positions ||--o{ position_versions : "版本"
    position_versions ||--o{ interviews : "綁定"
    scoring_sets ||--o{ scoring_schemes : "版本"
    scoring_sets ||--o{ position_categories : "指定"
    scoring_sets ||--o{ position_versions : "自訂"
    scoring_schemes ||--o{ scoring_dimensions : "包含"
    scoring_schemes ||--o{ interviews : "綁定"
    scoring_dimensions ||--o{ interview_scores : "維度"
    global_rule_versions ||--o{ interviews : "綁定"
```

每場面試綁定當時的職位版本、全域規則版本與評分版本，事後修改設定不會改變舊紀錄。

## 3. 帳號（5 張）

### users

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| email | text，唯一 | 學校信箱 |
| password\_hash | text | argon2id 雜湊 |
| role | enum | student、dept\_admin、super\_admin |
| department\_id | uuid，可空 | 所屬系所；super\_admin 為空 |
| cohort\_id | uuid，可空 | 畢業屆別；只有學生填寫 |
| status | enum | active、disabled |
| email\_verified\_at | timestamptz，可空 | 信箱驗證時間 |
| consent\_at | timestamptz，可空 | 同意個資說明的時間（ACC-10） |
| failed\_login\_count | int | 連續登入失敗次數 |
| locked\_until | timestamptz，可空 | 鎖定到期時間 |
| last\_login\_at | timestamptz，可空 | 最後一次成功登入；從沒登入過為空。保存期限判斷閒置學生看這個欄位，因為登出、重設密碼與停用都會刪掉 session（OPS-01） |

### sessions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| user\_id | uuid | 對應 users |
| token\_hash | text，唯一 | session token 的雜湊 |
| expires\_at | timestamptz | 到期時間 |
| last\_seen\_at | timestamptz | 最近一次使用 |

### email\_tokens

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| user\_id | uuid | 對應 users |
| type | enum | verify、reset |
| token\_hash | text，唯一 | 連結中 token 的雜湊 |
| expires\_at | timestamptz | 到期時間，依後台設定 |
| used\_at | timestamptz，可空 | 使用時間；有值即失效 |

### departments

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| name | text | 系所名稱 |
| is\_active | boolean | 停用後不出現在註冊選單 |
| allow\_position\_edit | boolean，預設 false | 是否開放該系管理員維護職位與備用題庫（JOB-07） |
| student\_id\_code | text，可空，唯一 | 學號裡代表這個系所的代碼，例如 05；由 sAdmin 填寫，註冊時用來判斷系所（ACC-03） |

### cohorts

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| label | text | 畢業屆別，例如 115 級 |
| is\_active | boolean | 停用後不出現在註冊選單（ADM-07） |
| student\_id\_code | text，可空，唯一 | 學號裡代表這個屆別入學年度的代碼，例如 113；對應哪一屆由 sAdmin 決定，註冊時用來判斷畢業屆別（ACC-03） |

## 4. 職位庫（8 張）

### position\_categories

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| name | text | 類別名稱 |
| is\_active | boolean | 是否啟用 |
| default\_type\_ratio | jsonb，可空 | 預設題型比例，形狀同 `position_versions.type_ratio`；沿用類別的職位版本用它出題 |
| featured\_per\_interview | int，預設 0 | 每場從這個類別的精選題庫隨機抽幾題（JOB-09） |
| scoring\_set\_id | uuid，可空 | 這個類別用的評分設定；空值代表沿用全站預設（SCO-10）。外鍵 RESTRICT |

### question\_types

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| name | text，唯一 | 題型名稱，例如技術、行為、情境（JOB-08） |
| description | text，可空 | 給 AI 的題型說明 |
| is\_active | boolean | 停用後不能用於新的職位版本與備用題目；舊資料照常顯示 |
| sort\_order | int | 顯示順序 |

### positions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| category\_id | uuid | 所屬類別 |
| status | enum，預設 disabled | active、disabled（JOB-04） |
| current\_version\_id | uuid | 目前生效的版本 |
| all\_departments | boolean | 是否適用全部系所 |
| owner\_department\_id | uuid，可空 | 由系所管理員建立時填入，用於權限判斷 |
| created\_by | uuid | 建立者 |

### position\_versions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| position\_id | uuid | 對應 positions |
| version\_no | int | 版本序號 |
| name | text | 職位名稱 |
| description | text | 職缺描述 |
| question\_count | int | 題數 |
| type\_ratio | jsonb，可空 | 題型比例，鍵為 `question_types.id`，合計 100；寫入時檢查每個鍵都是啟用中的題型。空值代表沿用類別的 `default_type_ratio`，此時類別必須已設定預設比例 |
| difficulty | enum | easy、medium、hard |
| featured\_per\_interview | int，可空 | 每場抽幾題精選題；空值代表沿用類別的設定 |
| must\_ask | jsonb，預設 `[]` | 必問題，每項為 `{ questionTypeId, content }`，依順序排在每場最前面（JOB-10） |
| scoring\_set\_id | uuid，可空 | 職位自訂的評分設定；空值代表沿用類別（SCO-10）。外鍵 RESTRICT |
| scoring\_focus | jsonb | 評分重點（字串陣列） |
| department\_ids | jsonb | 該版本當時的適用系所 |
| created\_by | uuid | 儲存者 |

### position\_departments

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| position\_id | uuid | 與 department\_id 組成複合主鍵 |
| department\_id | uuid | 目前適用的系所，供學生端查詢 |

### global\_rule\_versions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| version\_no | int | 版本序號 |
| banned\_topics | jsonb | 禁問清單，每項為 `{ name, keywords[] }`，keywords 含同義詞（JOB-02、SEC-08） |
| tone | text | 語氣設定 |
| is\_current | boolean | 是否為目前版本 |
| created\_by | uuid | 儲存者 |

### fallback\_questions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| category\_id | uuid | 所屬職位類別 |
| question\_type\_id | uuid | 對應 question\_types |
| difficulty | enum | easy、medium、hard；抽題時優先同難度（INT-07） |
| content | text | 題目內容 |
| is\_active | boolean | 是否啟用 |
| owner\_department\_id | uuid，可空 | 由系所管理員建立時填入 |
| created\_by | uuid | 建立者 |

### featured\_questions

與 `fallback_questions` 同形：`category_id`、`question_type_id`、`difficulty`、`content`、`is_active`、`owner_department_id`、`created_by`。每場依類別或職位的「每場抽幾題」隨機抽出（JOB-09）。

## 5. 面試與評分（7 張）

### interviews

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| student\_id | uuid，可空 | 對應 users；學生資料刪除或到期匿名化後為空 |
| archived\_department\_id | uuid，可空 | 匿名化時寫入當時的系所，供統計使用 |
| archived\_cohort\_id | uuid，可空 | 匿名化時寫入當時的屆別，供統計依屆別篩選 |
| position\_version\_id | uuid | 當時的職位版本（JOB-05） |
| type\_ratio\_used | jsonb | 開始時實際用的題型比例（版本自訂的或類別的預設比例）；出題用它，之後改類別比例不影響這一場 |
| global\_rule\_version\_id | uuid | 當時的全域規則版本 |
| scoring\_scheme\_id | uuid | 當時的評分版本（SCO-01） |
| status | enum | generating、in\_progress、scoring、scored、score\_failed、abandoned、system\_failed（不計次數，INT-09） |
| counts\_toward\_limit | boolean | 是否計入學生次數；開始時為 true，system\_failed 時改為 false（INT-11） |
| estimated\_cost | numeric | 開始時佔用的預估費用，用於並發時的預算檢查 |
| used\_fallback | boolean | 是否使用備用題目（INT-07） |
| prompt\_text | text | 出題提示詞全文（INT-06） |
| model\_name | text | 出題使用的模型 |
| scoring\_prompt\_text | text，可空 | 評分提示詞全文（INT-06） |
| scoring\_model\_name | text，可空 | 評分使用的模型 |
| scoring\_round | int | 預設 0；每次進入 scoring 加一。評分工作帶著當時的輪次，寫入分數與標為評分失敗都要求輪次相符，所以前一輪遺留的工作不會影響重新評分的面試 |
| started\_at | timestamptz | 開始時間 |
| generation\_started\_at | timestamptz，可空 | 出題工作開始處理的時間；還在佇列排隊時為空。掃描工作的出題逾時從這裡起算 |
| finished\_at | timestamptz，可空 | 完成時間；為空表示未完整完成（INT-09） |
| total\_score | numeric，可空 | 程式計算的加權總分 |
| feedback\_summary | text，可空 | 整體改進建議 |
| flag\_reasons | jsonb | 標記原因：陣列，每筆 `{ kind, detail }`，kind 是 injection\_rule、injection\_model、short\_answer\_high\_score、far\_from\_position\_mean（TRD 階段 6 細節） |
| review\_status | enum | none、pending、reviewed（SCO-08） |
| review\_note | text，可空 | 管理員備註 |
| reviewed\_by | uuid，可空 | 檢視者 |
| excluded\_from\_stats | boolean | 是否排除在統計之外 |
| rating | smallint，可空 | 報告實用度 1 至 5（SCO-07） |
| rating\_comment | text，可空 | 評價意見 |
| resume\_version\_id | uuid，可空 | 第二階段預留 |

### interview\_questions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| interview\_id | uuid | 對應 interviews |
| seq | int | 題號 |
| question\_type\_id | uuid | 對應 question\_types |
| content | text | 題目內容 |
| source | enum | generated、fallback；followup 為第二階段預留 |
| shown\_at | timestamptz，可空 | 第一次顯示給學生的時間；截止時間由此加上回答時間上限計算（INT-08） |

### answers

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| question\_id | uuid，唯一 | 一題一筆回答 |
| raw\_text | text | 原始回答；作答中為暫存草稿，截止後不再更新 |
| masked\_text | text | 遮蔽個資後送給 AI 的版本（INT-04） |
| auto\_submitted | boolean | 是否因時間到自動送出 |
| injection\_risk | numeric，可空 | 注入風險分數（SEC-03） |
| feedback | text，可空 | 該題的 AI 回饋 |
| draft\_saved\_at | timestamptz，可空 | 最近一次暫存時間 |
| submitted\_at | timestamptz，可空 | 送出時間；為空表示尚未送出 |

### interview\_scores

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| interview\_id | uuid | 對應 interviews |
| dimension\_id | uuid | 對應 scoring\_dimensions |
| score | numeric | 該維度分數 |
| comment | text，可空 | 該維度評語 |
| source | enum | ai；human 為第二階段人工複評預留 |

### scoring\_sets

一套評分設定（SCO-10），版本放在 `scoring_schemes`。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| name | text，唯一 | 名稱，例如「通用」「技術職」 |
| is\_default | boolean | 是否為全站預設；部分唯一索引保證只有一套 |
| is\_active | boolean | 是否啟用；全站預設與被指定中的不能停用（程式檢查） |
| created\_by | uuid | 建立者 |

### scoring\_schemes

一套評分設定的一個版本。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| set\_id | uuid | 對應 scoring\_sets |
| version\_no | int | 這套裡的版本序號；`(set_id, version_no)` 唯一 |
| is\_current | boolean | 是否為這套的目前版本 |
| created\_by | uuid | 儲存者 |

### scoring\_dimensions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| scheme\_id | uuid | 對應 scoring\_schemes |
| name | text | 維度名稱 |
| description | text | 給 AI 的評分說明 |
| weight | numeric | 權重；同一版本合計 100 |
| sort\_order | int | 顯示順序 |

## 6. 設定與安全（5 張）

### settings

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| key | text，主鍵 | 設定名稱 |
| value | jsonb | 設定值；機密值以 AES-256-GCM 加密後存放 |
| is\_secret | boolean | 是否為機密，API 只回傳末四碼 |
| updated\_by | uuid | 最後修改者 |

設定鍵一覽：

| 分頁 | 設定鍵 |
| --- | --- |
| 一般 | allowed\_email\_domains、student\_id\_pattern（學號格式；具名群組 year、dept 標出入學年度與系所代碼的位置，ACC-03）、token\_ttl\_minutes、interview\_limit\_per\_student（全期累計）、interview\_resume\_hours（續答期限，INT-12）、answer\_time\_limit\_seconds、voice\_max\_seconds（單次錄音上限，INT-13）、answer\_max\_chars、score\_anomaly\_min\_chars、score\_anomaly\_gap、score\_anomaly\_min\_samples |
| AI 服務 | ai\_config（連線、各用途路由與逾時、單價：文字模型為每百萬 token 輸入／輸出單價，語音轉寫模型為每分鐘單價，見 TRD §6）、ai\_api\_keys（機密，依連線 id 存放）、banned\_check\_with\_model |
| 信件 | smtp\_host、smtp\_port、smtp\_user、smtp\_password（機密）、mail\_from、mail\_templates |
| 費用 | monthly\_budget、interview\_estimated\_cost（每場面試預留的預估費用，美元，預設 0.08）、budget\_alert\_ratio |
| 資料保存 | retention\_days、backup\_keep\_count、backup\_offsite\_endpoint、backup\_offsite\_bucket、backup\_offsite\_access\_key、backup\_offsite\_secret\_key（機密） |

AI 服務分頁的設定只有在 ADM-02 的四項測試都通過後才能寫入。

### setting\_versions

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| snapshot | jsonb | 修改當下的全部設定，不含機密值（ADM-06） |
| created\_by | uuid | 修改者 |

### injection\_rules

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| name | text | 規則名稱 |
| is\_builtin | boolean | 內建規則可以停用與修改，不能刪除 |
| pattern | text | 關鍵字或正規表示式 |
| kind | enum | keyword、regex |
| is\_active | boolean | 是否啟用（ADM-04） |

### injection\_test\_cases

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| content | text | 含注入語句的測試回答 |
| note | text，可空 | 這筆測試要驗證什麼 |
| last\_result | jsonb，可空 | 最近一次執行結果（SEC-11） |
| last\_run\_at | timestamptz，可空 | 最近一次執行時間 |

### pii\_rules

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| name | text | 規則名稱，例如學號 |
| pattern | text | 正規表示式 |
| replacement | text | 遮蔽後的替代文字 |
| is\_builtin | boolean | 內建規則（電話、Email、身分證字號）不可刪除 |
| is\_active | boolean | 是否啟用（ADM-05） |

## 7. 紀錄與維運（5 張）

### ai\_call\_logs

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| purpose | enum | question、scoring、classify、preview、injection\_test、transcribe |
| interview\_id | uuid，可空 | 相關的面試 |
| provider | text | 服務商 |
| connection\_id | text | 使用的連線 id |
| is\_local | boolean | 是否為校內本地端模型 |
| step\_index | smallint | 路由中的第幾步（從 1 開始）；大於 1 表示前一步處理不來 |
| model | text | 模型 |
| input\_tokens | int | 輸入用量 |
| output\_tokens | int | 輸出用量 |
| audio\_seconds | numeric，可空 | 語音轉寫的音檔秒數；費用依每分鐘單價計算（INT-13） |
| cost | numeric | 依當時單價計算的金額 |
| latency\_ms | int | 回應時間 |
| status | enum | ok、timeout、error、invalid、busy、too\_long（TRD §6） |
| error\_message | text，可空 | 失敗原因 |

### ai\_routed\_calls

每次路由呼叫（依序試過各步驟之後）的最終結果一筆；一次呼叫可能寫好幾筆 `ai_call_logs`。AI 連續失敗通知（ADM-09）看這張表。管理員的預覽與注入測試、以及預算擋下而一步都沒呼叫的不記。

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| purpose | enum | 和 `ai_call_logs.purpose` 相同 |
| ok | boolean | 有一步成功就是 true |

### audit\_logs

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| actor\_id | uuid，可空 | 操作者；系統自己做的事（評分時標記待檢視）為空 |
| action | text | 動作，例如 position.update |
| target\_type | text | 對象類型 |
| target\_id | uuid，可空 | 對象 |
| department\_id | uuid，可空 | 相關系所，供系所管理員篩選 |
| before | jsonb，可空 | 修改前的值 |
| after | jsonb，可空 | 修改後的值 |
| ip | text | 來源 IP |

### backups

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| type | enum | auto、manual |
| status | enum | running、ok、failed；本機與異地都成功才是 ok；`status = 'running'` 的列最多一筆（部分唯一索引） |
| offsite\_status | enum | pending、ok、failed、not\_configured（沒有設定異地備份，狀態頁顯示警告，不算失敗）（OPS-03） |
| file\_name | text | 備份檔名 |
| size\_bytes | bigint，可空 | 檔案大小 |
| started\_at | timestamptz | 開始時間 |
| finished\_at | timestamptz，可空 | 完成時間 |
| error\_message | text，可空 | 失敗原因 |
| local\_deleted\_at | timestamptz，可空 | 本機檔案已輪替刪除、但異地副本還在的時間；這時不能下載 |

### notifications

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| type | text | 通知類型：AI 連續失敗（`ai_failures`）、備份失敗（`backup_failed`）、預算警示（`budget_alert`）與預算用完（`budget_exceeded`）、空間不足（`storage_low`）（ADM-09） |
| dedupe\_key | text，唯一 | 避免同一事件重複寄信；預算通知是 `budget_alert:2026-12`、`budget_exceeded:2026-12`（種類:台北時間月份），備份失敗是 `backup_failed:<備份 id>`，空間不足是 `storage_low:<台北日期>`，AI 連續失敗是 `ai_failures:<時間>` |
| payload | jsonb | 通知內容 |
| sent\_at | timestamptz，可空 | 寄出時間 |

## 8. 索引與資料規則

| 資料表 | 索引 |
| --- | --- |
| users | email（唯一）；department\_id + role |
| interviews | student\_id + started\_at；review\_status；position\_version\_id；student\_id 在 status = generating 時唯一（部分唯一索引，防止重複開場） |
| fallback\_questions | category\_id + question\_type\_id + is\_active |
| global\_rule\_versions | is\_current 為 true 的列唯一（部分唯一索引，同一時間只有一個生效版本） |
| scoring\_schemes | 每套 is\_current 為 true 的列唯一（`(set_id)` 上的部分唯一索引，每套同一時間只有一個生效版本） |
| scoring\_sets | is\_default 為 true 的列唯一（部分唯一索引，只有一套全站預設） |
| ai\_call\_logs | created\_at + purpose |
| ai\_routed\_calls | created\_at |
| audit\_logs | department\_id + created\_at |

- 系所歸屬：面試不另存系所，一律由學生的 `department_id` 取得；修改學生系所後，歷史紀錄自動歸入新系所（ACC-08）。
- 月費用：由 `ai_call_logs.cost` 依月份與用途加總。
- 開始面試（INT-11）：在同一個交易中 `SELECT … FOR UPDATE` 鎖定該學生、再取得全站預算的諮詢鎖（不同學生的預算檢查才會一個接一個做），計算 `counts_toward_limit = true` 的場次，以及本月已用費用加上 generating、scoring 面試的 `estimated_cost`，都未超過上限才新增面試。
- 刪除與備份：刪除或匿名化只作用在資料庫，舊備份仍保有原資料，直到依 `backup_keep_count` 輪替刪除；ACC-10 的同意說明需寫明這段期間。
- 刪除學生資料（ACC-12）：刪除 `users`、`sessions`、`email_tokens`，清空該生的回答文字、回饋、評語、備註與提示詞；面試的分數保留，`student_id` 設為空並寫入 `archived_department_id` 與 `archived_cohort_id`。
- 保存期限（OPS-01）：worker 每日對超過期限的面試做同樣的匿名化處理。
- 匿名化時，該場面試 `interview.review` 操作日誌的 `before`、`after` 裡的 `reviewNote` 換成 `[已匿名化]`。
- 版本預設值：還沒有目前的全域規則或評分方案時，開始第一場面試的交易會把程式內建的預設值寫成第 1 版，`created_by` 填全零的 UUID（系統）。
- 第二階段預留：`interviews.resume_version_id`、`interview_questions.source` 的 followup、`interview_scores.source` 的 human。
