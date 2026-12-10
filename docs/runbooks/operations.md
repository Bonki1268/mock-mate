# 工程師維運手冊

對象是負責部署與維護 Mock Mate 的工程師。管理員日常操作請看 [管理員操作手冊](../admin-manual.md)。

本文的每個指令都在開發機上用 `compose.yaml`、`Caddyfile` 與 `.env` 三個檔案演練過（用的是 CI 會建出的 linux/amd64 映像檔，Caddy 的連接埠改成 18080 與 18443 避免衝突）。標示「未演練」的段落除外。學校伺服器上的第一次實際部署與還原演練還沒做，見最後一節。

## 1. 系統組成

`compose.yaml` 啟動五個服務：

| 服務 | 映像檔 | 作用 |
| --- | --- | --- |
| `caddy` | `caddy:2` | 唯一對外的入口（80、443），自動處理 HTTPS，轉給 `web:3000` |
| `web` | `${MOCKMATE_IMAGE}` | Next.js 網站與 API，健康檢查是 `/api/health` |
| `worker` | `${MOCKMATE_IMAGE}` | 背景工作：寄信、出題、評分、每日備份、保存期限、空間檢查；就緒時寫入 `/tmp/worker-ready` |
| `migrate` | `${MOCKMATE_IMAGE}-migrate` | 一次性：套用 migration 後結束（結束代碼 0）；`web` 與 `worker` 要等它成功才啟動 |
| `postgres` | `postgres:17-alpine` | 資料庫（連接埠不對外開放，只有其他容器連得到） |

資料放在四個 volume：`pgdata`（資料庫）、`backups`（備份檔，容器內路徑 `/backups`）、`caddy_data`（憑證）、`caddy_config`。volume 名稱前面會加上專案名稱（預設是放 `compose.yaml` 的資料夾名稱，下文假設資料夾是 `/opt/mockmate`，所以是 `mockmate_pgdata` 這類名稱）。

排程（worker，台北時間）：每 2 分鐘清掃逾時的面試、03:00 每日備份、03:30 套用資料保存期限、08:00 檢查備份磁碟空間。

## 2. 發行版本（維護者在開發機上做）

CI 通過後在 `main` 上打標籤並推送，標籤格式一定是 `v` 開頭：

```sh
git tag v1.0.0
git push origin v1.0.0
```

`.github/workflows/release.yml` 會先跑和 CI 相同的檢查（lint、型別檢查、測試、端對端），通過後建置 linux/amd64 映像檔，推到 `ghcr.io/<擁有者>/<repo>`（全部小寫，例如 `ghcr.io/bonki1268/mock-mate`）：

| 映像檔標籤 | 內容 |
| --- | --- |
| `v1.0.0`、`1.0`、`latest` | 執行用映像檔（web 與 worker 共用） |
| `v1.0.0-migrate`、`1.0-migrate`、`latest-migrate` | migration 用映像檔（compose 的 `migrate` 服務會自己加上 `-migrate`） |

`v1.0.0-rc1` 這類含連字號的標籤是預先發行：只有 `v1.0.0-rc1` 本身，不會動 `latest` 與 `1.0`。正式部署一律固定在 `vX.Y.Z`，不要用 `latest`，這樣才能指定要退回哪一版。

第一次發行後，到 GitHub 的 Packages 頁面確認兩個映像檔的可見度。repo 是公開的，可以把套件也設為公開；維持私有的話，伺服器要先 `docker login ghcr.io`（帳號用 GitHub 使用者名稱，密碼用只有 `read:packages` 權限的 token）。

## 3. 首次部署

### 3.1 伺服器需求

- Linux x86_64，已安裝 Docker Engine 與 Compose 外掛（`docker compose version` 能執行）。
- 對外開放 80 與 443；網域的 DNS 已指到這台機器（用自動申請憑證時，80 與 443 必須能從外網連進來）。
- 能連到 `ghcr.io`。學校防火牆不允許時，在校外 `docker pull` 之後 `docker save` 匯出，帶進伺服器 `docker load`（執行與 migrate 兩個映像檔都要）。

### 3.2 放檔案

在伺服器建立 `/opt/mockmate`，只放三個檔案：`compose.yaml`、`Caddyfile`，以及由 `.env.example` 複製的 `.env`（權限 `chmod 600 .env`）。`.env` 不進版本控制。

### 3.3 `.env` 的欄位

| 欄位 | 必填 | 說明 |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | 是 | 資料庫密碼，只給 compose 內部使用。用 `openssl rand -hex 16` 產生（避免特殊字元，因為它會被組進連線網址） |
| `APP_SECRET` | 是 | 機密設定（AI 金鑰、SMTP 密碼、異地備份密鑰）的加密主金鑰，至少 32 字元，用 `openssl rand -hex 32` 產生。**遺失後已加密的設定無法還原，換掉的後果見第 6 節。請另外保存一份在密碼管理工具，不要只放在這台伺服器** |
| `APP_URL` | 是 | 系統對外網址，例如 `https://interview.school.edu.tw`。信件連結會用它，而且所有寫入的 API 都檢查瀏覽器送出的 Origin 必須等於它，填錯會讓登入與所有表單失敗 |
| `SITE_ADDRESS` | 是 | Caddy 的網域，例如 `interview.school.edu.tw`（不含 `https://`）。預設 `localhost` 只供開發 |
| `CADDY_TLS` | 否 | 憑證來源，見 3.4；預設 `internal` |
| `MOCKMATE_IMAGE` | 是 | 要部署的映像檔，例如 `ghcr.io/bonki1268/mock-mate:v1.0.0` |

`DATABASE_URL` 與 `BACKUP_DIR` 由 `compose.yaml` 自動組出（`BACKUP_DIR` 固定是 `/backups`），不要寫進 `.env`。`PG_DUMP_COMMAND` 不用設定：映像檔內建 `pg_dump` 17，和資料庫版本一致（版本比資料庫低時 `pg_dump` 會拒絕備份）。

### 3.4 憑證

Caddy 依 `.env` 的 `SITE_ADDRESS` 與 `CADDY_TLS` 決定憑證：

| 情況 | 設定 |
| --- | --- |
| 開發或內部測試 | `SITE_ADDRESS=localhost`、`CADDY_TLS=internal`（Caddy 自簽，瀏覽器會警告） |
| 對外開放、自動申請（Let's Encrypt） | `SITE_ADDRESS=網域`、`CADDY_TLS=聯絡信箱`；憑證存在 `caddy_data` volume，到期前自動更新 |
| 學校核發的憑證 | `CADDY_TLS=/certs/fullchain.pem /certs/privkey.pem`，並把憑證掛進 caddy 容器（未演練，語法來自 `.env.example`） |

使用學校憑證時，在 `/opt/mockmate` 另建 `compose.override.yaml`，Compose 會自動合併：

```yaml
services:
  caddy:
    volumes:
      - ./certs:/certs:ro
```

把 `fullchain.pem` 與 `privkey.pem` 放進 `/opt/mockmate/certs`。憑證更新後執行 `docker compose restart caddy`。

### 3.4.1 Caddy 前面還有學校的代理時

登入、註冊等頻率限制有一部分依來源 IP 計算，IP 取自 Caddy 寫入的 `X-Forwarded-For`。如果學校在 Caddy 前面再放一層反向代理或負載平衡，所有請求看起來都來自那台代理，全校共用同一個 IP 上限（登入每 10 分鐘 200 次）。這種架構要讓 Caddy 信任那台代理，才拿得到學生的真實 IP（`Caddyfile` 已經把 `X-Forwarded-For` 改寫成 Caddy 判斷出的來源，只差這個設定）。在 `Caddyfile` 最上面加上全域設定（位址換成學校代理的網段），再 `docker compose restart caddy`：

```
{
	servers {
		trusted_proxies static 10.0.0.0/8
	}
}
```

學生直接連到 Caddy（沒有經過其他代理）時不需要設定。

### 3.5 啟動

```sh
cd /opt/mockmate
docker compose pull                 # 映像檔是私有時，先 docker login ghcr.io
docker compose up -d --wait         # 依序啟動 postgres、migrate、web、worker、caddy；約 20 秒
docker compose ps -a                # migrate 是 Exited (0) 才正常，其餘都是 healthy
curl -fsS https://<網域>/api/health  # {"ok":true}
```

migrate 失敗時，`docker compose logs migrate` 看原因；web 與 worker 不會啟動。

### 3.6 建立兩位超級管理員（ADM-11）

系統要有至少兩位能登入的超級管理員，只剩一位時後台會持續提醒。兩位都用指令建立，因為這時還沒設定 SMTP，後台新增管理員要寄信，寄不出去：

```sh
docker compose exec web node dist/create-admin.mjs --email <第一位的信箱>
docker compose exec web node dist/create-admin.mjs --email <第二位的信箱>
```

每個指令印出一個 24 小時內有效的一次性網址（網域來自 `APP_URL`）。把網址交給本人，由本人自己開啟並設定密碼，密碼不要經過工程師。同一個信箱再執行一次只會換一個新連結；已經設定過密碼的帳號不能用這個指令改，請本人用登入頁的「忘記密碼」。指令只檢查信箱格式，不套用後台的「可註冊的信箱網域」與學號格式。

### 3.7 初始資料

```sh
docker compose exec web node dist/seed-initial.mjs
```

建立 3 種題型（技術、行為、情境）、3 個範例職位類別（資訊科技、行政管理、行銷業務）、每類別 13 題備用題、每類別一個已上架的範例職位（名稱結尾是「（範例）」，適用全部系所，每場 10 題），沒有任何評分方案時建立預設的評分維度，以及目前與下一個畢業屆別（屆別是民國畢業年度，8 月起算新學年，2026 年 12 月是「116 屆」與「117 屆」）。範例職位只靠備用題就能開始一場面試（有測試證明）。

指令可以重複執行，比對的是名稱：已經存在的題型、類別與屆別不會被碰；某類別的某題型只要有任何一題備用題（包含已停用的），就不再補題；某類別只要有任何職位，就不再建立範例職位。**管理員把名稱改掉之後再執行，會把原名稱的那一份再建立一次**，所以這個指令只在剛部署時執行，之後不要再跑。

系所因學校而異，指令不會建立，要由超級管理員在後台新增，指令結束時會印出這個提醒。需要先有至少一位超級管理員（上一步），新增的資料在操作日誌上記在最早建立的那一位名下。在開發機上用 `npm run db:seed-initial`。

### 3.8 交給管理員的設定

這些在後台做，細節見管理員手冊：SMTP 與寄送測試信、AI 服務金鑰與測試、系所與屆別（含學號代碼）、可註冊的信箱網域與學號格式、**異地備份**。

工程師另外要做的事：

- 在 AI 服務商的帳戶設定每月硬上限，金額略高於後台的每月預算（後台預算只擋新的面試，硬上限才是最後一道防線）。
- 在後台「系統狀態」按一次手動備份，確認本機成功；設定異地備份後再按一次確認異地成功。
- 在這台伺服器重做一次還原演練（第 5 節），把日期與結果補進 [還原演練紀錄](restore-drill-2026-12.md)。

## 4. 更新版本與退版

更新前先在後台「系統狀態」手動備份一次，並確認成功。

```sh
cd /opt/mockmate
# 編輯 .env，把 MOCKMATE_IMAGE 改成新的標籤，例如 ...:v1.1.0
docker compose pull
docker compose up -d --wait
docker compose ps -a
docker compose logs migrate | tail   # 看到 "All migrations have been successfully applied" 或 "No pending migrations"
```

`up -d` 會重新建立映像檔有變的服務：migrate 先套用新的 migration，成功後才重啟 web 與 worker。web 重啟的幾秒內網站會暫時無法連線；進行中的面試會在重新整理後繼續（作答內容每 10 秒暫存）。

**退版**：把 `MOCKMATE_IMAGE` 改回前一個標籤，再 `docker compose up -d --wait`。這只退回程式，**不會退回資料庫**，因為 migration 沒有反向版本。如果新版本新增過 migration，舊程式可能讀不懂新結構；這種情況要從更新前的備份還原（第 5 節）後再退版。

不要自行升級 `postgres:17-alpine` 的主版本：資料目錄不相容，而且備份用的 `pg_dump` 是 17。

## 5. 備份與還原

### 5.1 備份怎麼運作

- worker 每天 03:00（台北時間）執行 `pg_dump --format=custom`，存成 `/backups/mockmate-YYYYMMDD-HHMMSS.dump`（檔名的時間是台北時間）。後台「系統狀態」也能手動備份與下載。
- 設定了異地備份（S3 相容物件儲存）時，本機寫成功後會上傳，檔名同上，放在 bucket 的最上層（不加資料夾）。
- 本機與異地各自只留最新的「保留備份份數」份（預設 14）。任何一處失敗，超級管理員會收到「資料庫備份失敗」信，狀態頁分開顯示本機與異地結果。
- `pgboss` schema（工作佇列）與所有資料表都在備份裡。**備份不含 `.env`**，所以 `APP_SECRET` 必須另外保存；沒有它，還原後的機密設定讀不出來。

把備份檔放到外部磁碟（未演練）：在 `compose.override.yaml` 覆寫 `backups` volume 的位置，備份就寫到那顆磁碟。

```yaml
volumes:
  backups:
    driver: local
    driver_opts:
      type: none
      o: bind
      device: /mnt/mockmate-backups
```

### 5.2 取得要還原的備份檔

先把要還原的備份檔放到伺服器上的 `/opt/mockmate/restore.dump`。

- **本機備份**：檔案在 `backups` volume，即使容器已停止也能複製出來：

  ```sh
  docker compose exec worker ls -l /backups                    # 容器還在跑時，看有哪些檔案
  docker compose cp worker:/backups/mockmate-20261210-223458.dump ./restore.dump
  ```

- **異地備份**：用任何 S3 相容工具下載。後台的異地備份網址、儲存桶、存取代號與密鑰就是下載需要的資料（密鑰在後台只顯示末四碼，請向設定的人要，或到物件儲存的管理介面取得）。以 AWS CLI 為例（未演練）：

  ```sh
  AWS_ACCESS_KEY_ID=<存取代號> AWS_SECRET_ACCESS_KEY=<密鑰> \
    aws s3 cp s3://<儲存桶>/mockmate-20261210-223458.dump ./restore.dump \
    --endpoint-url <異地備份網址>
  ```

確認檔案開頭是 `PGDMP`（`head -c 5 restore.dump`）。

### 5.3 還原步驟

這是整個資料庫還原。**備份之後的所有資料（新註冊的學生、面試、設定變更）都會消失**，開始前先確認要用哪一份備份，並告知管理員停機。要還原的 `.env` 必須有備份當時的 `APP_SECRET`。

```sh
cd /opt/mockmate

# 1. 停掉會連資料庫的服務，只留 postgres
docker compose stop caddy web worker

# 2. 把現在的資料庫改名留著（還原失敗或選錯備份時可以改回來）
docker compose exec -T postgres psql -U mockmate -d postgres \
  -c "ALTER DATABASE mockmate RENAME TO mockmate_broken_$(date +%Y%m%d)"

# 3. 建立空的資料庫
docker compose exec -T postgres psql -U mockmate -d postgres \
  -c "CREATE DATABASE mockmate OWNER mockmate"

# 4. 還原；--exit-on-error 讓任何一個物件失敗就停止，不留半套資料
docker compose exec -T postgres pg_restore --username=mockmate --dbname=mockmate \
  --no-owner --exit-on-error < restore.dump

# 5. 檢查：migration 紀錄與資料筆數
docker compose exec -T postgres psql -U mockmate -d mockmate -At \
  -c "select count(*) from _prisma_migrations" \
  -c "select count(*) from users" \
  -c "select count(*) from interviews"

# 6. 啟動；migrate 會補套用備份之後才有的 migration（備份比目前版本舊時）
docker compose up -d --wait
curl -fsS https://<網域>/api/health
```

第 4 步中途失敗時：`DROP DATABASE mockmate`，再把第 2 步改名的資料庫改回來（`ALTER DATABASE mockmate_broken_... RENAME TO mockmate`），就回到還原前的狀態。確認還原成功、管理員也檢查過資料後，才刪除改名留著的資料庫：

```sh
docker compose exec -T postgres psql -U mockmate -d postgres \
  -c "DROP DATABASE mockmate_broken_20261210"
```

備份是新版本、但目前部署的映像檔比較舊時，先把 `MOCKMATE_IMAGE` 改成備份當時（或更新）的版本再 `up -d`，因為舊程式不認得新版本的資料表。

### 5.4 還原後會看到的現象

- 後台「系統狀態」的最近一次備份，會是「備份檔自己的那一筆紀錄」，狀態是「進行中」：備份是在這筆紀錄還沒完成時拍下的快照。這是正常的，在還原演練裡確認過。同一時間只允許一個備份在跑，所以這筆「進行中」的紀錄在開始滿 2 小時之前會擋住新的備份（手動備份回「已經有一份備份正在進行」）。滿 2 小時後，下一次備份或手動備份會先把它標為中斷，並寄出一封「資料庫備份失敗」通知；通知內容與這次還原無關，可以忽略。還原後馬上要手動備份而被擋下時，等到滿 2 小時，或直接用 SQL 把它標為失敗：`UPDATE backups SET status='failed', finished_at=now() WHERE status='running'`。
- 備份當時還在佇列裡的工作（例如沒寄出的信、等待評分的面試）會再執行一次。
- 登入狀態（session）是資料庫的一部分：備份當時有效的登入，還原後仍然有效，之後建立的就沒有了，使用者要重新登入。

### 5.5 演練

每次大版本更新後，或至少每半年，用一份真實的備份在**新的資料庫**做一次演練，不要動正式資料庫：把上面的步驟 3 到 5 的資料庫名稱改成 `mockmate_restore_drill`，檢查完用 `DROP DATABASE` 刪除。開發機的演練紀錄與用到的腳本見 [restore-drill-2026-12.md](restore-drill-2026-12.md)。

## 6. 更換金鑰與密碼

### 6.1 `APP_SECRET`（機密設定的加密金鑰）

程式裡只有這一把金鑰：AES-256-GCM 的金鑰由 `APP_SECRET` 經 HKDF 衍生，沒有獨立的加密金鑰，也沒有換金鑰的工具，**資料庫裡的密文也不會跟著重新加密**。加密的設定有三種：AI 金鑰（`ai_api_keys`）、SMTP 密碼（`smtp_password`）、異地備份密鑰（`backup_offsite_secret_key`）。

演練確認過：只改 `.env` 的 `APP_SECRET` 再重啟，後台「系統設定」頁會直接回 500（日誌是 `Unsupported state or unable to authenticate data`），**連儲存新值都會失敗**，因為每次讀設定都要解開所有已存的機密值。所以要換 `APP_SECRET`（例如懷疑外洩）時照下面做：

1. 先備妥三種機密的原始值（AI 服務商的金鑰、SMTP 密碼、異地備份密鑰）；後台只顯示末四碼，讀不回來。
2. 在後台手動備份一次。
3. 編輯 `.env` 換上新的 `APP_SECRET`，`docker compose up -d`（web 與 worker 會重新建立）。
4. 刪除舊密文，讓設定頁恢復正常：

   ```sh
   docker compose exec -T postgres psql -U mockmate -d mockmate \
     -c "DELETE FROM settings WHERE is_secret"
   ```

5. 登入後台，到「系統設定」重新填入三種機密並儲存、按測試（AI 測試按鈕、寄送測試信）。在這之前 AI 呼叫、寄信與異地備份都會失敗。
6. 之前的備份檔仍是舊金鑰加密的設定：還原舊備份時，要連同當時的 `APP_SECRET` 一起還原，或還原後重做第 4 與 5 步。

換金鑰不會影響學生密碼（argon2 雜湊）與登入狀態（session token 是資料庫裡的雜湊，與 `APP_SECRET` 無關）。

### 6.2 `POSTGRES_PASSWORD`

`POSTGRES_PASSWORD` 只在資料庫第一次初始化時生效，改 `.env` 不會改資料庫裡的密碼。要更換時兩邊都要改：

```sh
NEW=$(openssl rand -hex 16)
docker compose exec -T postgres psql -U mockmate -d postgres -c "ALTER USER mockmate PASSWORD '$NEW'"
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$NEW/" .env
docker compose up -d --wait        # postgres、web、worker 會重新建立，資料在 pgdata 不受影響
```

### 6.3 其他機密

AI 金鑰、SMTP 密碼、異地備份密鑰都在後台「系統設定」更換，更換會寫入操作日誌（機密值不會出現在日誌裡）。

## 7. 日誌在哪裡

應用程式的日誌都寫到標準輸出（pino 的 JSON 格式，`level` 30 是 info、50 是 error），由 Docker 收集：

```sh
docker compose logs -f --tail=200 web worker   # 網站與背景工作
docker compose logs caddy                      # 存取與憑證
docker compose logs migrate                    # 最近一次 migration
docker compose logs postgres
```

Docker 預設不會輪替日誌，會一直長大。在 `/etc/docker/daemon.json` 設定（改完要重啟 Docker，這會讓容器短暫中斷）：

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" } }
```

已有的容器要重新建立（`docker compose up -d --force-recreate`）才套用。

不在容器日誌裡、但可以在後台查的紀錄：「操作日誌」（誰改了什麼，保存期限內都在）、「系統狀態」（AI 成功率、備份、空間）、「面試紀錄」詳情（每場的提示詞與評分）。AI 呼叫紀錄在資料庫的 `ai_call_logs` 表。

## 8. 系統狀態頁或通知信顯示異常時

後台「系統狀態」（超級管理員）每個區塊的檢查方式。通知信同一種 6 小時內（AI 連續失敗）或同一天（空間不足）最多寄一封。

| 症狀 | 先看 | 常見原因與處理 |
| --- | --- | --- |
| 網站打不開 | `docker compose ps -a`、`curl -fsS http://127.0.0.1:3000/api/health`（在 web 容器內：`docker compose exec web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>console.log(r.status))"`） | `web` 不是 healthy：看 `docker compose logs web`；多半是 `APP_SECRET` 或資料庫連不上。`caddy` 有問題：看 `docker compose logs caddy`，通常是網域 DNS、80 與 443 被擋或憑證申請失敗 |
| 登入或送出表單一直失敗 | 瀏覽器網址與 `.env` 的 `APP_URL` | 兩者的協定、網域、連接埠必須一致（Origin 檢查），改完 `docker compose up -d` |
| AI 呼叫成功率低，或收到「AI 服務連續呼叫失敗」 | 狀態頁各用途的成功率與失敗原因；後台「系統設定」的 AI 分頁按測試 | 金鑰失效或被撤銷、服務商停機、本地端模型離線、網路被擋。本地端失敗時會自動改用雲端，「本地失敗而改用雲端」次數很高就檢查本地端伺服器。失敗期間學生會改用備用題 |
| 「改用備用題的面試」增加 | 同上 | AI 出題失敗或輸出不合格；確認 AI 設定，並確認備用題庫足夠 |
| 收到「有一場面試無法出題」 | 後台「面試紀錄」中狀態為系統故障的場次 | AI 與備用題都失敗：先修 AI 設定，再補備用題；這一場不扣學生次數 |
| 收到「有一場面試評分失敗」 | 「面試紀錄」詳情的「重新評分」 | 系統已自動重試 3 次；修好 AI 設定後在詳情頁按重新評分 |
| 本月費用接近或超過預算 | 狀態頁「本月費用」，系統設定的「費用」分頁 | 超過預算時雲端 AI 暫停、學生不能開始新的面試，進行中的可完成。要立刻恢復就調高預算（並確認服務商硬上限）；否則下個月自動恢復 |
| 最近一次備份「失敗」 | 狀態頁的錯誤訊息（本機與異地分開顯示） | 「找不到備份指令」：映像檔不對（pg_dump 沒裝）；`pg_dump` 版本拒絕：資料庫與映像檔版本不一致；寫入失敗：磁碟滿或 `/backups` 權限（容器以 uid 10001 執行）。修好後在狀態頁手動備份一次 |
| 異地備份「失敗」 | 狀態頁錯誤訊息；後台異地備份的網址、儲存桶與金鑰 | 金鑰錯誤或過期、網址不通、儲存桶不存在、學校防火牆擋出站連線。如果換過 `APP_SECRET`，密鑰要重新填 |
| 異地備份「未設定」 | 系統設定的「資料保存與備份」分頁 | 備份只存在這台機器，請設定異地備份 |
| 空間不足（磁碟剩餘低於 10% 或不到 2 GB） | 狀態頁的儲存空間與資料庫大小；`df -h`、`docker system df` | 備份磁碟快滿時每日備份會失敗。調降「保留備份份數」、清理 Docker 映像檔（`docker image prune`）與日誌，或把 `backups` volume 搬到更大的磁碟 |
| 最近一次備份一直是「進行中」 | `docker compose logs worker`；`docker compose ps` | worker 停了或備份被中斷；2 小時後會被標為中斷並通知。確認 worker 是 healthy |
| 信件寄不出去（驗證信、重設密碼） | `docker compose logs worker`；後台寄送測試信 | SMTP 設定錯誤、學校 SMTP 限制。worker 沒在跑時信件會留在佇列，worker 恢復後補寄 |

資料庫本身出問題（無法啟動、資料毀損）時，從最近的備份還原（第 5 節）。

## 9. 常用指令

```sh
docker compose ps -a                                   # 服務狀態
docker compose restart web worker                      # 重啟網站與背景工作
docker compose exec postgres psql -U mockmate -d mockmate   # 進資料庫
docker compose exec web node dist/create-admin.mjs --email <信箱>   # 新增超級管理員
docker compose exec web node dist/seed-initial.mjs     # 補建初始資料（可重複執行）
docker compose down                                    # 停止並移除容器（volume 保留；加 -v 會刪除資料，不要加）
```

## 10. 已知限制與還沒做的事

- 還原備份後，備份自己的紀錄會停在「進行中」並在之後觸發一封備份失敗通知（見 5.4）。
- 沒有 `APP_SECRET` 輪替工具，換金鑰需要重新輸入機密設定（見 6.1）。
- 學校伺服器上的首次部署、正式網域與憑證、在那裡重做的還原演練、真實 AI 服務商的跑通與提示詞校正，都要等學校提供伺服器與帳號後才能做。完整清單在 [實作計畫](../06-Implementation-Plan.md) 階段 9。
