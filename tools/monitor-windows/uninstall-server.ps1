# Removes the session monitor. Sent sessions and the list of people stay until the person says otherwise. IIS stays on.
$ErrorActionPreference = 'Stop'
$Name = 'SessionMonitor'
$Root = Join-Path $env:ProgramData $Name
try {
  $me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Hãy bấm chuột phải vào file gỡ và chọn "Run as administrator".' }
  if ((Read-Host 'Gỡ monitor khỏi máy này? Gõ GO để tiếp tục') -cne 'GO') { Write-Host 'Không gỡ gì.'; exit 0 }
  if (Get-Module -ListAvailable WebAdministration) {
    Import-Module WebAdministration
    if (Get-Website | Where-Object { $_.Name -eq $Name }) { Remove-Website $Name }
    if (Test-Path "IIS:\AppPools\$Name") { Remove-WebAppPool $Name }
  }
  Stop-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
  Remove-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue
  $app = Join-Path $env:ProgramFiles $Name
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$app\monitor.mjs") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  if (Test-Path $app) { Remove-Item $app -Recurse -Force }
  if ((Test-Path $Root) -and (Read-Host "Xóa luôn danh sách người dùng và mọi session đã gửi lên ($Root)? Gõ XOA để xóa, Enter để giữ") -ceq 'XOA') { Remove-Item $Root -Recurse -Force; Write-Host 'Đã xóa dữ liệu.' }
  Write-Host 'Đã gỡ monitor.' -ForegroundColor Green
} catch { Write-Host "Chưa gỡ xong: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
