# 讓既有的 IIS 網站把連線轉給 MockMate。只動實體路徑等於 SiteRoot 的那一個網站，
# 不改繫結、憑證、應用程式集區與其他網站。
param([string]$Url = '', [string]$SiteRoot = 'C:\interview', [switch]$NoPrompt)
. "$PSScriptRoot\common.ps1"

function Get-FullPath([string]$Path) {
    [IO.Path]::GetFullPath([Environment]::ExpandEnvironmentVariables($Path)).TrimEnd('\')
}

function Find-Site {
    $wanted = Get-FullPath $SiteRoot
    $sites = @((Get-IisConfig).SelectNodes('//sites/site') | Where-Object {
            $vdir = $_.SelectSingleNode("application[@path='/']/virtualDirectory[@path='/']")
            $vdir -and (Get-FullPath $vdir.physicalPath) -eq $wanted
        })
    if ($sites.Count -ne 1) {
        throw "根目錄是 $wanted 的 IIS 網站有 $($sites.Count) 個，要剛好一個才能繼續。沒有做任何變更。"
    }
    $sites[0]
}

# 繫結格式是「IP:連接埠:主機名稱」，IPv6 位址在方括號裡，所以從右邊切。
function Get-HttpsBindings($Site) {
    $Site.SelectNodes("bindings/binding[@protocol='https']") | ForEach-Object {
        if ($_.bindingInformation -match '^(.*):(\d+):([^:]*)$' -and $Matches[2] -eq '443') {
            [pscustomobject]@{ Ip = $Matches[1]; HostName = $Matches[3] }
        }
    }
}

function Test-BindingHost([string]$Pattern, [string]$HostName) {
    -not $Pattern -or $Pattern -eq $HostName -or
    ($Pattern.StartsWith('*.') -and $HostName.Substring($HostName.IndexOf('.') + 1) -eq $Pattern.Substring(2))
}

function Install-IisModules {
    foreach ($item in @('RewriteModule', 'rewrite', 'URL Rewrite'), @('ApplicationRequestRouting', 'arr', 'Application Request Routing')) {
        if ((Get-IisConfig).SelectSingleNode("//globalModules/add[@name='$($item[0])']")) { continue }
        $msi = Get-VerifiedFile $item[1]
        $process = Start-Process msiexec.exe "/i `"$msi`" /qn /norestart /l*v `"$Logs\iis-$($item[1]).log`"" -Wait -PassThru
        if ($process.ExitCode -notin 0, 3010) { throw "安裝 IIS 的 $($item[2]) 失敗（代碼 $($process.ExitCode)）。" }
        if (-not (Get-IisConfig).SelectSingleNode("//globalModules/add[@name='$($item[0])']")) { throw "IIS 沒有載入 $($item[2])。" }
    }
}

Invoke-Main (-not $NoPrompt) {
    if (-not (Get-CurrentRelease)) { throw '還沒有安裝 MockMate，請先執行 install.cmd。' }
    $site = Find-Site
    $bindings = @(Get-HttpsBindings $site)
    if (-not $Url) {
        $named = @($bindings | Where-Object { $_.HostName -and -not $_.HostName.StartsWith('*') })
        $suggested = if ($named) { $named[0].HostName } else { '' }
        $hint = if ($suggested) { "，直接按 Enter 使用 $suggested" } else { '' }
        $Url = (Read-Host "網站的網域（例如 interview.example.edu$hint）").Trim()
        if (-not $Url) { $Url = $suggested }
    }
    if ($Url -notmatch '^https?://') { $Url = "https://$Url" }
    $uri = $null
    if (-not [uri]::TryCreate($Url, 'Absolute', [ref]$uri) -or $uri.Scheme -ne 'https' -or -not $uri.IsDefaultPort -or
        $uri.PathAndQuery -ne '/' -or $uri.Host -notmatch '^[a-z0-9-]+(\.[a-z0-9-]+)+$') {
        throw '網址要是 https 的網域，後面不能有路徑或連接埠。'
    }
    $hostName = $uri.Host
    $binding = $bindings | Where-Object { Test-BindingHost $_.HostName $hostName } | Select-Object -First 1
    if (-not $binding) { throw "IIS 網站「$($site.name)」沒有符合 $hostName 的 HTTPS（443）繫結。沒有做任何變更。" }

    Step "設定 IIS 網站「$($site.name)」"
    $stamp = Get-Date -Format yyyyMMdd-HHmmss
    Invoke-AppCmd '備份 IIS 設定' @('add', 'backup', "MockMate-$stamp")
    Write-Host "IIS 設定已備份，名稱是 MockMate-$stamp"
    Install-IisModules

    $webConfig = Join-Path (Get-FullPath $SiteRoot) 'web.config'
    $previous = $null
    if (Test-OurWebConfig $webConfig) { $previous = [IO.File]::ReadAllBytes($webConfig) }
    else {
        Disconnect-Iis
        $original = ''
        if (Test-Path $webConfig) {
            $original = "$Backups\web.config.$stamp"
            Copy-Item $webConfig $original
            Write-Host "原本的 web.config 已備份到 $original"
        }
        @{ site = $site.name; siteRoot = (Get-FullPath $SiteRoot); originalWebConfig = $original } |
            ConvertTo-Json | Out-File $IisState -Encoding utf8
    }

    try {
        # 這兩段 IIS 不准寫在 web.config，所以寫進 applicationHost.config，但限定在這個網站。
        # 來源 IP 不帶連接埠：程式用它計算登入次數，帶了連接埠每次連線都會被當成不同的人。
        # 關掉快取：每個人看到的內容不同。
        $proxy = @('enabled:true', 'preserveHostHeader:true', 'includePortInXForwardedFor:false',
            'reverseRewriteHostInResponseHeaders:false', 'arrResponseHeader:false', 'timeout:00:05:00', 'cache.enabled:false')
        Invoke-AppCmd '啟用轉送' (@('set', 'config', $site.name, '-section:system.webServer/proxy') +
            ($proxy | ForEach-Object { "/$_" }) + '/commit:apphost')
        $variables = '-section:system.webServer/rewrite/allowedServerVariables'
        Invoke-AppCmd '允許設定來源協定' @('clear', 'config', $site.name, $variables, '/commit:apphost')
        Invoke-AppCmd '允許設定來源協定' @('set', 'config', $site.name, $variables, "/+[name='HTTP_X_FORWARDED_PROTO']", '/commit:apphost')
        $template = [IO.File]::ReadAllText("$PSScriptRoot\web.config.template")
        [IO.File]::WriteAllText($webConfig, $template.Replace('__HOST__', $hostName))

        $ip = if ($binding.Ip -in '', '*') { '127.0.0.1' } else { $binding.Ip }
        Wait-Until 'IIS 轉送' 60 {
            # -k：只確認轉送，這裡不檢查憑證。
            (& curl.exe -sk --noproxy '*' --max-time 10 --resolve "${hostName}:443:$ip" "https://$hostName/api/health") -match '"ok":true'
        }
    } catch {
        if ($previous) { [IO.File]::WriteAllBytes($webConfig, $previous) } else { Disconnect-Iis }
        Write-Host '接上 IIS 沒有成功，已經還原這個網站的設定。'
        throw
    }

    Step '換成正式網址'
    $settings = Read-Settings
    $settings['APP_URL'] = "https://$hostName"
    Save-Settings $settings
    Stop-App
    Start-App
    Write-Host "`n完成。請用自己的手機（關掉 Wi-Fi）開啟 https://$hostName 確認。" -ForegroundColor Green
    Write-Host "之後都用這個網址登入，$LocalUrl 只能看，不能登入。"
}
