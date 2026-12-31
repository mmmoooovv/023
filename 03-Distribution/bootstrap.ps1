# 023 one-command bootstrap: takes a fresh clone of github.com/mmmoooovv/023 on a
# Windows machine to a working DSH (DeepSeek Harness Rust) install.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\bootstrap.ps1
#
# Stages (all idempotent):
#   1. 03-Distribution\installer\install-new-machine.ps1  -> toolchains, PATH,
#      third-party sources (zword/rea/artex/swarm), node_modules, Rust/Go builds,
#      portable node, directory junctions
#   2. 03-Distribution\installer\install-runtime-seed.ps1 -> dsh-home profile seed
#      (7 pi-ai provider routes, MCP rows, plugin bundles), plugins, rea-agents npm
#      package, kernel prompt, Host restart
#   3. launch 03-Distribution\portable\start-rust-dsh.bat (unless -NoLaunch)
#
# -CheckOnly reports only and changes nothing. API keys are never seeded: fill them
# in DSH Settings -> Models (or copy dsh-home\.credentials.yaml) after first launch.
# ASCII-only on purpose so Windows PowerShell 5.1 (ANSI codepage) parses it.
param(
  [string]$Root = '',
  [string]$Proxy = '',
  [string]$DshHome = '',
  [switch]$CheckOnly,
  [switch]$Deploy,
  [switch]$NoLaunch,
  [switch]$SkipTools,
  [switch]$SkipSources,
  [switch]$SkipBuild,
  [switch]$SkipNpm
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

if (-not $Root) {
  $Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
}
$Root = (Resolve-Path -LiteralPath $Root).Path
if (-not (Test-Path -LiteralPath (Join-Path $Root '.git'))) {
  Write-Error "Root does not look like the 023 repository: $Root"
  exit 1
}

$installer = Join-Path $PSScriptRoot 'installer\install-new-machine.ps1'
$seed = Join-Path $PSScriptRoot 'installer\install-runtime-seed.ps1'

foreach ($script in @($installer, $seed)) {
  if (-not (Test-Path -LiteralPath $script)) {
    Write-Error "Required script missing: $script"
    exit 1
  }
}

$common = @('-Root', $Root)
if ($CheckOnly) { $common += '-CheckOnly' }
if ($Proxy) { $common += @('-Proxy', $Proxy) }

Write-Host '============================================================'
Write-Host ' 023 bootstrap stage 1/2: machine dependencies'
Write-Host '============================================================'
$arg1 = @($common)
if ($Deploy) { $arg1 += '-Deploy' }
if ($SkipTools) { $arg1 += '-SkipTools' }
if ($SkipSources) { $arg1 += '-SkipSources' }
if ($SkipBuild) { $arg1 += '-SkipBuild' }
if ($SkipNpm) { $arg1 += '-SkipNpm' }
& powershell -NoProfile -ExecutionPolicy Bypass -File $installer @arg1
$code1 = $LASTEXITCODE

Write-Host ''
Write-Host '============================================================'
Write-Host ' 023 bootstrap stage 2/2: DSH runtime seed (dsh-home)'
Write-Host '============================================================'
$arg2 = $common
if ($DshHome) { $arg2 += @('-DshHome', $DshHome) }
& powershell -NoProfile -ExecutionPolicy Bypass -File $seed @arg2
$code2 = $LASTEXITCODE

Write-Host ''
Write-Host '============================================================'
Write-Host ' Summary'
Write-Host '============================================================'
Write-Host ("stage 1 (machine dependencies): exit {0}" -f $code1)
Write-Host ("stage 2 (runtime seed)        : exit {0}" -f $code2)

if ($CheckOnly) {
  if ($code1 -ne 0 -or $code2 -ne 0) { exit 1 }
  Write-Host ''
  Write-Host 'CheckOnly complete. Rerun without -CheckOnly to install whatever is missing.'
  exit 0
}

if ($code1 -ne 0 -or $code2 -ne 0) {
  Write-Host ''
  Write-Host 'One or more stages reported FAIL - fix the FAIL lines above and rerun.'
  exit 1
}

Write-Host ''
Write-Host 'Next: fill model API keys in DSH Settings -> Models (keys are never seeded).'

if ($NoLaunch) {
  Write-Host 'Launch DSH with: 03-Distribution\portable\start-rust-dsh.bat'
  exit 0
}

$bat = Join-Path $PSScriptRoot 'portable\start-rust-dsh.bat'
if (-not (Test-Path -LiteralPath $bat)) {
  Write-Host ("Launch script missing: " + $bat)
  exit 1
}
Write-Host ("Launching: " + $bat)
Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', $bat) -WindowStyle Hidden
exit 0
