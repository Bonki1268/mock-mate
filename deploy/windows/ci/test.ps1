# 在 GitHub Actions 的 Windows 機器上實際安裝、更新、還原、接 IIS、移除。會改動整台機器，不要在別的地方執行。
if ($env:GITHUB_ACTIONS -ne 'true') { throw '只能在 GitHub Actions 執行。' }
$Scripts = Split-Path $PSScriptRoot
. "$Scripts\common.ps1"
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)

$Site = '面試 測試'
$SiteRoot = 'C:\interview'
$HostName = 'mockmate.test'

function Assert([bool]$Condition, [string]$What) {
    if (-not $Condition) { throw "不符合：$What" }
    Write-Host "  ok  $What"
}

function Invoke-Script([string]$Name, [string[]]$Arguments, [int]$Expect = 0) {
    $ErrorActionPreference = 'Continue'
    Write-Host "`n>>> $Name $Arguments"
    $lines = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Scripts\$Name.ps1" -NoPrompt @Arguments 2>&1 |
        ForEach-Object { Write-Host "    $_"; "$_" }
    if ($LASTEXITCODE -ne $Expect) {
        if (Test-Path $LogFile) { Get-Content $LogFile -Tail 80 -Encoding UTF8 | Write-Host }
        throw "$Name 的結束代碼是 $LASTEXITCODE，預期 $Expect"
    }
    $lines -join "`n"
}

function Invoke-Smoke([string[]]$Arguments) {
    & $Node "$PSScriptRoot\smoke.mjs" @Arguments
    if ($LASTEXITCODE -ne 0) { throw "smoke $($Arguments[0]) 失敗" }
}

function Get-Services { Get-CimInstance Win32_Service | Where-Object { $_.Name -in $PgService, $WebService, $WorkerService } }
function Get-SitesXml { (Get-IisConfig).SelectSingleNode('//sites').OuterXml + (Get-IisConfig).SelectSingleNode('//applicationPools').OuterXml }
function Count-Scored { Get-PgValue 'mockmate' "select count(*) from interviews where status = 'scored'" }

try {
    Step '遇到別的 PostgreSQL 或被占用的連接埠要停下來'
    [void](New-Service -Name 'OtherPostgres' -BinaryPathName 'C:\other\pg_ctl.exe runservice' -StartupType Manual)
    $output = Invoke-Script 'install' @() 1
    Assert ($output -match 'OtherPostgres') '說出是哪個服務'
    Assert (-not (Test-Path $Root)) '沒有建立任何東西'
    # 測試機本來就裝了 PostgreSQL，和上面那個一起移除，才能往下測。
    Get-CimInstance Win32_Service | Where-Object { $_.PathName -match 'pg_ctl|postgres' } | ForEach-Object {
        Stop-Service $_.Name -Force
        & sc.exe delete $_.Name
    }
    $listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 5432)
    $listener.Start()
    try { Assert ((Invoke-Script 'install' @() 1) -match '5432') '說出是哪個連接埠' } finally { $listener.Stop() }

    Step '點兩下的 .cmd 會開啟對應的腳本'
    $folder = 'C:\下載 測試'
    [void](New-Item -ItemType Directory $folder)
    Copy-Item "$Scripts\install.cmd" $folder
    [IO.File]::WriteAllText("$folder\install.ps1", "'ok' | Out-File C:\launched.txt", (New-Object Text.UTF8Encoding($true)))
    & cmd.exe /c "`"$folder\install.cmd`""
    Wait-Until 'install.cmd' 30 { Test-Path 'C:\launched.txt' }
    Assert $true '資料夾名稱有中文和空白也可以'

    Step '第一次安裝（本機模式）'
    # 讓腳本以為 Visual C++ 元件太舊，才會走到下載和安裝。
    Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -Name Minor -Value 1
    $output = Invoke-Script 'install' @('-AdminEmail', 'admin@example.com')
    $link = [regex]::Match($output, 'http://localhost:3000/reset-password\S+').Value
    Assert ([bool]$link) '有設定密碼的連結'
    $secret = (Read-Settings)['APP_SECRET']
    $databaseUrl = (Read-Settings)['DATABASE_URL']

    [IO.File]::AppendAllText($EnvFile, "MOCKMATE_FAKE_AI=1`n")
    Stop-App; Start-App
    Invoke-Smoke @('setup', $LocalUrl, $link)
    Assert (@(Get-ChildItem $Backups -Filter 'mockmate-*.dump').Count -eq 1) '後台手動備份寫出一個檔案'

    Step '用假 AI 走完兩場面試'
    Push-Location (Get-CurrentRelease)
    & $Node "--env-file=$EnvFile" 'node_modules/tsx/dist/cli.mjs' 'scripts/load-test.ts' '--students' '2' '--keep'
    Pop-Location
    Assert ((Count-Scored) -eq '2') '兩場面試都評分完成'

    Step '安全底線'
    $services = @(Get-Services)
    Assert ($services.Count -eq 3) '三個服務'
    foreach ($service in $services) {
        Assert ($service.StartName -eq "NT SERVICE\$($service.Name)" -and $service.StartMode -eq 'Auto') "$($service.Name) 用自己的低權限帳號、開機自動啟動"
    }
    $addresses = Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 3000, 5432 } | ForEach-Object { $_.LocalAddress } | Sort-Object -Unique
    Assert (($addresses -join ',') -eq '127.0.0.1') '網站和資料庫只聽 127.0.0.1'
    $allowed = 'S-1-5-18', 'S-1-5-32-544', (Get-ServiceSid $WebService), (Get-ServiceSid $WorkerService)
    $readers = (Get-Acl $EnvFile).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }
    Assert (-not ($readers | Where-Object { $_ -notin $allowed })) '設定檔只有管理員和兩個服務帳號讀得到'
    $readers = (Get-Acl $Backups).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }
    Assert (-not ($readers | Where-Object { $_ -notin $allowed })) '備份只有管理員和兩個服務帳號讀得到'
    $password = ([uri]$databaseUrl).UserInfo.Split(':')[1]
    $superuser = [IO.File]::ReadAllText($PgAdminFile)
    Assert (-not (Get-ChildItem $Logs -File | Select-String -SimpleMatch $secret, $password, $superuser)) '記錄檔沒有 APP_SECRET 和資料庫密碼'
    Assert (-not ($output -match $secret) -and -not ($output -match $password)) '畫面沒有 APP_SECRET 和資料庫密碼'
    Assert ((Get-PgValue 'mockmate' 'show server_encoding') -eq 'UTF8') '資料庫是 UTF-8'
    Assert ((Get-PgValue 'mockmate' "select count(*) from departments where name = '測試系'") -eq '1') '中文資料正確'

    Step '再執行一次等於更新，資料要在'
    [void](Invoke-Script 'install' @())
    Assert ((Read-Settings)['APP_SECRET'] -eq $secret -and (Read-Settings)['DATABASE_URL'] -eq $databaseUrl) 'APP_SECRET 和資料庫密碼沒有變'
    Assert ((Count-Scored) -eq '2') '面試還在'
    Assert (@(Get-ChildItem $Backups -Filter 'before-update-*.dump').Count -eq 1) '更新前有備份'
    Assert (@(Get-ChildItem "$Root\releases").Count -eq 2) '留著前一版'
    Invoke-Smoke @('login', $LocalUrl)

    Step '停止、啟動、當掉'
    Stop-Service $PgService -Force
    Assert ([bool](Get-ChildItem $Logs -Filter "$WorkerService*" | Select-String 'worker stopping')) 'worker 停止前有收尾'
    Start-App
    Invoke-Smoke @('login', $LocalUrl)
    $web = Get-NetTCPConnection -State Listen -LocalPort 3000
    Stop-Process -Id $web.OwningProcess -Force
    Wait-Until '網站自己恢復' 90 { try { (Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5).ok } catch { $false } }
    Assert $true '網站當掉後自己恢復'

    Step '還原備份'
    Invoke-Smoke @('department', $LocalUrl, '備份之後才建的系')
    $dump = (Get-ChildItem $Backups -Filter 'before-update-*.dump').FullName
    [void](Invoke-Script 'restore' @('-File', $dump))
    Assert ((Get-PgValue 'mockmate' "select count(*) from departments where name = '備份之後才建的系'") -eq '0') '備份之後的資料消失'
    Assert ((Count-Scored) -eq '2') '備份當時的面試還在'
    Invoke-Smoke @('login', $LocalUrl)

    Step '準備 IIS'
    [void](Install-WindowsFeature Web-Server)
    Import-Module WebAdministration
    $ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress
    Add-Content "$env:windir\System32\drivers\etc\hosts" "`n$ip $HostName"
    [void](New-Item -ItemType Directory $SiteRoot, 'C:\other-site')
    Set-Content 'C:\other-site\index.html' 'other site'
    $originalConfig = '<?xml version="1.0"?><configuration><system.webServer><defaultDocument enabled="false" /></system.webServer></configuration>'
    Set-Content "$SiteRoot\web.config" $originalConfig
    Get-Website | Remove-Website
    [void](New-Website -Name '別的網站' -PhysicalPath 'C:\other-site' -Port 8088)
    # 模擬伺服器原本就加了安全標頭：不能和程式送的重複。
    Add-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/httpProtocol/customHeaders' -Name '.' -Value @{ name = 'X-Frame-Options'; value = 'SAMEORIGIN' }

    Assert ((Invoke-Script 'connect-iis' @('-Url', $HostName) 1) -match '有 0 個') '找不到網站就停'
    [void](New-Website -Name $Site -PhysicalPath $SiteRoot -Port 80)
    [void](New-Website -Name '重複' -PhysicalPath "$SiteRoot\" -Port 8089)
    Assert ((Invoke-Script 'connect-iis' @('-Url', $HostName) 1) -match '有 2 個') '不只一個就停'
    Remove-Website '重複'
    Assert ((Invoke-Script 'connect-iis' @('-Url', $HostName) 1) -match '沒有符合') '沒有 HTTPS 繫結就停'
    Assert ((Get-Content "$SiteRoot\web.config" -Raw).Trim() -eq $originalConfig) '停下來時沒有動 web.config'

    $certificate = New-SelfSignedCertificate -DnsName $HostName -CertStoreLocation 'Cert:\LocalMachine\My'
    New-WebBinding -Name $Site -Protocol https -Port 443
    (Get-WebBinding -Name $Site -Protocol https).AddSslCertificate($certificate.Thumbprint, 'My')
    $sitesBefore = Get-SitesXml

    Step '接上 IIS'
    [void](Invoke-Script 'connect-iis' @('-Url', $HostName))
    [void](Invoke-Script 'connect-iis' @('-Url', "https://$HostName/"))
    Assert ((Get-SitesXml) -eq $sitesBefore) '網站、繫結和應用程式集區都沒有變'
    Assert ((Read-Settings)['APP_URL'] -eq "https://$HostName") '換成正式網址'
    Invoke-Smoke @('iis', "https://$HostName")
    Assert ((Get-PgValue 'mockmate' 'select ip from audit_logs order by created_at desc limit 1') -eq $ip) '操作日誌是真實 IP，沒有連接埠'
    Invoke-Smoke @('limit', "https://$HostName")
    Assert ((Invoke-WebRequest 'http://127.0.0.1:8088/' -UseBasicParsing).Content -match 'other site') '別的網站照常'
    Assert (-not (Get-IisConfig).SelectSingleNode('/configuration/system.webServer/proxy[@enabled="true"]')) '轉送只在這個網站啟用，不是整台'
    Assert (@(Get-ChildItem $SiteRoot).Count -eq 1) '網站根目錄只有 web.config'

    Step '移除但保留資料，再裝回來'
    [void](Invoke-Script 'uninstall' @())
    Assert (@(Get-Services).Count -eq 0) '服務都移除了'
    Assert ((Get-Content "$SiteRoot\web.config" -Raw).Trim() -eq $originalConfig) '還原原本的 web.config'
    Assert ((Get-SitesXml) -eq $sitesBefore) 'IIS 網站沒有變'
    $left = (Get-IisConfig).SelectNodes("/configuration/location[@path='$Site']//proxy | /configuration/location[@path='$Site']//allowedServerVariables")
    Assert ($left.Count -eq 0) 'IIS 裡沒有留下這個網站的設定'
    Assert ((Test-Path "$PgData\PG_VERSION") -and (Test-Path $EnvFile)) '資料庫和設定還在'
    Assert (-not (Test-Path "$Root\releases") -and -not (Test-Path "$Root\tools")) '程式和工具都刪了'
    [void](Invoke-Script 'install' @())
    Assert ((Count-Scored) -eq '2') '裝回來後資料還在'
    Assert ((Read-Settings)['APP_SECRET'] -eq $secret) 'APP_SECRET 沒有變'

    Step '完全移除'
    [void](Invoke-Script 'uninstall' @('-DeleteData'))
    Assert (-not (Test-Path $Root)) '資料夾不見了'
    Assert (@(Get-Services).Count -eq 0) '服務都移除了'
    Write-Host "`n全部通過" -ForegroundColor Green
} catch {
    Write-Host "`n失敗：$_`n$($_.ScriptStackTrace)"
    foreach ($log in Get-ChildItem $Logs -File -ErrorAction SilentlyContinue) {
        Write-Host "`n--- $($log.Name)"
        Get-Content $log.FullName -Tail 40 -Encoding UTF8 | Write-Host
    }
    exit 1
}
