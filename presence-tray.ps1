# presence-tray.ps1 — Claude Code Discord presence 트레이 아이콘 (Windows PowerShell 5.1, 추가 설치 없음)
#
#   powershell -NoProfile -WindowStyle Hidden -File presence-tray.ps1          ← 트레이 실행 (기본)
#   powershell -NoProfile -File presence-tray.ps1 -Action status|start|restart|hide|show|autostart-on|autostart-off
#
# 트레이는 데몬의 /health 를 3초마다 읽어 아이콘 색과 툴팁으로 보여 준다.
#   초록 = 카드 표시 중 · 회청 = 작업 중인 세션 없음(대기 카드) · 회색 = 카드 숨김 · 주황 = Discord 연결 안 됨 · 빨강 = 데몬 꺼짐
# 메뉴: 카드 숨기기 / 데몬 (재)시작 / 로그 열기 / 로그인 시 자동 시작 / 트레이 종료.
# 카드 숨기기는 ~/.claude-presence/paused 파일을 만들고 지운다 — presence-daemon.js 가 이를 보고 카드를 지운다.
# 트레이를 끄더라도 데몬은 계속 돈다 (데몬 수명은 트레이와 무관).
# ⚠️ 이 파일은 UTF-8 (BOM 포함)으로 저장해야 한다. PowerShell 5.1 은 BOM 이 없으면 한글을 깨뜨린다.

param(
  [ValidateSet('tray', 'status', 'start', 'restart', 'hide', 'show', 'autostart-on', 'autostart-off')]
  [string]$Action = 'tray'
)

$PresenceDir = Join-Path $env:USERPROFILE '.claude-presence'
$ConfigPath  = Join-Path $PresenceDir 'config.json'
$LogPath     = Join-Path $PresenceDir 'daemon.log'
$PausePath   = Join-Path $PresenceDir 'paused'
$Wrapper     = Join-Path $PSScriptRoot 'presence-daemon.js'
$ShortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'Claude Presence.lnk'

function Get-PresenceConfig {
  try { Get-Content $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { [pscustomobject]@{} }
}

function Get-DaemonPort {
  $c = Get-PresenceConfig
  if ($c.daemonPort) { [int]$c.daemonPort } else { 19452 }
}

# 데몬 상태. 꺼져 있으면 $null.
function Get-DaemonHealth {
  try { Invoke-RestMethod -Uri "http://127.0.0.1:$(Get-DaemonPort)/health" -TimeoutSec 2 } catch { $null }
}

function Test-CardHidden { Test-Path $PausePath }

# 래퍼(presence-daemon.js)를 거쳐 데몬을 띄운다 — presence-hook.js 의 ensureDaemon 과 같은 방식, 출력은 daemon.log 에 쌓는다.
function Start-PresenceDaemon {
  if (Get-DaemonHealth) { return $true }
  $c = Get-PresenceConfig
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node -or -not $c.daemonPath -or -not (Test-Path $c.daemonPath)) { return $false }
  $line = '""{0}" "{1}" "{2}" >> "{3}" 2>&1"' -f $node, $Wrapper, $c.daemonPath, $LogPath
  Start-Process -FilePath $env:ComSpec -ArgumentList '/d', '/c', $line -WindowStyle Hidden
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 300
    if (Get-DaemonHealth) { return $true }
  }
  return $false
}

function Stop-PresenceDaemon {
  if (-not (Get-DaemonHealth)) { return }
  & claude-presence stop *> $null
  for ($i = 0; $i -lt 20; $i++) {
    if (-not (Get-DaemonHealth)) { return }
    Start-Sleep -Milliseconds 250
  }
}

# 데몬 응답에는 charset 이 없어 Invoke-RestMethod(5.1)는 Latin-1 로 읽어 한글을 깨뜨린다 — UTF-8 로 직접 읽는다.
function Get-DaemonSessions {
  try {
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [Text.Encoding]::UTF8
    @($wc.DownloadString("http://127.0.0.1:$(Get-DaemonPort)/sessions") | ConvertFrom-Json)
  } catch { @() }
}

# JSON 을 UTF-8 바이트로 보낸다 — 문자열로 보내면 PowerShell 5.1 이 한글을 깨뜨리거나 BOM 을 붙여 데몬이 Invalid JSON 을 낸다.
function Send-DaemonJson([string]$path, $body) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress))
  try { [void](Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$(Get-DaemonPort)$path" -Body $bytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 2) } catch { }
}

# 데몬은 세션 목록을 메모리에만 둔다. 재시작 전에 받아 두었다가 다시 등록한다 — 안 그러면
# 긴 명령을 돌리는 중인 세션(다음 hook 까지 신호가 없음)이 재시작 뒤 한동안 카드에서 사라진다.
function Restart-PresenceDaemon {
  $sessions = Get-DaemonSessions
  Stop-PresenceDaemon
  $ok = Start-PresenceDaemon
  if ($ok) {
    foreach ($s in $sessions) {
      Send-DaemonJson "/sessions/$($s.sessionId)/start" @{ pid = [int]$s.pid; projectPath = $s.projectPath }
      Send-DaemonJson "/sessions/$($s.sessionId)/activity" @{ details = $s.details; smallImageKey = $s.smallImageKey; smallImageText = $s.smallImageText }
    }
  }
  $ok
}

function Set-CardHidden([bool]$hidden) {
  if ($hidden) {
    New-Item -ItemType Directory -Force -Path $PresenceDir | Out-Null
    New-Item -ItemType File -Force -Path $PausePath | Out-Null
  } else {
    Remove-Item -Force -ErrorAction SilentlyContinue $PausePath
  }
}

function Test-Autostart { Test-Path $ShortcutPath }

# 로그인 시 자동 시작 = 시작 프로그램 폴더의 바로가기 (관리자 권한 불필요).
function Set-Autostart([bool]$enabled) {
  if (-not $enabled) { Remove-Item -Force -ErrorAction SilentlyContinue $ShortcutPath; return }
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut($ShortcutPath)
  $lnk.TargetPath = (Get-Command powershell.exe).Source
  $lnk.Arguments = '-NoProfile -WindowStyle Hidden -File "{0}"' -f $PSCommandPath
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.WindowStyle = 7   # 최소화로 시작 — 콘솔이 번쩍이지 않게
  $lnk.Description = 'Claude Code Discord presence tray'
  $lnk.Save()
}

function Format-Uptime([int]$seconds) {
  $t = [TimeSpan]::FromSeconds($seconds)
  if ($t.TotalHours -ge 1) { '{0}h {1:00}m' -f [int][Math]::Floor($t.TotalHours), $t.Minutes } else { '{0}m' -f $t.Minutes }
}

# 상태 → 아이콘 종류와 한 줄 설명.
function Get-PresenceState {
  $h = Get-DaemonHealth
  if (-not $h) { return @{ Kind = 'down'; Text = '데몬 꺼짐' } }
  $tail = '세션 {0}개 · 가동 {1}' -f $h.sessions, (Format-Uptime $h.uptime)
  if (-not $h.connected) { return @{ Kind = 'disconnected'; Text = "Discord 연결 안 됨 · $tail" } }
  if (Test-CardHidden)   { return @{ Kind = 'hidden'; Text = "카드 숨김 · $tail" } }
  if ($h.sessions -eq 0) { return @{ Kind = 'empty'; Text = "대기 카드 표시 중 · $tail" } }
  return @{ Kind = 'showing'; Text = "카드 표시 중 · $tail" }
}

switch ($Action) {
  'status'        { (Get-PresenceState).Text; return }
  'start'         { if (Start-PresenceDaemon) { '데몬 실행 중' } else { '데몬을 띄우지 못함' }; return }
  'restart'       { if (Restart-PresenceDaemon) { '데몬 재시작됨' } else { '데몬을 띄우지 못함' }; return }
  'hide'          { Set-CardHidden $true;  '카드 숨김'; return }
  'show'          { Set-CardHidden $false; '카드 표시'; return }
  'autostart-on'  { Set-Autostart $true;  "자동 시작 등록: $ShortcutPath"; return }
  'autostart-off' { Set-Autostart $false; '자동 시작 해제'; return }
}

# ---- 트레이 ------------------------------------------------------------------
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

# 이미 떠 있으면 하나만 둔다.
$created = $false
$script:Mutex = New-Object System.Threading.Mutex($true, 'Local\ClaudePresenceTray', [ref]$created)
if (-not $created) { return }

[void](Start-PresenceDaemon)

function New-DotIcon([int]$r, [int]$g, [int]$b) {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $gfx.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $gfx.Clear([System.Drawing.Color]::Transparent)
  $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb($r, $g, $b))
  $gfx.FillEllipse($brush, 2, 2, 12, 12)
  $brush.Dispose(); $gfx.Dispose()
  [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

$script:Icons = @{
  showing      = New-DotIcon 87 242 135
  empty        = New-DotIcon 120 140 170
  hidden       = New-DotIcon 128 128 128
  disconnected = New-DotIcon 250 166 26
  down         = New-DotIcon 237 66 69
}

$script:Tray = New-Object System.Windows.Forms.NotifyIcon
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$script:StatusItem = $menu.Items.Add('상태 확인 중…'); $script:StatusItem.Enabled = $false
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$script:HideItem = $menu.Items.Add('카드 숨기기')
$script:RestartItem = $menu.Items.Add('데몬 (재)시작')
$logItem = $menu.Items.Add('로그 열기')
$script:AutoItem = $menu.Items.Add('로그인 시 자동 시작')
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$exitItem = $menu.Items.Add('트레이 종료')
$script:Tray.ContextMenuStrip = $menu

function Update-Tray {
  $s = Get-PresenceState
  $script:Tray.Icon = $script:Icons[$s.Kind]
  $tip = "Claude Presence · $($s.Text)"
  $script:Tray.Text = if ($tip.Length -gt 63) { $tip.Substring(0, 63) } else { $tip }   # NotifyIcon 툴팁 한도
  $script:StatusItem.Text = $s.Text
  $script:HideItem.Checked = Test-CardHidden
  $script:AutoItem.Checked = Test-Autostart
}

$script:HideItem.add_Click({ Set-CardHidden (-not (Test-CardHidden)); Update-Tray })
$script:RestartItem.add_Click({
  $script:StatusItem.Text = '데몬 재시작 중…'
  [void](Restart-PresenceDaemon)
  Update-Tray
})
$logItem.add_Click({ if (Test-Path $LogPath) { Start-Process notepad.exe $LogPath } })
$script:AutoItem.add_Click({ Set-Autostart (-not (Test-Autostart)); Update-Tray })
$exitItem.add_Click({
  $script:Timer.Stop()
  $script:Tray.Visible = $false
  $script:Tray.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

$script:Timer = New-Object System.Windows.Forms.Timer
$script:Timer.Interval = 3000
$script:Timer.add_Tick({ Update-Tray })

Update-Tray
$script:Tray.Visible = $true
$script:Timer.Start()
[System.Windows.Forms.Application]::Run()
$script:Mutex.ReleaseMutex()
