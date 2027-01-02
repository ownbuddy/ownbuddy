# Starts Ownbuddy on Windows from its icon, or stops it with -Stop. The Windows side of start.sh and stop.sh.
# ASCII only: Windows PowerShell reads a file without a mark in the old Windows alphabet.
param([switch]$Stop)
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$tools = Join-Path $env:LOCALAPPDATA 'Ownbuddy\tools'
$env:PATH = "$tools\node;$tools\git\cmd;$env:PATH"
$data = @($env:OWNBUDDY_DATA_DIR, $env:LIFE_OPS_DATA_DIR, (Join-Path $root 'data')) | Where-Object { $_ } | Select-Object -First 1
$state = Join-Path $data 'ui-state'
$log = Join-Path $state 'launcher.log'
$port = if ($env:PORT) { [int]$env:PORT } else { 3100 }
$url = "http://localhost:$port"
Set-Location -LiteralPath $root
$Host.UI.RawUI.WindowTitle = 'Ownbuddy'

function Say($text) { Write-Host $text }
# The next double-click may try again while this window still shows what went wrong.
function Fail($text) { if ($one) { $one.ReleaseMutex(); $one.Dispose() }; Say "Problem: $text"; Say ''; $null = Read-Host 'Press Enter to close this window'; exit 1 }
# ownbuddy, other (something else answers) or none. ?probe=1 tells the app this is not a person. 127.0.0.1 and not
# localhost: Windows may try another address for that name first and lose the time.
function Probe {
  try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$port/?probe=1" } catch { if ($_.Exception.Response) { return 'other' }; return 'none' }
  if ($r.Content -match '- Ownbuddy</title>') { return 'ownbuddy' }
  return 'other'
}
# The app of this folder only: node running this folder's ui/server.mjs and listening on the port. Anything else is never touched.
function Find-App {
  foreach ($c in @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"
    if ($p -and $p.Name -eq 'node.exe' -and "$($p.CommandLine)".ToLower().Contains((Join-Path $root 'ui\server.mjs').ToLower())) { return $p.ProcessId }
  }
}

# With everything it started (/T): a Claude task must not go on unseen after Ownbuddy is stopped.
function Stop-Tree($id) {
  & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $id /T /F 2>&1 | Out-Null
  return $LASTEXITCODE -eq 0
}

if ($Stop) {
  $id = Find-App
  if ($id) { if (Stop-Tree $id) { Say 'Ownbuddy is stopped. Your files are safe.' } else { Say 'Ownbuddy could not be stopped. Restart your computer to stop it.' } }
  elseif ((Probe) -eq 'ownbuddy') { Say 'Ownbuddy is running, but it was not started from this folder, so I left it alone. Close the window it was started in.' }
  else { Say 'Ownbuddy is not running.' }
  Start-Sleep -Seconds 4
  exit 0
}

if ((Probe) -eq 'ownbuddy' -or (Find-App)) { Say 'Ownbuddy is already running. Opening it in your browser now.'; Start-Process $url; Start-Sleep -Seconds 3; exit 0 }
# One window at a time: a second double-click during the first set-up must not install in the same folder.
$first = $false
$one = New-Object Threading.Mutex($true, "Local\Ownbuddy-$port", [ref]$first)
if (-not $first) { Say 'Ownbuddy is already starting in another window. It opens in your browser when it is ready.'; Start-Sleep -Seconds 6; exit 0 }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { Fail 'Node.js, the program that runs Ownbuddy, is missing. Run the Ownbuddy set-up again: paste the same line as the first time.' }
New-Item -ItemType Directory -Force -Path $state | Out-Null

# The same rule as needs_packages in common.sh: never installed, cut off, or older than what an update brought.
$mark = Join-Path $state 'launcher.installing'
$done = Join-Path $root 'job-search\node_modules\.package-lock.json'
$wanted = @('package.json', 'job-search\package.json') | ForEach-Object { (Get-Item -LiteralPath (Join-Path $root $_)).LastWriteTimeUtc }
$needs = (Test-Path -LiteralPath $mark) -or -not (Test-Path -LiteralPath $done) -or @($wanted | Where-Object { $_ -gt (Get-Item -LiteralPath $done).LastWriteTimeUtc }).Count
if ($needs) {
  Say 'Getting Ownbuddy ready. This takes a few minutes. You can wait here.'
  Set-Content -LiteralPath $mark -Value ''
  & npm.cmd install --no-audit --no-fund 2>&1 | ForEach-Object { "$_" } | Out-File -Append -Encoding utf8 $log
  if ($LASTEXITCODE -ne 0) { Fail 'Ownbuddy could not finish its first set-up. Check your internet, then open Ownbuddy again.' }
  if (Test-Path -LiteralPath $done) { (Get-Item -LiteralPath $done).LastWriteTimeUtc = [DateTime]::UtcNow }
  Remove-Item -LiteralPath $mark -Force
  Say 'OK, Ownbuddy is set up.'
}
if ((Probe) -eq 'other') { Fail 'Another program is using the place Ownbuddy needs. Restart your computer, then open Ownbuddy again.' }

$env:PORT = "$port"
$server = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList "`"$(Join-Path $root 'ui\server.mjs')`"" -WorkingDirectory $root -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $state 'launcher.out.log') -RedirectStandardError (Join-Path $state 'launcher.err.log')
$null = $server.Handle # without this Windows PowerShell forgets how the program ended
$up = $false
for ($i = 0; $i -lt 60 -and -not $up -and -not $server.HasExited; $i++) { $up = (Probe) -eq 'ownbuddy'; if (-not $up) { Start-Sleep -Seconds 1 } }
if (-not $up) {
  if (-not $server.HasExited) { $null = Stop-Tree $server.Id }
  Fail 'Ownbuddy did not start. Open it again. If it happens twice, send a photo of this window to the person who told you about Ownbuddy.'
}
Start-Process $url
Say "OK, Ownbuddy is open at $url"
Say ''
Say 'Ownbuddy is running. Your browser should show it now.'
Say 'Close this window to stop Ownbuddy.'
$server.WaitForExit()
Start-Sleep -Seconds 5 # after Update now the app starts itself again, outside this window
if ((Probe) -eq 'ownbuddy') { Say 'Ownbuddy has restarted by itself. You can close this window. To stop it, choose Stop Ownbuddy in the Start menu.'; Start-Sleep -Seconds 15 }
