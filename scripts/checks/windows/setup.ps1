# The one pasted line on a computer without Node.js, git and Claude Code, for a person whose folder has a space in its name.
# Only for GitHub: it installs programs. Windows PowerShell 5.1, the one a person has. setup.ps1 <folder of the checkout>
param([string]$repo)
if ($env:GITHUB_ACTIONS -ne 'true') { Write-Output 'Only for GitHub: it installs programs.'; exit 2 }
$script:bad = 0
function Must($ok, $what) { if ($ok) { Write-Output "ok  $what" } else { Write-Output "BAD $what"; $script:bad++ } }
$base = Join-Path $env:RUNNER_TEMP 'New Person'
$env:USERPROFILE = $base
$env:HOME = $base
$env:LOCALAPPDATA = Join-Path $base 'AppData\Local'
$env:APPDATA = Join-Path $base 'AppData\Roaming'
# Windows gives an empty name for a Desktop or a Start menu folder that is not there.
New-Item -ItemType Directory -Force $env:LOCALAPPDATA, (Join-Path $base 'Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs') | Out-Null
$sys = $env:SystemRoot
$env:PATH = "$sys\System32;$sys;$sys\System32\Wbem;$sys\System32\WindowsPowerShell\v1.0"
Must (-not (Get-Command node.exe, git.exe, claude.exe -ErrorAction SilentlyContinue)) 'the computer has no Node.js, git or Claude Code'
# The checkout belongs to another path than this person, which git refuses otherwise.
$env:GIT_CONFIG_GLOBAL = Join-Path $base 'gitconfig'
Set-Content $env:GIT_CONFIG_GLOBAL "[safe]`n`tdirectory = *" -Encoding Ascii

$real = Get-Content -Raw (Join-Path $repo 'site\windows.ps1')
$here = $real.Replace("'https://github.com/ownbuddy/ownbuddy'", "'$($repo.Replace('\', '/'))'") # this change, not the one on main
Must ($here -ne $real) 'the helper takes the code of this change'
$script:answer = 'y'; $script:asked = 0
function Read-Host($text) { $script:asked++; return $script:answer }
function Paste($code) { $t = (Invoke-Expression $code 6>&1 | Out-String); Write-Host $t; return $t }
$own = Join-Path $env:LOCALAPPDATA 'Ownbuddy'
$app = Join-Path $base 'Ownbuddy'

Write-Output '--- a git download with a wrong fingerprint'
$t = Paste ($here -replace "(MinGit-[^']+', ')[0-9a-f]{64}", ('${1}' + ('0' * 64)))
Must ($t -match 'arrived damaged') 'it says so'
Must (-not (Test-Path "$own\tools\git")) 'it is not unpacked'
Must (Test-Path "$own\tools\node\node.exe") 'Node.js is there already'
Must (-not (Test-Path $app)) 'it stopped there'

Write-Output '--- the line pasted again'
$before = $env:PATH
$t = Paste $here
Must ($t -match 'Step 1 of 4[^\r\n]*\r?\n\s+OK, it is here') 'it carries on: Node.js is not fetched again'
Must (Test-Path "$own\tools\git\cmd\git.exe") 'git is installed'
Must (Test-Path "$base\.local\bin\claude.exe") 'Claude Code is installed after a yes'
Must (Test-Path "$app\scripts\launcher\windows\start.ps1") 'Ownbuddy is there'
Must ($t -match 'You can close this window') 'it ends well'
Must ($env:PATH -eq $before) 'the PATH of the window is as before'
$icons = @((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ownbuddy.lnk'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'Ownbuddy.lnk'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'Stop Ownbuddy.lnk'))
Must (@($icons | Where-Object { Test-Path $_ }).Count -eq 3) 'the three icons are there'

function Up { try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 'http://127.0.0.1:3100/?probe=1').Content -match '- Ownbuddy</title>' } catch { return $false } }
function Wait-For($seconds, $what) { for ($i = 0; $i -lt $seconds; $i += 2) { if (& $what) { return $true }; Start-Sleep 2 }; return $false }
$up = Wait-For 480 { Up }
Must $up 'the icon opens Ownbuddy'
if (-not $up) { Get-ChildItem "$app\data\ui-state\launcher*" -ErrorAction SilentlyContinue | ForEach-Object { "== $($_.Name)"; Get-Content $_.FullName -Tail 40 }; Get-Process powershell, node -ErrorAction SilentlyContinue | Format-Table Id, ProcessName, StartTime }
Must (Test-Path "$app\job-search\node_modules\playwright") 'the job search packages are installed'
Must ([bool](Get-ChildItem "$env:LOCALAPPDATA\ms-playwright" -Filter 'chromium*' -ErrorAction SilentlyContinue)) 'the browser for PDF files is installed'

Write-Output '--- everything is there, and the person has a file'
New-Item -ItemType Directory -Force "$app\data\notes" | Out-Null
Set-Content "$app\data\notes\mine.txt" 'mine'
$script:asked = 0
$t = Paste $here
Must (([regex]::Matches($t, 'OK, it is here')).Count -eq 4 -and $script:asked -eq 0) 'nothing is installed twice and nothing is asked'
Must ((Get-Content "$app\data\notes\mine.txt") -eq 'mine') 'the file is as it was'

Write-Output '--- updates with the git and Node.js of the helper'
$env:PATH = "$own\tools\node;$own\tools\git\cmd;$before"
& git.exe -C $app remote set-url origin https://github.com/ownbuddy/ownbuddy
$u = (& node.exe "$app\scripts\update\update.mjs" check --json | Out-String); Write-Output $u
Must ($LASTEXITCODE -eq 0 -and ($u | ConvertFrom-Json)) 'the update check answers'

Write-Output '--- Getting ready, filled in by a new person on the copy the helper made'
& node.exe "$app\scripts\checks\windows\first-day.mjs" $app
Must ($LASTEXITCODE -eq 0) 'the first day works'

Write-Output '--- Stop Ownbuddy while Claude is at work'
& node.exe "$repo\scripts\checks\windows\setup-busy.mjs"
Must ($LASTEXITCODE -eq 0 -and (Get-Process claude -ErrorAction SilentlyContinue)) 'Claude is at work'
$env:PATH = $before
& "$sys\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$app\scripts\launcher\windows\start.ps1" -Stop
Must (Wait-For 20 { -not (Up) }) 'Ownbuddy is stopped'
Must (Wait-For 20 { -not (Get-Process claude -ErrorAction SilentlyContinue) }) 'Claude is stopped too'
Must ((Get-Content "$app\data\notes\mine.txt") -eq 'mine') 'the file is still as it was'

Write-Output '--- other folders of that name, and no to Claude Code'
$script:answer = 'n'
foreach ($case in @('ui\server.mjs', 'older version'), @('holiday.txt', 'not this Ownbuddy')) {
  $env:USERPROFILE = Join-Path $base "case $($case[1])"
  $f = Join-Path $env:USERPROFILE "ownbuddy\$($case[0])"
  New-Item -ItemType Directory -Force (Split-Path $f) | Out-Null; Set-Content $f 'theirs'
  $t = Paste $here
  Must ($t -match $case[1] -and $t -match 'Skipped') "it says: $($case[1])"
  Must ((Get-Content $f) -eq 'theirs' -and @(Get-ChildItem -Recurse -File (Join-Path $env:USERPROFILE 'ownbuddy')).Count -eq 1) 'the folder is not touched'
}
if ($script:bad) { Write-Output "$($script:bad) not right"; Get-Content "$own\setup.log" -Tail 60; exit 1 }
Write-Output 'All right.'; exit 0
