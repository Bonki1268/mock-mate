#!/bin/sh
# 開發機沒有安裝 pg_dump 時，透過 compose.dev.yaml 的 Postgres 容器執行。
# 用法：PG_DUMP_COMMAND="sh scripts/pg-dump-dev.sh"
#
# 備份流程傳進來的 --host、--port 指的是開發機上的 127.0.0.1:55432，在容器內連不到，所以這裡拿掉，
# 容器內改走本機連線；其餘參數（--format、--username、--dbname）照傳。密碼用環境變數 PGPASSWORD 轉進容器。
cd "$(dirname "$0")/.." || exit 1
for arg in "$@"; do
  shift
  case "$arg" in
    --host=* | --port=*) ;;
    *) set -- "$@" "$arg" ;;
  esac
done
exec docker compose -f compose.dev.yaml exec -T -e PGPASSWORD postgres pg_dump "$@"
