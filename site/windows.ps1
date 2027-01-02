# Sets up Ownbuddy on Windows for a beginner. Started with one pasted line (see site/index.html):
#   irm https://raw.githubusercontent.com/ownbuddy/ownbuddy/main/site/windows.ps1 | iex
# Plain words only; what the programs say goes to the log. Running it again carries on where it stopped.
# ASCII only, and never "exit": inside iex that would close the person's window.
# No administrator: Node.js and git are put in Ownbuddy's own folder, and nothing of the person's computer is changed but
# that folder, Ownbuddy's folder, two Start menu entries, one Desktop icon and, after a yes, Claude Code.
function Install-Ownbuddy {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # the progress bar makes downloads very slow in Windows PowerShell
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repository = 'https://github.com/ownbuddy/ownbuddy'
  $nodeBase = 'https://nodejs.org/dist/latest-v24.x' # the version Ownbuddy is checked with on GitHub
  $gitBase = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2'
  $gitFiles = @{
    'x64'   = @('MinGit-2.56.1.2-64-bit.zip', 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28')
    'arm64' = @('MinGit-2.56.1.2-arm64.zip', '84ae1d8b39131a6ad363004a3681cc9fa7490ce8eb82bc4f956fa047a2701caf')
  }
  $own = Join-Path $env:LOCALAPPDATA 'Ownbuddy'
  $tools = Join-Path $own 'tools'
  $log = Join-Path $own 'setup.log'
  $app = Join-Path $env:USERPROFILE 'Ownbuddy'

  function Say($text) { Write-Host $text }
  function Stop-Here($text) { throw "PLAIN:$text" }
  function Ask($text) {
    while ($true) {
      $a = (Read-Host "$text Type y for yes or n for no, then press Enter").Trim().ToLower()
      if ($a -in 'y', 'yes') { return $true }
      if ($a -in 'n', 'no') { return $false }
    }
  }
  # Runs a program, sends what it says to the log, gives back its result number.
  function Run($program, $arguments) {
    $ErrorActionPreference = 'Continue' # a program that writes a note to its error stream has not failed
    & $program @arguments 2>&1 | ForEach-Object { "$_" } | Out-File -Append -Encoding utf8 $log
    return $LASTEXITCODE
  }
  # Downloads a ZIP, checks its fingerprint and unpacks it. A file that does not match is never opened.
  function Get-Tool($url, $sha256, $name, $inner) {
    $zip = Join-Path $tools "$name.zip"
    $part = Join-Path $tools "$name.part"
    $target = Join-Path $tools $name
    foreach ($old in $zip, $part, $target) { if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force } }
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne $sha256) {
      Remove-Item -LiteralPath $zip -Force
      Stop-Here 'A download arrived damaged, so I did not open it. Paste the line again to retry.'
    }
    New-Item -ItemType Directory -Path $part | Out-Null
    if ((Run (Join-Path $env:SystemRoot 'System32\tar.exe') @('-xf', $zip, '-C', $part)) -ne 0) { Stop-Here 'A download could not be unpacked. Check that your disk has free space, then paste the line again.' }
    $from = $part
    if ($inner) { $from = Join-Path $part $inner }
    Move-New $from $target
    foreach ($old in $zip, $part) { if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force } }
  }
  # An antivirus program often holds new files for a moment, so a move gets a few tries.
  function Move-New($from, $to) {
    for ($i = 1; $i -le 5; $i++) {
      try { Move-Item -LiteralPath $from -Destination $to; return } catch { if ($i -eq 5) { Stop-Here 'Windows did not let me put the new files in their place. An antivirus program may be checking them. Wait a minute, then paste the line again.' } }
      Start-Sleep -Seconds 2
    }
  }
  # 22.13 or newer, or 23.4 or newer: the same rule as scripts/launcher/common.sh.
  function Test-Node {
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $node) { return $false }
    $v = "$(& $node.Source -p 'process.versions.node')".Split('.')
    if ($v.Count -lt 2) { return $false }
    $major = [int]$v[0]; $minor = [int]$v[1]
    return ($major -gt 23) -or ($major -eq 23 -and $minor -ge 4) -or ($major -eq 22 -and $minor -ge 13)
  }
  function Test-Claude {
    foreach ($p in '.local\bin\claude.exe', 'AppData\Local\Microsoft\WinGet\Links\claude.exe', 'AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe') {
      if (Test-Path -LiteralPath (Join-Path $env:USERPROFILE $p)) { return $true }
    }
    return $false
  }
  function Add-Icon($folder, $name, $more) {
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $folder "$name.lnk"))
    $s.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $s.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$app\scripts\launcher\windows\start.ps1`"$more"
    $s.WorkingDirectory = $app
    $s.Description = $name
    $s.Save()
  }

  $pathBefore = $env:PATH
  try {
    Say ''
    Say 'Ownbuddy set-up'
    Say 'I check four things and install only what is missing. It can take up to 10 minutes.'
    Say 'You need the internet. You do not need an administrator password.'
    Say ''
    if (-not [Environment]::Is64BitOperatingSystem) { Stop-Here 'This Windows is a 32-bit version. Claude Code and Ownbuddy need a 64-bit Windows.' }
    if ([Environment]::OSVersion.Version.Build -lt 17763) { Stop-Here 'This Windows is too old. Ownbuddy needs Windows 10 version 1809 or newer. Run Windows Update, then paste the line again.' }
    $chip = 'x64'
    if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { $chip = 'arm64' }
    New-Item -ItemType Directory -Force -Path $tools | Out-Null
    "--- $(Get-Date -Format s)" | Out-File -Append -Encoding utf8 $log
    # Ownbuddy's own copies come first, so a second run finds them.
    $env:PATH = "$tools\node;$tools\git\cmd;$env:PATH"

    Say 'Step 1 of 4: Node.js (the program that runs Ownbuddy)'
    if (Test-Node) { Say '  OK, it is here.' }
    else {
      Say '  Missing or too old. I am getting a copy just for Ownbuddy. This takes a minute.'
      $list = (Invoke-WebRequest -UseBasicParsing -Uri "$nodeBase/SHASUMS256.txt").Content
      if ($list -is [byte[]]) { $list = [Text.Encoding]::ASCII.GetString($list) }
      if ($list -notmatch "(?m)^([0-9a-f]{64})\s+(node-v[0-9.]+-win-$chip)\.zip\s*$") { Stop-Here 'The Node.js website did not answer as expected. Try again in a few minutes.' }
      $sum = $Matches[1]; $name = $Matches[2]
      Get-Tool "$nodeBase/$name.zip" $sum 'node' $name
      if (-not (Test-Node)) { Stop-Here 'Node.js was downloaded but does not start. An antivirus program or your company may be blocking it.' }
      Say '  OK, installed.'
    }

    Say 'Step 2 of 4: git (the program that keeps Ownbuddy up to date)'
    if (Get-Command git.exe -ErrorAction SilentlyContinue) { Say '  OK, it is here.' }
    else {
      Say '  Missing. I am getting a copy just for Ownbuddy. This takes a minute.'
      $file = $gitFiles[$chip]
      Get-Tool "$gitBase/$($file[0])" $file[1] 'git' ''
      if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) { Stop-Here 'git was downloaded but cannot be found. An antivirus program may have removed it.' }
      Say '  OK, installed.'
    }

    Say 'Step 3 of 4: Claude Code (the helper that does the work)'
    if (Test-Claude) { Say '  OK, it is here.' }
    else {
      Say '  Missing. It comes from Anthropic, the company that makes Claude, and needs a paid Claude plan.'
      Say '  Without a paid plan, answer n. Every part except Job hunt also works with Ollama, which is free.'
      if (Ask '  Install Claude Code now?') {
        # In a PowerShell of its own: Anthropic's script ends with "exit" when something is wrong.
        $null = Run (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex')
        if (Test-Claude) { Say '  OK, installed.' } else { Say '  It did not install this time. Ownbuddy still opens, and its Getting ready list shows how to add Claude Code.' }
      } else { Say '  Skipped. You can add it later from the Getting ready list in Ownbuddy.' }
    }

    Say 'Step 4 of 4: Ownbuddy itself'
    if (Test-Path -LiteralPath (Join-Path $app 'scripts\launcher\windows\start.ps1')) { Say '  OK, it is here.' }
    elseif (Test-Path -LiteralPath (Join-Path $app 'ui\server.mjs')) { Stop-Here "Your Ownbuddy is already in $app, but it is an older version. Your files there are safe. Open it the way you always do, choose Update now in Settings, then paste the line again." }
    elseif (Test-Path -LiteralPath $app) { Stop-Here "There is already a folder named $app, and it is not this Ownbuddy. I did not touch it. Rename that folder, then paste the line again." }
    else {
      Say '  Getting Ownbuddy. This takes a minute.'
      $part = Join-Path $own 'app.part' # only ever made here, so a cut off download can go
      if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Recurse -Force }
      if ((Run 'git.exe' @('clone', '--quiet', $repository, $part)) -ne 0) { Stop-Here 'Ownbuddy could not be downloaded. Check your internet, then paste the line again.' }
      Move-New $part $app
      Say '  OK, it is here.'
    }
    $menu = [Environment]::GetFolderPath('Programs')
    $icons = $true # Windows cannot make them for some letters in a user name; Ownbuddy itself still works
    try {
      Add-Icon ([Environment]::GetFolderPath('Desktop')) 'Ownbuddy' ''
      Add-Icon $menu 'Ownbuddy' ''
      Add-Icon $menu 'Stop Ownbuddy' ' -Stop'
    } catch { $icons = $false; "$_" | Out-File -Append -Encoding utf8 $log }

    Say ''
    Say 'Ownbuddy now opens in a second window, which gets the last parts ready. Then it opens in your browser.'
    if ($icons) { Say 'Next time, double-click Ownbuddy on your Desktop, or find it in the Start menu.' }
    else { Say 'I could not make the Desktop icon. Next time, paste the same line again to open Ownbuddy.' }
    Say 'You can close this window.'
    Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$app\scripts\launcher\windows\start.ps1`"" -WorkingDirectory $app
  } catch {
    $why = "$($_.Exception.Message)"
    Say ''
    if ($why.StartsWith('PLAIN:')) { Say "Problem: $($why.Substring(6))" }
    else {
      try { "$_`n$($_.ScriptStackTrace)" | Out-File -Append -Encoding utf8 $log } catch { }
      Say 'Problem: this step did not work. Check your internet, then paste the line again. It carries on where it stopped.'
    }
    Say "If it happens twice, send a photo of this window to the person who told you about Ownbuddy. Details are in $log"
  } finally { $env:PATH = $pathBefore }
}
Install-Ownbuddy
