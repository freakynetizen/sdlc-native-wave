# Installs the command session-monitor and the tool that sends shared sessions, for the person signed in. Needs no administrator.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$App = Join-Path $env:LOCALAPPDATA 'SessionMonitor'
$Desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Chia sẻ session Claude.lnk'
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'SessionMonitor.lnk'
# This folder is on the path of every user since Windows 10, so the path itself stays as it is.
$Commands = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps'
$PowerShell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
function Stop-Watcher {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$App\share.mjs") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
}
try {
  if ($Remove) {
    Stop-Watcher
    Remove-Item $Desktop, $Startup, "$Commands\session-monitor.cmd", "$Commands\session-monitor" -Force -ErrorAction SilentlyContinue
    if (Test-Path $App) { Remove-Item $App -Recurse -Force }
    Write-Host 'Đã gỡ. Nếu chưa tắt chia sẻ, các phiên đã gửi vẫn còn trên máy chủ. Tắt ở trang monitor, nút Chia sẻ.' -ForegroundColor Green
    exit 0
  }
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not $node) { throw 'Máy chưa có Node.js. Hãy cài Node.js bản LTS rồi chạy lại.' }
  if ([int](& $node --version).TrimStart('v').Split('.')[0] -lt 20) { throw 'Node.js quá cũ, cần bản 20 trở lên.' }
  if (-not (Test-Path "$env:SystemRoot\System32\curl.exe")) { throw 'Windows này quá cũ (thiếu curl.exe). Cần Windows 10 bản 1803 trở lên.' }
  if (-not (Test-Path "$PSScriptRoot\server.txt")) { throw 'Thiếu file server.txt. Hãy chép lại thư mục may-nguoi-dung từ máy chủ sau khi cài máy chủ xong.' }
  Stop-Watcher
  New-Item -ItemType Directory -Force -Path $App | Out-Null
  Copy-Item "$PSScriptRoot\share.mjs", "$PSScriptRoot\server.txt" $App -Force
  New-Item -ItemType Directory -Force -Path $Commands | Out-Null
  Copy-Item "$PSScriptRoot\session-monitor.cmd", "$PSScriptRoot\session-monitor" $Commands -Force
  $shell = New-Object -ComObject WScript.Shell
  # Saved under a plain name first: this old component cannot write a file name with Vietnamese letters.
  $plain = Join-Path $App 'desktop.lnk'
  $link = $shell.CreateShortcut($plain)
  $link.TargetPath = "$env:SystemRoot\System32\cmd.exe"
  $link.Arguments = "/k chcp 65001 >nul & `"$node`" `"$App\share.mjs`" share"
  $link.Save()
  Move-Item $plain $Desktop -Force
  $link = $shell.CreateShortcut($Startup)
  $link.TargetPath = $PowerShell
  $link.Arguments = "-NoProfile -WindowStyle Hidden -Command `"& '$($node.Replace("'", "''"))' '$("$App\share.mjs".Replace("'", "''"))' --watch 2>> '$("$App\share.log".Replace("'", "''"))'`""
  $link.WindowStyle = 7
  $link.Save()
  Start-Process $Startup
  Write-Host 'CÀI XONG. Trên màn hình có biểu tượng "Chia sẻ session Claude".' -ForegroundColor Green
  Write-Host 'Xem số liệu: mở một cửa sổ dòng lệnh MỚI rồi gõ session-monitor'
  if (($env:Path -split ';').TrimEnd('\') -notcontains $Commands) { Write-Host "Máy này không tìm lệnh trong $Commands. Hãy nhờ IT thêm thư mục đó vào Path của bạn." -ForegroundColor Yellow }
} catch { Write-Host "CHƯA CÀI XONG: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
