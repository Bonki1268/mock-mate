# 安裝或更新 MockMate。可以重複執行：資料庫、APP_SECRET 與密碼只在第一次產生。
param([string]$AdminEmail = '', [switch]$NoPrompt)
. "$PSScriptRoot\common.ps1"

function Assert-Machine {
    Step '檢查這台機器'
    if ([Environment]::OSVersion.Version.Build -lt 17763) { throw '需要 Windows Server 2019 或更新的版本。' }
    if ((Test-Path $Root) -and -not (Test-Path $Marker) -and (Get-ChildItem $Root -Force)) {
        throw "$Root 已經存在，而且不是 MockMate 建立的。請先確認裡面是什麼，改名或移走後再試。"
    }
    if ((Test-Path "$PgData\PG_VERSION") -and -not (Test-Path $EnvFile)) {
        throw "資料庫還在，但是 $EnvFile 不見了。請先把這個檔案找回來；重新產生的話，後台存的金鑰會解不開。"
    }
    $otherPg = Get-CimInstance Win32_Service | Where-Object { $_.Name -ne $PgService -and $_.PathName -match 'pg_ctl|postgres' }
    if ($otherPg) {
        throw "這台已經有 PostgreSQL 服務（$($otherPg.Name -join '、')）。為了不影響它，安裝停在這裡，沒有做任何變更。"
    }
    foreach ($item in @(5432, $PgService), @(3000, $WebService)) {
        $ours = Get-Service $item[1] -ErrorAction SilentlyContinue
        $listener = Get-NetTCPConnection -State Listen -LocalPort $item[0] -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($listener -and -not ($ours -and $ours.Status -eq 'Running')) {
            $process = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName
            throw "連接埠 $($item[0]) 已經被 $process 使用。安裝停在這裡，沒有做任何變更。"
        }
    }
    if ((Get-PSDrive C).Free -lt 10GB) { throw 'C 槽剩下不到 10 GB，請先清出空間。' }

    Write-Host '測試下載站連線 ...'
    $urls = @($Downloads.Values | ForEach-Object { $_.Url }) + 'https://registry.npmjs.org/next' + 'https://binaries.prisma.sh/'
    $blocked = foreach ($url in $urls) {
        # 有 HTTP 回應就算連得到；內容對不對由後面的雜湊檢查。
        & curl.exe -sIL --retry 2 --max-time 30 -o NUL $url
        if ($LASTEXITCODE -ne 0) { ([uri]$url).Host }
    }
    if ($blocked) { throw "連不到這些下載站的 443：$(($blocked | Sort-Object -Unique) -join '、')。請確認網路或請資訊單位開放後再試，目前沒有做任何變更。" }
}

function Initialize-Folders {
    if (Test-Path "$Root\releases") { return }
    [void](New-Item -ItemType Directory -Force $Root, $Logs)
    [IO.File]::WriteAllText($Marker, 'MockMate')
    $managers = @{ 'S-1-5-18' = 'FullControl'; 'S-1-5-32-544' = 'FullControl' } # SYSTEM 與 Administrators
    $pg, $web, $worker = $PgService, $WebService, $WorkerService | ForEach-Object { Get-ServiceSid $_ }
    Grant-Access $Root ($managers + @{ $pg = 'ReadAndExecute'; $web = 'ReadAndExecute'; $worker = 'ReadAndExecute' }) -Only
    Grant-Access $Logs @{ $pg = 'Modify'; $web = 'Modify'; $worker = 'Modify' }
    [void](New-Item -ItemType Directory -Force "$Root\config", "$Root\data", $Backups, "$Root\tools", "$Root\services")
    Grant-Access "$Root\config" $managers -Only
    Grant-Access "$Root\data" ($managers + @{ $pg = 'FullControl' }) -Only
    Grant-Access $Backups ($managers + @{ $web = 'ReadAndExecute'; $worker = 'Modify' }) -Only
    # 最後才建：有這個資料夾就代表上面的權限都設好了。
    [void](New-Item -ItemType Directory "$Root\releases")
}

function Install-Tools {
    Step '下載並核對工具'
    $vc = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64' -ErrorAction SilentlyContinue
    if (-not $vc -or $vc.Installed -ne 1 -or [int]$vc.Minor -lt 40) {
        # PostgreSQL 和 Prisma 需要這個微軟元件，Windows Server 沒有內建。
        $process = Start-Process (Get-VerifiedFile 'vcredist') '/install /quiet /norestart' -Wait -PassThru
        # 3010：要重開機才完整生效；1638：已經有更新的版本。
        if ($process.ExitCode -notin 0, 3010, 1638) { throw "微軟 Visual C++ 元件安裝失敗（代碼 $($process.ExitCode)）。" }
    }
    Install-Archive 'node' 'node-v24.24.0-win-x64' @() $NodeDir
    Install-Archive 'postgres' 'pgsql' @('pgsql/bin', 'pgsql/lib', 'pgsql/share') (Split-Path $PgBin)
}

# 每次都建在新資料夾，舊版繼續服務。建好後不能搬動：Next.js 的輸出裡有絕對路徑的連結。
function Build-Release {
    Step '建置網站（約 5 到 15 分鐘）'
    $source = (Resolve-Path "$PSScriptRoot\..\..").Path
    $release = "$Root\releases\$(Get-Date -Format yyyyMMdd-HHmmss)"
    & robocopy.exe $source $release /E /XD node_modules .next .git dist /XF .env '.env.*' /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw '複製程式檔案失敗。' }
    $env:Path = "$NodeDir;$env:Path"
    $env:NEXT_TELEMETRY_DISABLED = '1'
    $npm = "$NodeDir\node_modules\npm\bin\npm-cli.js"
    Push-Location $release
    try {
        Invoke-Logged '安裝套件' $Node @($npm, 'ci', '--ignore-scripts', '--include=dev', '--no-audit', '--no-fund')
        Invoke-Logged '準備 argon2' $Node @($npm, 'rebuild', 'argon2')
        Invoke-Logged '產生資料庫程式' $Node @('node_modules/prisma/build/index.js', 'generate')
        Invoke-Logged '建置' $Node @($npm, 'run', 'build')
    } finally { Pop-Location }
    Copy-Item "$release\.next\static" "$release\.next\standalone\.next\static" -Recurse
    $release
}

function Update-Settings {
    $settings = Read-Settings
    if (-not (Test-Path $EnvFile)) {
        $settings['APP_SECRET'] = New-Secret
        $settings['DATABASE_URL'] = "postgresql://mockmate:$(New-Secret)@127.0.0.1:5432/mockmate"
        $settings['APP_URL'] = $LocalUrl
    }
    # 用斜線：程式用空白切開備份指令，路徑也不能有空白。
    $settings['PG_DUMP_COMMAND'] = "$PgBin\pg_dump.exe".Replace('\', '/')
    $settings['BACKUP_DIR'] = $Backups.Replace('\', '/')
    $settings['WORKER_READY_FILE'] = $ReadyFile.Replace('\', '/')
    if (-not (Test-Path $PgAdminFile)) { [IO.File]::WriteAllText($PgAdminFile, (New-Secret)) }
    Save-Settings $settings
}

# 建立或更新服務。不刪掉重建：使用者開著「服務」視窗時，刪除會卡住。
function Set-AppService([string]$Name, [string]$Display, [string]$Command, [string[]]$DependsOn) {
    $service = Get-CimInstance Win32_Service -Filter "Name='$Name'"
    if (-not $service) {
        $options = @{ Name = $Name; DisplayName = $Display; BinaryPathName = $Command; StartupType = 'Automatic' }
        if ($DependsOn) { $options.DependsOn = $DependsOn }
        [void](New-Service @options)
    } elseif ($service.PathName -ne $Command) {
        Stop-Service $Name -Force
        $result = Invoke-CimMethod $service -MethodName Change -Arguments @{ PathName = $Command }
        if ($result.ReturnValue -ne 0) { throw "更新服務 $Name 失敗（代碼 $($result.ReturnValue)）。" }
    }
    $sc = "$env:windir\System32\sc.exe"
    Invoke-Logged "設定 $Name 的帳號" $sc @('config', $Name, 'obj=', "NT SERVICE\$Name")
    Invoke-Logged "設定 $Name 自動重啟" $sc @('failure', $Name, 'reset=', '3600', 'actions=', 'restart/10000/restart/10000/restart/60000')
    Invoke-Logged "設定 $Name 自動重啟" $sc @('failureflag', $Name, '1')
}

function Initialize-Database {
    Step '準備資料庫'
    if (-not (Test-Path "$PgData\PG_VERSION")) {
        # initdb 會放棄管理員權限再執行，所以要直接授權給目前的使用者。
        $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        Grant-Access (Split-Path $PgBin) @{ $me = 'ReadAndExecute' }
        Grant-Access "$Root\data" @{ $me = 'FullControl' }
        Grant-Access $PgAdminFile @{ $me = 'Read' }
        $new = "$PgData.new"
        Remove-Tree $new
        Invoke-Logged '建立資料庫' "$PgBin\initdb.exe" @(
            '-D', $new, '-U', 'postgres', "--pwfile=$PgAdminFile", '--auth=scram-sha-256',
            '--encoding=UTF8', '--locale=C', '--locale-provider=builtin', '--builtin-locale=C.UTF-8'
        )
        $config = @(
            '', "listen_addresses = '127.0.0.1'", 'port = 5432', 'logging_collector = on',
            "log_directory = '$($Logs.Replace('\', '/'))'", "log_filename = 'postgresql-%a.log'",
            'log_truncate_on_rotation = on', 'log_rotation_age = 1d', 'log_rotation_size = 0', ''
        ) -join "`n"
        [IO.File]::AppendAllText("$new\postgresql.conf", $config)
        Move-Item $new $PgData
    }
    Set-AppService $PgService 'MockMate 資料庫' "`"$PgBin\pg_ctl.exe`" runservice -N $PgService -D `"$PgData`" -w"
    Start-Service $PgService
    Wait-Until '資料庫' 60 { & "$PgBin\pg_isready.exe" -q -h 127.0.0.1 -p 5432; $LASTEXITCODE -eq 0 }

    if ((Get-PgValue 'postgres' "select count(*) from pg_roles where rolname = 'mockmate'" -Superuser) -eq '0') {
        # 密碼是十六進位字串，不需要跳脫；寫成檔案再執行，不會出現在指令列。
        $password = ([uri](Read-Settings)['DATABASE_URL']).UserInfo.Split(':')[1]
        $file = "$Root\config\role.sql"
        [IO.File]::WriteAllText($file, "SET log_min_error_statement = panic;`nCREATE ROLE mockmate LOGIN CREATEDB PASSWORD '$password';`n")
        try { Invoke-Pg '建立資料庫帳號' 'psql' @('-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', $file) -Superuser }
        finally { Remove-Item $file }
    }
    if ((Get-PgValue 'postgres' "select count(*) from pg_database where datname = 'mockmate'") -eq '0') {
        Invoke-Pg '建立資料庫' 'psql' @('-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE DATABASE mockmate')
    }
}

function Write-ServiceConfig([string]$Name, [string]$Arguments, [string]$WorkingDirectory) {
    $exe = "$Root\services\$Name.exe"
    if (-not (Test-Path $exe) -or (Get-FileHash $exe -Algorithm SHA256).Hash -ne $Downloads.winsw.Sha256) {
        Copy-Item (Get-VerifiedFile 'winsw') $exe -Force
    }
    # HOSTNAME 與 PORT 固定寫在這裡，機器上別的同名環境變數不會讓網站對外開放。
    # 停止服務時 WinSW 會送出 Ctrl+C，worker 收到後先收尾再結束。
    $xml = @"
<service>
  <id>$Name</id>
  <name>$Name</name>
  <description>MockMate</description>
  <executable>$Node</executable>
  <arguments>--env-file=$EnvFile $Arguments</arguments>
  <workingdirectory>$WorkingDirectory</workingdirectory>
  <env name="NODE_ENV" value="production" />
  <env name="HOSTNAME" value="127.0.0.1" />
  <env name="PORT" value="3000" />
  <logpath>$Logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
  <stoptimeout>40 sec</stoptimeout>
</service>
"@
    [IO.File]::WriteAllText("$Root\services\$Name.xml", $xml)
    "`"$exe`""
}

function Switch-Release([string]$Release) {
    $previous = Get-CurrentRelease
    Step '更新資料庫並啟動'
    Stop-App
    try {
        # 保留資料移除後再安裝時沒有前一版，但一樣要先備份，所以看資料表而不是看前一版。
        if ((Get-PgValue 'mockmate' "select count(*) from pg_tables where tablename = '_prisma_migrations'") -ne '0') {
            Backup-Database 'before-update'
        }
        Invoke-AppNode '更新資料庫結構' $Release @('node_modules/prisma/build/index.js', 'migrate', 'deploy')
    } catch {
        if ($previous) { Start-App; Write-Host '更新沒有成功，已經重新啟動原本的版本。' }
        throw
    }
    $web = Write-ServiceConfig $WebService 'server.js' "$Release\.next\standalone"
    $worker = Write-ServiceConfig $WorkerService 'dist/worker.mjs' $Release
    Set-AppService $WebService 'MockMate 網站' $web @($PgService)
    Set-AppService $WorkerService 'MockMate 背景工作' $worker @($PgService)
    [IO.File]::WriteAllText("$Root\config\current-release.txt", $Release)
    Start-App
    Get-ChildItem "$Root\releases" -Directory | Where-Object { $_.FullName -notin $Release, $previous } |
        ForEach-Object { Remove-Tree $_.FullName }
}

function Assert-LoopbackOnly {
    $open = Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 3000, 5432 -and $_.LocalAddress -notin '127.0.0.1', '::1' }
    if ($open) {
        Stop-App
        throw '網站或資料庫接受了外部連線，已經先停止網站。請回報這個問題。'
    }
}

Invoke-Main (-not $NoPrompt) {
    $first = -not (Test-Path $EnvFile)
    Assert-Machine
    if ($first -and -not $NoPrompt) {
        $AdminEmail = Read-Host "`n第一位管理員的信箱（直接按 Enter 可以之後再建立）"
    }
    Initialize-Folders
    Install-Tools
    $release = Build-Release
    Update-Settings
    Initialize-Database
    Switch-Release $release
    Assert-LoopbackOnly
    $url = (Read-Settings)['APP_URL']
    Write-Host "`n完成，網站正在執行：$url" -ForegroundColor Green
    if ($AdminEmail.Trim()) { New-Admin $AdminEmail.Trim() (-not $NoPrompt) }
    if ($url -eq $LocalUrl) { Write-Host "`n目前只有這台機器連得到。測試沒問題後，執行 connect-iis.cmd 接上正式網址。" }
}
