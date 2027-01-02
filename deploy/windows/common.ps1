# 共用函式，由同資料夾的其他腳本載入，不單獨執行。需要相容 Windows PowerShell 5.1。

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Root = 'C:\MockMate'
$Marker = "$Root\.mockmate"
$EnvFile = "$Root\config\mockmate.env"
$PgAdminFile = "$Root\config\postgres-superuser.txt"
$IisState = "$Root\config\iis.json"
$PgData = "$Root\data\pgsql"
$Backups = "$Root\backups"
$Logs = "$Root\logs"
$ReadyFile = "$Logs\worker-ready"
$LogFile = "$Logs\setup.log"
$LocalUrl = 'http://localhost:3000'

$PgService = 'MockMatePostgres'
$WebService = 'MockMateWeb'
$WorkerService = 'MockMateWorker'

# 版本與 SHA-256 一起改。Node 的雜湊來自 nodejs.org 的 SHASUMS256.txt，WinSW 來自 GitHub 發行頁；
# PostgreSQL 與微軟沒有公布這些檔案的雜湊，是從官方網址下載後算出來的。
$Downloads = @{
    node = @{
        Url = 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip'
        Sha256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
    }
    postgres = @{
        Url = 'https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip'
        Sha256 = '520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91'
    }
    winsw = @{
        Url = 'https://github.com/winsw/winsw/releases/download/v2.15.0/WinSW.NET462.exe'
        Sha256 = 'ebe20e08107b2bb0b27125d22aee432018b1a55f33fb2f4d9acc678328d0515b'
    }
    vcredist = @{
        Url = 'https://download.visualstudio.microsoft.com/download/pr/ced55bd0-7b56-4221-832d-ba87f2f40e8c/CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/VC_redist.x64.exe'
        Sha256 = 'cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b'
    }
    rewrite = @{
        Url = 'https://download.microsoft.com/download/1/2/8/128E2E22-C1B9-44A4-BE2A-5859ED1D4592/rewrite_amd64_en-US.msi'
        Sha256 = '37342ff2f585f263f34f48e9de59eb1051d61015a8e967dbde4075716230a32a'
    }
    arr = @{
        Url = 'https://download.microsoft.com/download/E/9/8/E9849D6A-020E-47E4-9FD0-A023E99B54EB/requestRouter_amd64.msi'
        Sha256 = 'fb61fdb7101795a34d5129cb37eee43ab675c7ed76ba3a3b23b039d8c90c2a4b'
    }
}
$NodeDir = "$Root\tools\node-v24.24.0-win-x64"
$Node = "$NodeDir\node.exe"
$PgBin = "$Root\tools\pgsql-17.12-2\bin"

function Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }

# 每支腳本的外殼：一次只跑一支，失敗時用一段話說明，視窗不會自己關掉。
function Invoke-Main([bool]$Prompt, [scriptblock]$Body) {
    $code = 0
    $mutex = New-Object Threading.Mutex($false, 'Global\MockMateSetup')
    $owned = $false
    try {
        $admin = (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole('Administrators')
        if (-not $admin) { throw '需要系統管理員權限。請改用滑鼠右鍵「以系統管理員身分執行」。' }
        if (-not [Environment]::Is64BitProcess) { throw '請用 64 位元的 Windows PowerShell 執行。' }
        try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
        if (-not $owned) { throw '另一個 MockMate 的安裝或移除視窗還在執行，請等它結束。' }
        # Node 與 Prisma 輸出 UTF-8；繁體中文 Windows 預設用 Big5 解讀會變成亂碼。
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        & $Body
    } catch {
        $code = 1
        Write-Host "`n沒有完成：$($_.Exception.Message)" -ForegroundColor Red
        if (Test-Path $LogFile) {
            "$(Get-Date -Format s) $($_ | Out-String)$($_.ScriptStackTrace)" | Out-File $LogFile -Append -Encoding utf8
            Write-Host "詳細紀錄在 $LogFile"
        }
    } finally {
        if ($owned) { $mutex.ReleaseMutex() }
    }
    if ($Prompt) { [void](Read-Host "`n按 Enter 關閉視窗") }
    exit $code
}

# 執行外部程式，輸出只寫進記錄檔。參數會出現在錯誤訊息以外的地方，所以不要用參數傳密碼。
function Invoke-Logged([string]$What, [string]$Exe, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    "`n--- $(Get-Date -Format s) $What" | Out-File $LogFile -Append -Encoding utf8
    & $Exe @Arguments 2>&1 | ForEach-Object { "$_" } | Out-File $LogFile -Append -Encoding utf8
    if ($LASTEXITCODE -ne 0) { throw "$What 失敗（結束代碼 $LASTEXITCODE）。" }
}

function Get-VerifiedFile([string]$Name) {
    $item = $Downloads[$Name]
    $dir = "$Root\downloads"
    [void](New-Item -ItemType Directory -Force $dir)
    $file = Join-Path $dir ([IO.Path]::GetFileName($item.Url))
    if (-not ((Test-Path $file) -and (Get-FileHash $file -Algorithm SHA256).Hash -eq $item.Sha256)) {
        Write-Host "下載 $([IO.Path]::GetFileName($file)) ..."
        Invoke-Logged "下載 $Name" 'curl.exe' @('-fsSL', '--retry', '3', '-o', $file, $item.Url)
        if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $item.Sha256) {
            Remove-Item $file
            throw "下載的 $Name 和預期的內容不同，已刪除。請再執行一次；還是一樣就不要繼續，先回報。"
        }
    }
    $file
}

# 解到暫存名稱再改名：中途斷掉不會留下看起來完整的資料夾。
function Install-Archive([string]$Name, [string]$Inner, [string[]]$Members, [string]$Target) {
    if (Test-Path $Target) { return }
    $zip = Get-VerifiedFile $Name
    $temp = "$Root\tools\unpack"
    Remove-Tree $temp
    [void](New-Item -ItemType Directory -Force $temp)
    Invoke-Logged "解壓縮 $Name" "$env:windir\System32\tar.exe" (@('-xf', $zip, '-C', $temp) + $Members)
    Move-Item "$temp\$Inner" $Target
    Remove-Tree $temp
    Remove-Item $zip
}

# node_modules 的路徑可能超過 260 字，裡面也有連結；Remove-Item 兩種都處理不好。
function Remove-Tree([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    & "$env:windir\System32\cmd.exe" /c rd /s /q "\\?\$Path"
    if (Test-Path -LiteralPath $Path) { throw "刪不掉 $Path，可能有程式正在使用。請關掉開著這個資料夾的視窗後再試。" }
}

function Get-ServiceSid([string]$Name) {
    # 服務帳號（NT SERVICE\名稱）的 SID 由名稱算出，服務還沒建立也查得到。
    $text = (& "$env:windir\System32\sc.exe" showsid $Name) -join ' '
    if ($text -notmatch 'S-1-5-80-[\d-]+') { throw "查不到服務帳號 $Name 的識別碼。" }
    $Matches[0]
}

# Rights 是「SID = 權限」。不用 icacls：它不接受還沒建立的服務帳號。
function Grant-Access([string]$Path, [hashtable]$Rights, [switch]$Only) {
    $item = Get-Item -LiteralPath $Path -Force
    $acl = $item.GetAccessControl('Access')
    if ($Only) { $acl.SetAccessRuleProtection($true, $false) }
    $inherit = if ($item.PSIsContainer) { 'ContainerInherit, ObjectInherit' } else { 'None' }
    foreach ($sid in $Rights.Keys) {
        $account = New-Object Security.Principal.SecurityIdentifier $sid
        $acl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($account, $Rights[$sid], $inherit, 'None', 'Allow')))
    }
    $item.SetAccessControl($acl)
}

function New-Secret {
    $bytes = New-Object byte[] 32
    $rng = New-Object Security.Cryptography.RNGCryptoServiceProvider
    $rng.GetBytes($bytes)
    $rng.Dispose()
    -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function Read-Settings {
    $settings = [ordered]@{}
    if (Test-Path $EnvFile) {
        foreach ($line in [IO.File]::ReadAllLines($EnvFile)) {
            if ($line -match '^([A-Z_]+)=(.*)$') { $settings[$Matches[1]] = $Matches[2] }
        }
    }
    $settings
}

# 先寫新檔再替換，斷電也不會留下半個檔案（APP_SECRET 遺失就解不開後台的金鑰）。
function Save-Settings($Settings) {
    $text = ($Settings.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)`n" }) -join ''
    [IO.File]::WriteAllText("$EnvFile.new", $text, (New-Object Text.UTF8Encoding($false)))
    if (Test-Path $EnvFile) { [IO.File]::Replace("$EnvFile.new", $EnvFile, [NullString]::Value) }
    else { [IO.File]::Move("$EnvFile.new", $EnvFile) }
    Grant-Access $EnvFile @{ (Get-ServiceSid $WebService) = 'Read'; (Get-ServiceSid $WorkerService) = 'Read' }
}

# 以資料庫帳號執行 PostgreSQL 的工具；密碼只經過環境變數。
function Invoke-Pg([string]$What, [string]$Tool, [string[]]$Arguments, [switch]$Superuser) {
    if ($Superuser) {
        $user = 'postgres'
        $password = [IO.File]::ReadAllText($PgAdminFile).Trim()
    } else {
        $user, $password = ([uri](Read-Settings)['DATABASE_URL']).UserInfo.Split(':')
    }
    $env:PGPASSWORD = $password
    try {
        Invoke-Logged $What "$PgBin\$Tool.exe" (@('-h', '127.0.0.1', '-p', '5432', '-U', $user, '-w') + $Arguments)
    } finally { Remove-Item Env:PGPASSWORD }
}

function Get-PgValue([string]$Database, [string]$Sql, [switch]$Superuser) {
    $out = "$Root\config\query.out"
    $arguments = @('-d', $Database, '-At', '-v', 'ON_ERROR_STOP=1', '-o', $out, '-c', $Sql)
    Invoke-Pg '查詢資料庫' 'psql' $arguments -Superuser:$Superuser
    $value = [IO.File]::ReadAllText($out).Trim()
    Remove-Item $out
    $value
}

function Backup-Database([string]$Prefix) {
    $file = "$Backups\$Prefix-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
    Invoke-Pg '備份資料庫' 'pg_dump' @('--format=custom', "--file=$file", '--dbname=mockmate')
    Write-Host "已備份到 $file"
}

function Get-CurrentRelease {
    $file = "$Root\config\current-release.txt"
    if (Test-Path $file) { [IO.File]::ReadAllText($file).Trim() }
}

function Invoke-AppNode([string]$What, [string]$Release, [string[]]$Arguments) {
    Push-Location $Release
    try { Invoke-Logged $What $Node (@("--env-file=$EnvFile") + $Arguments) } finally { Pop-Location }
}

function Stop-App {
    foreach ($name in $WebService, $WorkerService) {
        if (Get-Service $name -ErrorAction SilentlyContinue) { Stop-Service $name }
    }
}

function Wait-Until([string]$What, [int]$Seconds, [scriptblock]$Test) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while (-not (& $Test)) {
        if ((Get-Date) -gt $deadline) { throw "$What 沒有在 $Seconds 秒內就緒。請看 $Logs 裡最新的記錄檔。" }
        Start-Sleep -Seconds 1
    }
}

function Start-App {
    Remove-Item $ReadyFile -ErrorAction SilentlyContinue
    Start-Service $WebService
    Start-Service $WorkerService
    Wait-Until '網站' 90 {
        try { (Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5).ok } catch { $false }
    }
    Wait-Until '背景工作' 90 { Test-Path $ReadyFile }
}

# 建立超級管理員並開啟設定密碼的網頁。連結等於密碼，只顯示在畫面上，不寫進記錄檔。
function New-Admin([string]$Email, [bool]$OpenBrowser) {
    $release = Get-CurrentRelease
    Push-Location $release
    try {
        $ErrorActionPreference = 'Continue'
        $output = (& $Node "--env-file=$EnvFile" 'dist/create-admin.mjs' '--email' $Email 2>&1 | ForEach-Object { "$_" }) -join "`n"
        $failed = $LASTEXITCODE -ne 0
    } finally {
        $ErrorActionPreference = 'Stop'
        Pop-Location
    }
    if ($failed) { throw $output }
    $link = [regex]::Match($output, 'https?://\S+').Value
    # 這個指令只能在剛部署時跑（管理員改過名稱後再跑會多建一份），所以有職位類別就不跑。
    if ((Get-PgValue 'mockmate' 'select count(*) from position_categories') -eq '0') {
        Invoke-AppNode '建立範例題庫' $release @('dist/seed-initial.mjs')
    }
    Write-Host "`n請在 24 小時內用這個網址設定 $Email 的密碼：`n$link" -ForegroundColor Green
    if (-not $OpenBrowser) { return }
    foreach ($browser in 'msedge.exe', 'chrome.exe', 'firefox.exe') {
        $key = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$browser"
        if (Test-Path $key) { Start-Process (Get-Item $key).GetValue('') $link; return }
    }
    Write-Host '這台沒有 Edge、Chrome 或 Firefox。系統不支援 Internet Explorer，請先安裝其中一種再開啟上面的網址。'
}

# ---- IIS ----
# 讀設定直接看 applicationHost.config：不必另外安裝 IIS 的 PowerShell 模組，中文網站名稱也不會亂碼。
# 寫入一律用 appcmd。

function Get-IisConfig {
    $file = "$env:windir\System32\inetsrv\config\applicationHost.config"
    if (-not (Test-Path $file)) { throw '這台沒有安裝 IIS。' }
    $xml = New-Object Xml.XmlDocument
    $xml.Load($file)
    $xml
}

function Invoke-AppCmd([string]$What, [string[]]$Arguments) {
    Invoke-Logged $What "$env:windir\System32\inetsrv\appcmd.exe" $Arguments
}

function Test-OurWebConfig([string]$Path) {
    (Test-Path $Path) -and ([IO.File]::ReadAllText($Path) -match 'MockMate:')
}

# 只還原 connect-iis 做過的事：這個網站的 web.config 與 applicationHost.config 裡這個網站的設定。
function Disconnect-Iis {
    if (-not (Test-Path $IisState)) { return }
    $state = Get-Content $IisState -Raw -Encoding UTF8 | ConvertFrom-Json
    $webConfig = Join-Path $state.siteRoot 'web.config'
    if (Test-OurWebConfig $webConfig) {
        Remove-Item $webConfig
        if ($state.originalWebConfig) { Copy-Item $state.originalWebConfig $webConfig }
    }
    if ((Get-IisConfig).SelectNodes('//sites/site') | Where-Object { $_.name -eq $state.site }) {
        foreach ($section in 'proxy', 'rewrite/allowedServerVariables') {
            Invoke-AppCmd "還原 IIS 的 $section" @('clear', 'config', $state.site, "-section:system.webServer/$section", '/commit:apphost')
        }
    }
    Remove-Item $IisState
}
