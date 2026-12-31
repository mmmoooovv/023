# Clone the 023 red-team swarm projects (see the dsh-redteam-swarm manifest) into
# 01-Development/source/swarm/<id>. Idempotent: existing clones are skipped.
# ASCII-only on purpose so Windows PowerShell 5.1 (ANSI codepage) parses it.
param(
  [string]$Root = '',
  [string]$Squad = '',
  [string]$Only = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

if (-not $Root) {
  $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}

$manifestPath = Join-Path $Root '01-Development\source\dsh-harness-rs\plugins\dsh-redteam-swarm\swarm.manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath)) {
  Write-Error "Manifest not found: $manifestPath"
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$cloneRoot = Join-Path $Root ($manifest.clone_root -replace '/', '\')
if (-not (Test-Path -LiteralPath $cloneRoot)) {
  New-Item -ItemType Directory -Path $cloneRoot -Force | Out-Null
}

$onlySet = @()
if ($Only) {
  $onlySet = $Only.Split(',') | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ }
}

$cloned = 0
$skipped = 0
$failed = @()

foreach ($sq in $manifest.squads) {
  if ($Squad -and $sq.id -ne $Squad) { continue }
  foreach ($p in $sq.projects) {
    if ($onlySet.Count -gt 0 -and ($onlySet -notcontains $p.id.ToLower())) { continue }
    $dest = Join-Path $cloneRoot $p.id
    if (Test-Path -LiteralPath $dest) {
      Write-Host "[skip] $($p.id) already cloned: $dest"
      $skipped++
      continue
    }
    $url = "https://github.com/$($p.repo).git"
    if ($DryRun) {
      Write-Host "[dry-run] git clone --depth 1 $url `"$dest`""
      continue
    }
    Write-Host "[clone] $($p.repo) -> $dest"
    & git clone --depth 1 --no-tags $url $dest
    if ($LASTEXITCODE -ne 0) {
      Write-Host "[fail] $($p.repo) (exit $LASTEXITCODE)"
      $failed += $p.repo
    } else {
      $cloned++
    }
  }
}

Write-Host ""
Write-Host "redteam-swarm clone summary: cloned=$cloned skipped=$skipped failed=$($failed.Count)"
if ($failed.Count -gt 0) {
  Write-Host ("failed repos: " + ($failed -join ', '))
  exit 1
}
