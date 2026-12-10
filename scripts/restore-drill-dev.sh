#!/bin/sh
# 還原演練（OPS-04）：把備份檔還原到全新的演練用資料庫，比對每張資料表的筆數，再把演練資料庫刪掉。
# 透過 compose.dev.yaml 的 Postgres 容器執行，開發機不需要安裝 pg_restore。
# 用法：sh scripts/restore-drill-dev.sh <備份檔> [演練資料庫名稱，預設 mockmate_restore_drill]
# 永遠不會還原到、刪除或修改 mockmate 與 mockmate_test；來源資料庫只被讀取（筆數）。
# 設定 KEEP=1 可以保留演練資料庫（讓你另外啟動應用程式檢查），之後用 DROP_ONLY=1 刪除。
set -eu
DUMP="${1:?用法：sh scripts/restore-drill-dev.sh <備份檔> [資料庫名稱]}"
# 先換成絕對路徑，下面 cd 到專案根目錄後才找得到從別的目錄傳進來的相對路徑。
case "$DUMP" in /*) ;; *) DUMP="$(pwd)/$DUMP" ;; esac
cd "$(dirname "$0")/.." || exit 1
DRILL_DB="${2:-mockmate_restore_drill}"
SOURCE_DB="${SOURCE_DB:-mockmate}"
case "$DRILL_DB" in
  mockmate | mockmate_test | postgres | template0 | template1)
    echo "拒絕：${DRILL_DB} 不是演練用的資料庫。" >&2
    exit 1
    ;;
  mockmate_restore_*)
    # 名稱會直接放進 DROP/CREATE DATABASE，只允許小寫英數與底線。
    if printf '%s' "$DRILL_DB" | grep -qv '^mockmate_restore_[a-z0-9_]*$'; then
      echo "拒絕：演練資料庫名稱只能用小寫英文、數字與底線。" >&2
      exit 1
    fi
    ;;
  *)
    echo "拒絕：演練資料庫名稱必須以 mockmate_restore_ 開頭。" >&2
    exit 1
    ;;
esac

pg() { docker compose -f compose.dev.yaml exec -T postgres "$@"; }
psql_db() { db="$1"; shift; pg psql -U mockmate -d "$db" -v ON_ERROR_STOP=1 -At "$@"; }

# 每張資料表的筆數與內容雜湊（public 與 pg-boss 的 pgboss 兩個 schema），依名稱排序。
COUNT_SQL="select table_schema || '.' || table_name || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text || '|' ||
  (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(t::text, '''' order by t::text), '''')) as h from %I.%I t', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables
  where table_schema in ('public', 'pgboss') and table_type = 'BASE TABLE'
  order by table_schema, table_name"

if [ "${DROP_ONLY:-}" = 1 ]; then
  psql_db postgres -c "DROP DATABASE IF EXISTS $DRILL_DB WITH (FORCE)"
  echo "已刪除 $DRILL_DB"
  exit 0
fi

now() { date +%s; }
t0=$(now)
psql_db postgres -c "DROP DATABASE IF EXISTS $DRILL_DB WITH (FORCE)" >/dev/null
psql_db postgres -c "CREATE DATABASE $DRILL_DB OWNER mockmate" >/dev/null
echo "已建立空的 $DRILL_DB"

t1=$(now)
# 用 -i 把備份檔從標準輸入送進容器；--exit-on-error：任何一個物件還原失敗就停止，不留半套資料。
LOG="${TMPDIR:-/tmp}/drill-pg_restore.log"
docker compose -f compose.dev.yaml exec -T postgres \
  pg_restore --username=mockmate --dbname="$DRILL_DB" --no-owner --exit-on-error --verbose <"$DUMP" >"$LOG" 2>&1 ||
  { tail -n 20 "$LOG" >&2; echo "pg_restore 失敗（完整輸出在 ${LOG}）" >&2; exit 1; }
echo "pg_restore 輸出共 $(wc -l <"$LOG" | tr -d ' ') 行，沒有錯誤"
t2=$(now)
echo "pg_restore 花了 $((t2 - t1)) 秒"

psql_db "$SOURCE_DB" -c "$COUNT_SQL" | LC_ALL=C sort >"${TMPDIR:-/tmp}/drill-source-counts.txt"
psql_db "$DRILL_DB" -c "$COUNT_SQL" | LC_ALL=C sort >"${TMPDIR:-/tmp}/drill-restored-counts.txt"
echo "--- 筆數與內容雜湊（來源 ${SOURCE_DB} | 還原 ${DRILL_DB}）---"
LC_ALL=C join -t '|' "${TMPDIR:-/tmp}/drill-source-counts.txt" "${TMPDIR:-/tmp}/drill-restored-counts.txt" |
  awk -F'|' '{ printf "%-36s %8s %8s %s\n", $1, $2, $4, ($2 == $4 && $3 == $5 ? "ok" : "DIFF") }'
if diff "${TMPDIR:-/tmp}/drill-source-counts.txt" "${TMPDIR:-/tmp}/drill-restored-counts.txt" >/dev/null; then
  echo "每張資料表的筆數與內容雜湊都一致。"
  STATUS=0
else
  echo "有資料表的筆數或內容不一致。" >&2
  STATUS=1
fi

if [ "${KEEP:-}" = 1 ]; then
  echo "保留 ${DRILL_DB}；檢查完用 DROP_ONLY=1 sh scripts/restore-drill-dev.sh $DUMP $DRILL_DB 刪除。"
else
  psql_db postgres -c "DROP DATABASE $DRILL_DB WITH (FORCE)" >/dev/null
  echo "已刪除 $DRILL_DB"
fi
echo "總共花了 $(($(now) - t0)) 秒"
exit "$STATUS"
