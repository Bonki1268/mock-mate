# 用備份檔取代目前的資料庫。目前的資料會先備份，舊資料庫也改名留著。
param([string]$File = '', [switch]$NoPrompt)
. "$PSScriptRoot\common.ps1"

Invoke-Main (-not $NoPrompt) {
    $release = Get-CurrentRelease
    if (-not $release) { throw '還沒有安裝 MockMate，請先執行 install.cmd。' }
    if (-not $File) {
        $files = @(Get-ChildItem $Backups -Filter *.dump | Sort-Object LastWriteTime -Descending)
        if (-not $files) { throw "$Backups 裡沒有備份檔。" }
        for ($i = 0; $i -lt $files.Count; $i++) {
            Write-Host ('{0,3}. {1:yyyy-MM-dd HH:mm}  {2}' -f ($i + 1), $files[$i].LastWriteTime, $files[$i].Name)
        }
        $number = 0
        if (-not [int]::TryParse((Read-Host '要還原哪一份？輸入號碼'), [ref]$number) -or $number -lt 1 -or $number -gt $files.Count) {
            throw '沒有選擇備份檔，沒有做任何變更。'
        }
        $File = $files[$number - 1].FullName
        Write-Host "這份備份之後的所有資料都會從系統消失。" -ForegroundColor Yellow
        if ((Read-Host '確定要還原就輸入 RESTORE') -cne 'RESTORE') { throw '已取消，沒有做任何變更。' }
    }
    Invoke-Logged '檢查備份檔' "$PgBin\pg_restore.exe" @('--list', $File)

    Step '還原資料庫'
    $stamp = Get-Date -Format yyyyMMddHHmmss
    Stop-App
    try {
        Backup-Database 'before-restore'
        $new = "mockmate_restore_$stamp"
        Invoke-Pg '建立新的資料庫' 'psql' @('-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', "CREATE DATABASE $new")
        Invoke-Pg '還原' 'pg_restore' @("--dbname=$new", '--no-owner', '--exit-on-error', $File)
        # 完整還原成功才換上去，失敗時原本的資料庫沒有動過。
        Invoke-Pg '換上還原的資料庫' 'psql' @('-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '--single-transaction',
            '-c', "ALTER DATABASE mockmate RENAME TO mockmate_old_$stamp", '-c', "ALTER DATABASE $new RENAME TO mockmate")
        Invoke-AppNode '更新資料庫結構' $release @('node_modules/prisma/build/index.js', 'migrate', 'deploy')
    } finally { Start-App }
    Write-Host "`n還原完成。請登入檢查資料。" -ForegroundColor Green
}
