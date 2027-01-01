# 启动 3D 行情终端：起本地服务 + 打开浏览器
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$PSExe = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
if (!(Test-Path $PSExe)) { $PSExe = 'powershell.exe' }
$Server = Join-Path $Root 'scripts\server.ps1'

function Test-App([int]$p) {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$p/api/ping" -UseBasicParsing -TimeoutSec 2
    return ($r.Content -match '3d-market')
  } catch { return $false }
}

function Test-Free([int]$p) {
  try {
    $c = New-Object Net.Sockets.TcpClient
    $c.Connect('127.0.0.1', $p)
    $c.Close()
    return $false
  } catch { return $true }
}

$port = 0
$reuse = $false
foreach ($p in 8765..8775) {
  if (Test-App $p) { $port = $p; $reuse = $true; break }
  if (Test-Free $p) { $port = $p; break }
}

if ($port -eq 0) {
  # 端口全被占，退回直接打开本地文件（在线更新按钮会不可用）
  Start-Process "file:///$($Root.Replace('\', '/'))/index.html"
  exit 0
}

if (!$reuse) {
  Start-Process $PSExe -WindowStyle Minimized -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$Server`"", '-Port', "$port"
  )
  $ready = $false
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 300
    if (Test-App $port) { $ready = $true; break }
  }
  if (!$ready) {
    Start-Process "file:///$($Root.Replace('\', '/'))/index.html"
    exit 0
  }
}

Start-Process "http://127.0.0.1:$port/index.html"
