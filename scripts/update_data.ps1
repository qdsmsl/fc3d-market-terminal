# 福彩3D 开奖数据更新（纯 PowerShell，无需安装 Python）
# 用法： powershell -NoProfile -ExecutionPolicy Bypass -File scripts\update_data.ps1
#       加 -Quick 只拉最近 2000 期
param([switch]$Quick)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$DataDir = Join-Path $Root 'data'
if (!(Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir | Out-Null }

$Base = 'https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice?name=3d&issueCount=&issueStart=&issueEnd=&dayStart=&dayEnd=&pageNo={0}&pageSize={1}&week=&systemType=PC'
$Headers = @{
  'Referer'          = 'https://www.cwl.gov.cn/ygkj/wqkjgg/3d/'
  'User-Agent'       = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  'Accept'           = 'application/json, text/javascript, */*; q=0.01'
  'X-Requested-With' = 'XMLHttpRequest'
}
$PageSize = 2000

function Get-Page([int]$page, [int]$size) {
  $url = $Base -f $page, $size
  for ($i = 1; $i -le 4; $i++) {
    try {
      $r = Invoke-WebRequest -Uri $url -Headers $Headers -TimeoutSec 30 -UseBasicParsing
      return ($r.Content | ConvertFrom-Json)
    } catch {
      Write-Host ("  重试 {0}/4：{1}" -f $i, $_.Exception.Message) -ForegroundColor DarkYellow
      Start-Sleep -Seconds (1 * $i)
    }
  }
  throw "接口请求失败 page=$page"
}

Write-Host '============================================'
Write-Host '  福彩3D 开奖数据更新（来源：中国福彩官网）'
Write-Host '============================================'

$meta = Get-Page 1 1
$total = [int]$meta.total
Write-Host ("官方总期数：{0}" -f $total)

$pages = [Math]::Ceiling($total / $PageSize)
if ($Quick) { $pages = 1 }

$all = @{}
for ($p = 1; $p -le $pages; $p++) {
  Write-Host ("拉取第 {0}/{1} 页 ..." -f $p, $pages)
  $js = Get-Page $p $PageSize
  foreach ($it in $js.result) {
    $code = ([string]$it.code).Trim()
    $red = ([string]$it.red) -replace ' ', ''
    $parts = $red.Split(',') | Where-Object { $_ -ne '' }
    if ($code -eq '' -or $parts.Count -ne 3) { continue }
    $nums = @()
    foreach ($x in $parts) { $nums += [int]$x }
    if ($nums.Count -ne 3) { continue }
    $date = ([string]$it.date).Split('(')[0].Trim()
    $sales = 0
    if ($it.sales) { $sales = [long]$it.sales }
    $all[$code] = [pscustomobject]@{ code = $code; date = $date; a = $nums[0]; b = $nums[1]; c = $nums[2]; sales = $sales }
  }
  Start-Sleep -Milliseconds 600
}

$rows0 = $all.Values | Sort-Object code
if ($rows0.Count -eq 0) { throw '未取得任何数据，请检查网络。' }

# -Quick 时把旧数据里更早的期数合并进来，避免只留最近 2000 期
if ($Quick) {
  $oldPath = Join-Path $DataDir 'data.js'
  if (Test-Path $oldPath) {
    $oldTxt = [IO.File]::ReadAllText($oldPath)
    $ms = [regex]::Matches($oldTxt, '\["([0-9A-Za-z]+)","([^"]*)",([0-9]),([0-9]),([0-9]),([0-9]*)\]')
    foreach ($m in $ms) {
      $code = $m.Groups[1].Value
      if ($all.ContainsKey($code)) { continue }
      $all[$code] = [pscustomobject]@{
        code = $code; date = $m.Groups[2].Value
        a = [int]$m.Groups[3].Value; b = [int]$m.Groups[4].Value; c = [int]$m.Groups[5].Value
        sales = [long]$m.Groups[6].Value
      }
    }
    Write-Host ('  已合并本地历史：{0} 期' -f $all.Count)
  }
}

$rows = $all.Values | Sort-Object code

# --- CSV（UTF-8 BOM，Excel 直接双击打开） ---
$csvPath = Join-Path $DataDir '3d_history.csv'
$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine('期号,日期,百位,十位,个位,和值,跨度,形态,销售额')
foreach ($r in $rows) {
  $s = $r.a + $r.b + $r.c
  $span = ($r.a, $r.b, $r.c | Measure-Object -Maximum).Maximum - ($r.a, $r.b, $r.c | Measure-Object -Minimum).Minimum
  if ($r.a -eq $r.b -and $r.b -eq $r.c) { $shape = '豹子' }
  elseif ($r.a -eq $r.b -or $r.b -eq $r.c -or $r.a -eq $r.c) { $shape = '组三' }
  else { $shape = '组六' }
  [void]$sb.AppendLine(('{0},{1},{2},{3},{4},{5},{6},{7},{8}' -f $r.code, $r.date, $r.a, $r.b, $r.c, $s, $span, $shape, $r.sales))
}
[IO.File]::WriteAllText($csvPath, $sb.ToString(), (New-Object System.Text.UTF8Encoding($true)))

# --- data.js（紧凑数组） ---
$jsPath = Join-Path $DataDir 'data.js'
$updated = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
$body = New-Object System.Text.StringBuilder
[void]$body.Append('window.LOTTERY_DATA={"name":"福彩3D","source":"中国福利彩票发行管理中心","updated":"')
[void]$body.Append($updated)
[void]$body.Append('","count":')
[void]$body.Append($rows.Count)
[void]$body.Append(',"rows":[')
$first = $true
foreach ($r in $rows) {
  if (!$first) { [void]$body.Append(',') }
  $first = $false
  [void]$body.Append(('["{0}","{1}",{2},{3},{4},{5}]' -f $r.code, $r.date, $r.a, $r.b, $r.c, $r.sales))
}
[void]$body.Append(']};')
[void]$body.AppendLine()
[IO.File]::WriteAllText($jsPath, $body.ToString(), (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host ('完成：{0} 期   {1} ~ {2}' -f $rows.Count, $rows[0].code, $rows[$rows.Count - 1].code) -ForegroundColor Green
Write-Host ('  ' + $jsPath)
Write-Host ('  ' + $csvPath)
