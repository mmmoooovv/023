# Install / refresh the dsh-shenghao-console plugin into the runtime DSH home.
# Idempotent. ASCII-only so Windows PowerShell 5.1 (ANSI codepage) parses it.
param(
  [string]$Root = '',
  [string]$DshHome = '',
  [string]$Profile = 'dsh',
  [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'

if (-not $Root) {
  $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}
if (-not $DshHome) {
  $DshHome = Join-Path $env:APPDATA 'DeepSeekHarnessRust\dsh-home'
}

$src = Join-Path $Root '01-Development\source\dsh-harness-rs\plugins\dsh-shenghao-console'
if (-not (Test-Path -LiteralPath $src)) {
  Write-Error "Plugin source not found: $src"
}

$pluginsDir = Join-Path $DshHome 'plugins'
$dest = Join-Path $pluginsDir 'dsh-shenghao-console'
New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null
if (Test-Path -LiteralPath $dest) {
  Remove-Item -LiteralPath $dest -Recurse -Force
}
Copy-Item -LiteralPath $src -Destination $dest -Recurse -Force
Write-Host "[ok] plugin copied to $dest"

$profileDir = Join-Path $DshHome "profiles\$Profile"
$pjPath = Join-Path $profileDir 'package.json'
if (-not (Test-Path -LiteralPath $pjPath)) {
  Write-Error "Profile package.json not found: $pjPath"
}
$raw = [System.IO.File]::ReadAllText($pjPath, [System.Text.Encoding]::UTF8)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item -LiteralPath $pjPath -Destination ($pjPath + '.bak-before-shenghao-' + $stamp) -Force

$linkDep = 'link:' + ($dest -replace '\\', '/')
if ($raw -notmatch '"dsh-shenghao-console"\s*:') {
  $raw = [regex]::Replace($raw, '("dependencies"\s*:\s*\{)', ('$1' + "`n    `"dsh-shenghao-console`": `"$linkDep`","))
  Write-Host "[ok] dependency link added"
}
if ($raw -notmatch '"bundles"\s*:\s*\[[^\]]*"dsh-shenghao-console"') {
  $raw = [regex]::Replace($raw, '("bundles"\s*:\s*\[)', ('$1' + "`n        `"dsh-shenghao-console`","))
  Write-Host "[ok] bundle added"
}
[System.IO.File]::WriteAllText($pjPath, $raw, (New-Object System.Text.UTF8Encoding($false)))

$linkPath = Join-Path $profileDir 'node_modules\dsh-shenghao-console'
if (Test-Path -LiteralPath $linkPath) {
  $item = Get-Item -LiteralPath $linkPath -Force
  if ($item.LinkType) { $item.Delete() } else { Remove-Item -LiteralPath $linkPath -Recurse -Force }
}
New-Item -ItemType Junction -Path $linkPath -Target $dest | Out-Null
Write-Host "[ok] node_modules junction created"

if (-not $NoRestart) {
  try {
    Invoke-RestMethod -Uri 'http://127.0.0.1:53221/__desktop/restart' -Method Post -TimeoutSec 5 | Out-Null
    Write-Host "[ok] restart requested"
  } catch {
    Write-Host "[warn] restart request failed: $($_.Exception.Message)"
  }
}

Write-Host "dsh-shenghao-console installed for profile '$Profile'."
