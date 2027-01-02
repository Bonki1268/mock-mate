# 移除 MockMate。預設保留資料庫、備份與設定（含 APP_SECRET），重新安裝後可以接著用。
param([switch]$DeleteData, [switch]$NoPrompt)
. "$PSScriptRoot\common.ps1"

Invoke-Main (-not $NoPrompt) {
    if (-not (Test-Path $Marker)) { throw "沒有找到 MockMate（$Root）。" }
    if (-not $NoPrompt) {
        if ((Read-Host '要移除 MockMate 嗎？輸入 YES') -cne 'YES') { throw '已取消，沒有做任何變更。' }
        $DeleteData = (Read-Host '要連資料庫和備份一起永久刪除嗎？要刪除就輸入 DELETE，直接按 Enter 會保留') -ceq 'DELETE'
    }
    Step '移除 MockMate'
    Disconnect-Iis
    foreach ($name in $WebService, $WorkerService, $PgService) {
        if (-not (Get-Service $name -ErrorAction SilentlyContinue)) { continue }
        Stop-Service $name
        Invoke-Logged "移除服務 $name" "$env:windir\System32\sc.exe" @('delete', $name)
    }
    # 服務停止後，程序可能要再一下才完全放開檔案。
    Wait-Until '停止服務' 60 {
        -not (Get-Process | Where-Object { $_.Path -like "$Root\*" })
    }
    foreach ($folder in 'releases', 'tools', 'services', 'downloads') { Remove-Tree "$Root\$folder" }
    Remove-Item "$Root\config\current-release.txt" -ErrorAction SilentlyContinue
    if ($DeleteData) {
        Remove-Tree $Root
        Write-Host "`n已全部移除，包含資料庫和備份。" -ForegroundColor Green
    } else {
        Write-Host "`n已移除。資料庫、備份與設定還在 $Root；再執行 install.cmd 就能接著用。" -ForegroundColor Green
    }
    Write-Host '微軟的 Visual C++、URL Rewrite 和 Application Request Routing 沒有移除，因為別的程式可能也在用。'
}
