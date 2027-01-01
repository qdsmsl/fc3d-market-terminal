# 福彩3D 行情终端 · 本地数据服务
# 作用：把 E:\3D 静态页面跑在 127.0.0.1，并提供 /api/update 在线抓取官方开奖数据
param([int]$Port = 8765)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$PSExe = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
if (!(Test-Path $PSExe)) { $PSExe = 'powershell.exe' }

$Types = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.csv'  = 'text/csv; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.ico'  = 'image/x-icon'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
try { $listener.Start() } catch {
  Write-Host "端口 $Port 启动失败：$($_.Exception.Message)"
  exit 1
}

try { $Host.UI.RawUI.WindowTitle = "3D 行情 · 本地服务 127.0.0.1:$Port（关闭即停止）" } catch { }

Write-Host "3D 行情终端 · 本地数据服务已启动"
Write-Host "  地址：http://127.0.0.1:$Port/"
Write-Host "  关闭此窗口即停止服务"

function Send-Bytes($res, [byte[]]$bytes, [string]$type, [int]$code) {
  $res.StatusCode = $code
  $res.ContentType = $type
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.OutputStream.Close()
}

function Send-Json($res, $obj, [int]$code) {
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes($json)) 'application/json; charset=utf-8' $code
}

while ($listener.IsListening) {
  $ctx = $null
  try { $ctx = $listener.GetContext() } catch { break }
  $res = $ctx.Response
  try {
    $res.Headers.Add('Access-Control-Allow-Origin', '*')
    $res.Headers.Add('Cache-Control', 'no-store')

    if ($ctx.Request.HttpMethod -eq 'OPTIONS') {
      $res.StatusCode = 204
      $res.OutputStream.Close()
      continue
    }

    $path = $ctx.Request.Url.AbsolutePath

    if ($path -eq '/api/ping') {
      Send-Json $res @{ ok = $true; app = '3d-market'; port = $Port } 200
      continue
    }

    if ($path -eq '/api/notes') {
      $notePath = Join-Path $Root 'data\notes.txt'
      if ($ctx.Request.HttpMethod -eq 'POST') {
        $sr = New-Object IO.StreamReader($ctx.Request.InputStream, [Text.Encoding]::UTF8)
        $body = $sr.ReadToEnd()
        $sr.Close()
        [IO.File]::WriteAllText($notePath, $body, (New-Object Text.UTF8Encoding($false)))
        Send-Json $res @{ ok = $true; bytes = $body.Length } 200
      } else {
        $text = ''
        if (Test-Path $notePath) { $text = [IO.File]::ReadAllText($notePath, [Text.Encoding]::UTF8) }
        Send-Json $res @{ ok = $true; text = $text } 200
      }
      continue
    }

    if ($path -eq '/api/update') {
      $upd = Join-Path $Root 'scripts\update_data.ps1'
      if (!(Test-Path $upd)) { Send-Json $res @{ ok = $false; error = '缺少 scripts/update_data.ps1' } 500; continue }

      $log = ''
      $code = 1
      try {
        $log = (& $PSExe -NoProfile -ExecutionPolicy Bypass -File $upd 2>&1 | Out-String)
        $code = $LASTEXITCODE
      } catch {
        $log = $_.Exception.Message
        $code = 1
      }

      $jsPath = Join-Path $Root 'data\data.js'
      $txt = ''
      if (Test-Path $jsPath) { $txt = [IO.File]::ReadAllText($jsPath) }
      $mc = [regex]::Match($txt, '"count":(\d+)')
      $rows = [regex]::Matches($txt, '\["([0-9A-Za-z]+)","([^"]*)",(\d),(\d),(\d),(\d*)\]')
      $lastRow = $null
      if ($rows.Count -gt 0) { $lastRow = $rows[$rows.Count - 1] }

      if ($code -ne 0 -or !$mc.Success -or !$lastRow) {
        Send-Json $res @{ ok = $false; error = '抓取失败，请检查网络或代理'; log = $log.Trim() } 502
        continue
      }

      Send-Json $res @{
        ok      = $true
        count   = [int]$mc.Groups[1].Value
        last    = $lastRow.Groups[1].Value
        date    = $lastRow.Groups[2].Value
        nums    = @([int]$lastRow.Groups[3].Value, [int]$lastRow.Groups[4].Value, [int]$lastRow.Groups[5].Value)
        updated = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
      } 200
      continue
    }

    $rel = [Uri]::UnescapeDataString($path.TrimStart('/'))
    if ($rel -eq '') { $rel = 'index.html' }
    if ($rel -match '\.\.') { Send-Bytes $res ([byte[]]@(0)) 'text/plain' 400; continue }
    $full = Join-Path $Root ($rel -replace '/', '\')
    if (!(Test-Path $full) -or (Test-Path $full -PathType Container)) {
      Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes('404 not found')) 'text/plain; charset=utf-8' 404
      continue
    }
    $ext = [IO.Path]::GetExtension($full).ToLower()
    $type = 'application/octet-stream'
    if ($Types.ContainsKey($ext)) { $type = $Types[$ext] }
    Send-Bytes $res ([IO.File]::ReadAllBytes($full)) $type 200
  } catch {
    try { Send-Json $res @{ ok = $false; error = $_.Exception.Message } 500 } catch { }
  }
}
