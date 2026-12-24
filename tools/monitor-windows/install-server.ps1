# Installs or upgrades the session monitor on a Windows machine of the domain. Run through "1 - Cai may chu.cmd".
# Running it again is safe: shares and sent sessions are kept.
param(
  [string]$HostName, [string]$Thumbprint, [string]$Domain,
  [int]$Port = 4477
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
$Name = 'SessionMonitor'
$App = Join-Path $env:ProgramFiles $Name
$Data = Join-Path $env:ProgramData "$Name\data"
$Site = Join-Path $App 'site'
$Utf8 = New-Object System.Text.UTF8Encoding($false)
function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Run-Icacls { & "$env:SystemRoot\System32\icacls.exe" @args | Out-Null; if ($LASTEXITCODE) { throw "Không đặt được quyền thư mục: $args" } }

try {
  $me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Hãy bấm chuột phải vào file cài và chọn "Run as administrator".' }

  Step 'Kiểm tra máy'
  $computer = Get-CimInstance Win32_ComputerSystem
  if (-not $computer.PartOfDomain) { throw 'Máy này chưa vào domain của công ty nên không xác thực được tài khoản Windows. Hãy nhờ IT.' }
  $node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (-not (Test-Path $node)) { throw "Chưa có Node.js ở $node. Hãy cài Node.js bản LTS (file .msi), giữ nguyên thư mục mặc định, rồi chạy lại." }
  $version = (& $node --version).TrimStart('v')
  if ([int]$version.Split('.')[0] -lt 20) { throw "Node.js $version quá cũ, cần bản 20 trở lên." }
  Write-Host "Node.js $version, domain $($computer.Domain)"

  $old = $null
  $configFile = Join-Path $Data 'config.json'
  if (Test-Path $configFile) { $old = [IO.File]::ReadAllText($configFile) | ConvertFrom-Json; Write-Host 'Đã có bản cài trước: giữ nguyên dữ liệu.' }
  if (-not $Domain) {
    # The short name, as IIS puts it before the sign-in name.
    $default = if ($old) { $old.domain } else { $env:USERDOMAIN }
    $Domain = Read-Host "Tên domain đứng trước tên đăng nhập, ví dụ TENCONGTY trong TENCONGTY\an (Enter để dùng $default)"
    if (-not $Domain) { $Domain = $default }
  }
  $Domain = $Domain.Trim().TrimEnd('\')
  if ($Domain -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]*$' -or $Domain -eq $env:COMPUTERNAME) { throw "Tên domain không hợp lệ: $Domain" }
  if (-not $HostName) {
    $default = if ($old) { $old.host } else { "$($env:COMPUTERNAME).$($computer.Domain)".ToLower() }
    $HostName = Read-Host "Địa chỉ mọi người sẽ mở, không gồm https:// (Enter để dùng $default)"
    if (-not $HostName) { $HostName = $default }
  }
  $HostName = $HostName.Trim().ToLower()
  if ($HostName -notmatch '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$') { throw "Địa chỉ không hợp lệ: $HostName" }

  Step 'Chọn chứng chỉ HTTPS'
  $certs = @(Get-ChildItem Cert:\LocalMachine\My | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) })
  if (-not $Thumbprint) {
    for ($i = 0; $i -lt $certs.Count; $i++) { Write-Host "  $($i + 1). $($certs[$i].Subject) · hết hạn $($certs[$i].NotAfter.ToString('dd/MM/yyyy')) · tên: $(@($certs[$i].DnsNameList) -join ', ')" }
    if (-not $certs.Count) { Write-Host 'Máy chưa có chứng chỉ nào.' }
    $answer = Read-Host "Gõ số của chứng chỉ dành cho $HostName. Chưa có thì gõ KHONG"
    if ($answer -ceq 'KHONG') {
      Write-Host 'Không có HTTPS thì nội dung session đi qua mạng ở dạng người khác có thể đọc được. Chỉ nên dùng để chạy thử.' -ForegroundColor Yellow
      if ((Read-Host 'Gõ TOI HIEU để tiếp tục không có HTTPS') -cne 'TOI HIEU') { throw 'Đã dừng. Hãy xin IT một chứng chỉ rồi chạy lại.' }
    } else {
      $n = 0
      if (-not [int]::TryParse($answer, [ref]$n) -or $n -lt 1 -or $n -gt $certs.Count) { throw 'Số chứng chỉ không đúng.' }
      $Thumbprint = $certs[$n - 1].Thumbprint
    }
  } elseif (-not ($certs | Where-Object { $_.Thumbprint -eq $Thumbprint })) { throw 'Không tìm thấy chứng chỉ này trong Local Machine\Personal.' }
  $scheme = if ($Thumbprint) { 'https' } else { 'http' }
  $webPort = if ($Thumbprint) { 443 } else { 80 }

  Step 'Bật IIS và Windows Authentication (có thể mất vài phút)'
  if (Get-Command Install-WindowsFeature -ErrorAction SilentlyContinue) {
    $r = Install-WindowsFeature Web-Server, Web-Windows-Auth, Web-Asp-Net45, Web-Filtering, Web-Mgmt-Console, Web-Scripting-Tools
    if (-not $r.Success) { throw 'Không bật được IIS.' }
  } else {
    Enable-WindowsOptionalFeature -Online -All -NoRestart -FeatureName IIS-WebServerRole, IIS-WindowsAuthentication, IIS-ASPNET45, IIS-RequestFiltering, IIS-ManagementConsole, IIS-ManagementScriptingTools | Out-Null
  }
  Import-Module WebAdministration

  Step 'Chép chương trình'
  Stop-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
  Disable-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue | Out-Null # or its next minute starts the old copy
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$App\monitor.mjs") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  New-Item -ItemType Directory -Force -Path $App, "$Site\App_Code", $Data | Out-Null
  Copy-Item "$PSScriptRoot\monitor.mjs", "$PSScriptRoot\monitor.html" $App -Force
  Copy-Item "$PSScriptRoot\MonitorProxy.cs" "$Site\App_Code" -Force
  if ($old) { $secret = $old.secret } else {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create(); $random.GetBytes($bytes); $random.Dispose()
    $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  }

  Step 'Đặt quyền thư mục'
  # By number, since the names of these accounts differ with the language of Windows: SYSTEM, Administrators, LOCAL SERVICE.
  Run-Icacls (Split-Path $Data) /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M'
  Run-Icacls $Site /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'
  $config = @{ domain = $Domain; secret = $secret; host = $HostName } | ConvertTo-Json
  [IO.File]::WriteAllText($configFile, $config, $Utf8)
  $web = [IO.File]::ReadAllText("$PSScriptRoot\web.config").Replace('__PORT__', "$Port").Replace('__SECRET__', $secret)
  [IO.File]::WriteAllText("$Site\web.config", $web, $Utf8)

  Step 'Cho monitor chạy nền'
  $arguments = "/d /c `"`"$node`" `"$App\monitor.mjs`" --port $Port --data `"$Data`" >> `"$Data\monitor.log`" 2>&1`""
  $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" -Argument $arguments -WorkingDirectory $App
  # At start-up, and every minute in case it stopped; a second copy is not started while one runs.
  $triggers = @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)))
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $account = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
  Register-ScheduledTask -TaskName $Name -Action $action -Trigger $triggers -Settings $settings -Principal $account -Force | Out-Null
  Start-ScheduledTask -TaskName $Name

  Step 'Tạo trang trong IIS'
  if (-not (Test-Path "IIS:\AppPools\$Name")) { New-WebAppPool $Name | Out-Null }
  Set-ItemProperty "IIS:\AppPools\$Name" managedRuntimeVersion 'v4.0'
  Set-ItemProperty "IIS:\AppPools\$Name" managedPipelineMode 'Integrated'
  Run-Icacls $Site /grant "IIS AppPool\${Name}:(OI)(CI)RX"
  if (Get-Website | Where-Object { $_.Name -eq $Name }) { Remove-Website $Name }
  if ($Thumbprint) {
    New-Website -Name $Name -PhysicalPath $Site -ApplicationPool $Name -HostHeader $HostName -Port 443 -Ssl -SslFlags 1 | Out-Null
    (Get-WebBinding -Name $Name -Protocol https).AddSslCertificate($Thumbprint, 'My')
  } else { New-Website -Name $Name -PhysicalPath $Site -ApplicationPool $Name -HostHeader $HostName -Port 80 | Out-Null }
  $auth = '/system.webServer/security/authentication'
  Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Location $Name -Filter "$auth/anonymousAuthentication" -Name enabled -Value $false
  Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Location $Name -Filter "$auth/windowsAuthentication" -Name enabled -Value $true
  Start-Website $Name

  Step 'Mở tường lửa cho mạng công ty'
  Remove-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $Name -Direction Inbound -Protocol TCP -LocalPort $webPort -Profile Domain -Action Allow | Out-Null

  Step 'Kiểm tra'
  $code = 0
  for ($i = 0; $i -lt 20 -and $code -ne 403; $i++) {
    Start-Sleep -Seconds 1
    try { $code = [int](Invoke-WebRequest "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 5).StatusCode } catch { if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode } }
  }
  # 403 is right: it runs, and refuses whoever does not come through IIS.
  if ($code -ne 403) { throw "Monitor chưa chạy đúng (mã $code). Xem nhật ký: $Data\monitor.log" }
  Write-Host 'Monitor đang chạy và từ chối kết nối không qua IIS.'

  [IO.File]::WriteAllText("$PSScriptRoot\may-nguoi-dung\server.txt", "${scheme}://$HostName", $Utf8)
  Write-Host "`nCÀI XONG" -ForegroundColor Green
  Write-Host "1. Từ một máy KHÁC, đăng nhập Windows bằng một tài khoản $Domain và mở: ${scheme}://$HostName"
  Write-Host "2. Chép thư mục này cho mọi người: $PSScriptRoot\may-nguoi-dung"
} catch {
  Write-Host "`nCHƯA CÀI XONG: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
