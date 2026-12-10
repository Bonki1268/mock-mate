# 還原演練紀錄（2026-12，開發機）

對應 PRD OPS-04 與實作計畫階段 9。這次演練在開發機上做：用應用程式自己的備份程式備份開發資料庫，還原到全新的演練資料庫，比對資料，再讓應用程式連到它啟動。演練完成後演練資料庫已刪除，`mockmate` 與 `mockmate_test` 沒有被還原、刪除或修改。

**學校伺服器的演練還沒做，首次部署後必須照 [維運手冊](operations.md) 的「從備份還原」再做一次，並把日期、花費時間與筆數補在本文件最後。**

## 環境

| 項目 | 內容 |
| --- | --- |
| 日期 | 2026-12-10 |
| 資料庫 | `compose.dev.yaml` 的 `postgres:17-alpine`（PostgreSQL 17.12），容器 `mockmate-dev-postgres-1` |
| 備份工具 | 容器內的 `pg_dump` 17.12 與 `pg_restore` 17.12（開發機沒有安裝） |
| 來源 | 開發資料庫 `mockmate`（42 張資料表，含 pg-boss 的 `pgboss` schema） |
| 演練資料庫 | `mockmate_restore_drill`（全新建立，演練後刪除） |
| 備份檔 | 242,552 bytes（236.9 KiB），pg_dump custom 格式 |

## 步驟與實際指令

所有指令都在專案根目錄執行，輸出與耗時是實際執行的結果。`$DRILL_DIR` 是放暫存檔的空資料夾。

### 1. 備份（和每日備份同一段程式）

每日備份由 worker 呼叫 `runDump`（`server/services/pg-dump.ts`），它把 `DATABASE_URL` 拆成 `pg_dump` 的參數、密碼放在 `PGPASSWORD`，再驗證輸出檔以 `PGDMP` 開頭。演練用 `scripts/backup-once.ts` 直接呼叫這個函式，所以走的是同一條路，只是不寫 `backups` 資料表也不輪替。開發機沒有 `pg_dump`，`PG_DUMP_COMMAND` 指到 `scripts/pg-dump-dev.sh`，由它透過 Postgres 容器執行 `pg_dump`（worker 在 e2e 測試裡也是這樣執行）。

```sh
PG_DUMP_COMMAND="sh scripts/pg-dump-dev.sh" BACKUP_DIR=$DRILL_DIR \
  npx tsx --env-file-if-exists=.env scripts/backup-once.ts $DRILL_DIR/mockmate-drill.dump
# 已備份到 .../mockmate-drill.dump（242552 bytes）　　耗時 0.7 秒
```

### 2. 還原到全新的資料庫並比對

`scripts/restore-drill-dev.sh` 做這幾件事：建立 `mockmate_restore_drill`，用容器內的 `pg_restore --no-owner --exit-on-error` 還原（備份檔從標準輸入送進去），再對來源與還原後的每張資料表算筆數與內容雜湊，最後刪掉演練資料庫。腳本拒絕任何不是 `mockmate_restore_` 開頭的資料庫名稱，所以不可能還原到 `mockmate` 或 `mockmate_test`。這次加了 `KEEP=1` 保留資料庫，好讓下一步啟動應用程式檢查。

```sh
TMPDIR=$DRILL_DIR KEEP=1 sh scripts/restore-drill-dev.sh $DRILL_DIR/mockmate-drill.dump
# pg_restore 輸出共 232 行，沒有錯誤
# pg_restore 花了 0 秒（不到 1 秒）　　整個腳本耗時 0.6 秒
# 每張資料表的筆數與內容雜湊都一致。
```

筆數與內容雜湊（雜湊是 `md5(string_agg(row::text, '' order by row::text))` 的前 8 碼，來源與還原後相同）：

| 資料表 | 來源筆數 | 還原筆數 | 內容雜湊 |
| --- | ---: | ---: | --- |
| `pgboss.bam` | 0 | 0 | d41d8cd9 |
| `pgboss.instance` | 21 | 21 | bce577d8 |
| `pgboss.job_common` | 1457 | 1457 | fd7d7686 |
| `pgboss.job_dependency` | 0 | 0 | d41d8cd9 |
| `pgboss.job` | 1457 | 1457 | fd7d7686 |
| `pgboss.queue_stats_20261208` | 0 | 0 | d41d8cd9 |
| `pgboss.queue_stats_20261209` | 0 | 0 | d41d8cd9 |
| `pgboss.queue_stats` | 0 | 0 | d41d8cd9 |
| `pgboss.queue` | 4 | 4 | 1f2b684d |
| `pgboss.schedule` | 1 | 1 | 166685b0 |
| `pgboss.subscription` | 0 | 0 | d41d8cd9 |
| `pgboss.version` | 1 | 1 | ebd4401a |
| `pgboss.warning` | 0 | 0 | d41d8cd9 |
| `public._prisma_migrations` | 17 | 17 | f78447c8 |
| `public.ai_call_logs` | 405 | 405 | bfc0bfcc |
| `public.ai_routed_calls` | 0 | 0 | d41d8cd9 |
| `public.answers` | 0 | 0 | d41d8cd9 |
| `public.audit_logs` | 24 | 24 | ad92630e |
| `public.backups` | 0 | 0 | d41d8cd9 |
| `public.cohorts` | 2 | 2 | 6324badc |
| `public.departments` | 2 | 2 | f1927048 |
| `public.email_tokens` | 1 | 1 | e0e616f4 |
| `public.fallback_questions` | 4 | 4 | d184fb40 |
| `public.global_rule_versions` | 3 | 3 | fbc0fec8 |
| `public.injection_rules` | 10 | 10 | 0993f7a5 |
| `public.injection_test_cases` | 8 | 8 | d5119ce0 |
| `public.interview_questions` | 0 | 0 | d41d8cd9 |
| `public.interview_scores` | 0 | 0 | d41d8cd9 |
| `public.interviews` | 0 | 0 | d41d8cd9 |
| `public.notifications` | 0 | 0 | d41d8cd9 |
| `public.pii_rules` | 3 | 3 | 6ecf3720 |
| `public.position_categories` | 1 | 1 | f99940bd |
| `public.position_departments` | 0 | 0 | d41d8cd9 |
| `public.position_versions` | 0 | 0 | d41d8cd9 |
| `public.positions` | 0 | 0 | d41d8cd9 |
| `public.question_types` | 2 | 2 | 232414d0 |
| `public.scoring_dimensions` | 0 | 0 | d41d8cd9 |
| `public.scoring_schemes` | 0 | 0 | d41d8cd9 |
| `public.sessions` | 10 | 10 | 1628ee63 |
| `public.setting_versions` | 11 | 11 | 6b78f7cd |
| `public.settings` | 11 | 11 | f95e40ea |
| `public.users` | 2 | 2 | 67ea6d61 |

42 張資料表全部一致；含 `_prisma_migrations`（17 筆 migration 紀錄都在，所以應用程式不會重跑 migration）。

### 3. 讓應用程式連到還原後的資料庫

> **只限開發機。** 這一步會用還原出來的設定（SMTP、AI 金鑰、異地備份帳號）啟動應用程式與 worker。
> 在學校伺服器或任何拿得到正式設定的地方，**不要**照這一步啟動 worker：它會重送佇列裡的信、呼叫 AI 花錢，
> 而且凌晨的備份工作會對同一個異地儲存空間做輪替，可能刪掉正式備份。正式環境的演練只做
> [維運手冊 §5.5](operations.md) 的還原與筆數比對。

用同一份 `.env`（`APP_SECRET` 必須和備份當時相同，否則已加密的設定讀不出來），只把 `DATABASE_URL` 換成演練資料庫，在別的連接埠啟動：

```sh
set -a; . ./.env; set +a
export DATABASE_URL=postgresql://mockmate:mockmate@127.0.0.1:55432/mockmate_restore_drill \
  APP_URL=http://localhost:3201 BACKUP_DIR=$DRILL_DIR WORKER_READY_FILE=$DRILL_DIR/worker-ready
npm run build                       # 約 13 秒
npx next start -p 3201 &            # 1 秒內可以回應
node dist/worker.mjs &              # 記錄出現 "worker ready"
curl -s  http://localhost:3201/api/health   # {"ok":true}  200
curl -s -o /dev/null -w '%{http_code}' http://localhost:3201/login   # 200
curl -s  http://localhost:3201/api/options  # 系所：企業管理系、資訊工程系；屆別：116 屆、115 屆
```

啟動期間 `pg_stat_activity` 只看到 `mockmate_restore_drill` 有連線，`mockmate` 沒有。`/api/health` 會對資料庫查詢，`/api/options` 讀的是還原後的系所與屆別，所以應用程式確實在讀還原後的資料。

### 4. 清理

停止 web 與 worker，再刪除演練資料庫：

```sh
DROP_ONLY=1 sh scripts/restore-drill-dev.sh $DRILL_DIR/mockmate-drill.dump mockmate_restore_drill
# 已刪除 mockmate_restore_drill
```

之後資料庫清單是 `mockmate`、`mockmate_test`、`postgres`、`template0`、`template1`，開發資料庫的 `users` 仍是 2 筆，沒有被動過。

## 這次演練沒有證明的事

- 資料量很小（開發資料，備份 237 KiB），耗時不代表正式資料。正式備份變大後，要重新量測還原所需的時間，並告知校方「還原期間系統無法使用」要多久。
- 沒有演練異地備份的下載；異地檔案要先下載回伺服器，再用同一組還原指令。
- 這次還原到全新建立的資料庫。正式事故中要還原回 `mockmate` 時，要先停掉 web 與 worker、把壞掉的資料庫改名保留，步驟見維運手冊。
- 學校伺服器、正式網域與憑證下的演練。
