# 建立超級管理員，或替還沒設定密碼的管理員換一個新連結。
param([string]$Email = '', [switch]$NoPrompt)
. "$PSScriptRoot\common.ps1"

Invoke-Main (-not $NoPrompt) {
    if (-not (Get-CurrentRelease)) { throw '還沒有安裝 MockMate，請先執行 install.cmd。' }
    if (-not $Email) { $Email = Read-Host '管理員的信箱' }
    New-Admin $Email.Trim() (-not $NoPrompt)
}
