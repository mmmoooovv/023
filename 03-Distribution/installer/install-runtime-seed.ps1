# 023 runtime seed: restores the local-only DSH runtime state (dsh-home) that is
# not in git: the "dsh" profile (package.json + cordis.patch.yml with 7 pi-ai
# provider routes, dsh-forge entry, zword/rea/artex MCP servers), the installed
# plugin copies, profile node_modules junctions, the rea-agents npm package and
# the kernel prompt (via DSH-Rust.exe --kernel-prompt install).
# Idempotent. ASCII-only on purpose so Windows PowerShell 5.1 (ANSI codepage) parses it.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\installer\install-runtime-seed.ps1
#   ... -CheckOnly              # report only, change nothing
#   ... -DshHome <path>         # target another DSH home (default %APPDATA%\DeepSeekHarnessRust\dsh-home)
#   ... -ForceProfile           # overwrite an existing profile with the seed template
#   ... -NoRestart              # do not POST /__desktop/restart
param(
  [string]$Root = '',
  [string]$DshHome = '',
  [string]$Profile = 'dsh',
  [string]$Proxy = '',
  [string]$HostUrl = 'http://127.0.0.1:53221',
  [switch]$CheckOnly,
  [switch]$SkipPlugins,
  [switch]$SkipProfile,
  [switch]$SkipJunctions,
  [switch]$SkipKernelPrompt,
  [switch]$SkipRea,
  [switch]$ForceProfile,
  [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

if (-not $Root) {
  $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}
if (-not (Test-Path -LiteralPath (Join-Path $Root '.git'))) {
  Write-Error "Root does not look like the 023 repository: $Root"
  exit 1
}
if (-not $DshHome) {
  $DshHome = Join-Path $env:APPDATA 'DeepSeekHarnessRust\dsh-home'
}
if (-not $Proxy) {
  if ($env:HTTPS_PROXY) { $Proxy = $env:HTTPS_PROXY }
  elseif ($env:HTTP_PROXY) { $Proxy = $env:HTTP_PROXY }
}

$SeedDir = Join-Path $Root '04-Operations\dsh-home-seed'
$SeedPlugins = Join-Path $SeedDir 'plugins'
$RepoPlugins = Join-Path $Root '01-Development\source\dsh-harness-rs\plugins'
$ProfileDir = Join-Path $DshHome ("profiles\" + $Profile)
$PluginsDir = Join-Path $DshHome 'plugins'
$NodeExe = Join-Path $Root '03-Distribution\portable\DSH-Rust\node\node.exe'
$ToolsNode = Join-Path $env:USERPROFILE 'tools\node'
$ReaMjs = Join-Path $ToolsNode 'node_modules\rea-agents\scripts\rea.mjs'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

$script:Results = New-Object System.Collections.ArrayList

function Add-Result {
  param([string]$Status, [string]$Item, [string]$Detail)
  [void]$script:Results.Add([pscustomobject]@{ Status = $Status; Item = $Item; Detail = $Detail })
  $color = switch ($Status) {
    'OK'    { 'Green' }
    'FIXED' { 'Cyan' }
    'WARN'  { 'Yellow' }
    'FAIL'  { 'Red' }
    'SKIP'  { 'DarkGray' }
    default { 'Gray' }
  }
  Write-Host ("[{0}] {1}: {2}" -f $Status, $Item, $Detail) -ForegroundColor $color
}

function Ensure-Dir {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
  }
}

function Get-DirManifest {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return '' }
  $base = (Resolve-Path -LiteralPath $Path).Path.TrimEnd('\')
  $items = Get-ChildItem -LiteralPath $base -Recurse -File -Force |
    Where-Object { $_.FullName -notmatch '\\@deepseek-ai\\' } |
    ForEach-Object { $_.FullName.Substring($base.Length) + '|' + $_.Length } |
    Sort-Object
  return ($items -join "`n")
}

function Copy-DirMirror {
  param([string]$Source, [string]$Dest)
  if (Test-Path -LiteralPath $Dest) { Remove-Item -LiteralPath $Dest -Recurse -Force }
  Ensure-Dir (Split-Path -Parent $Dest)
  Copy-Item -LiteralPath $Source -Destination $Dest -Recurse -Force
}

function Sync-Dir {
  param([string]$Item, [string]$Source, [string]$Dest)
  if (-not (Test-Path -LiteralPath $Source)) {
    Add-Result 'FAIL' $Item ("seed source missing: " + $Source)
    return
  }
  if ((Test-Path -LiteralPath $Dest) -and ((Get-DirManifest $Source) -eq (Get-DirManifest $Dest))) {
    Add-Result 'OK' $Item ("up to date: " + $Dest)
    return
  }
  if ($CheckOnly) { Add-Result 'WARN' $Item ("would sync to " + $Dest); return }
  Copy-DirMirror -Source $Source -Dest $Dest
  Add-Result 'FIXED' $Item ("synced to " + $Dest)
}

function Write-ProfileFile {
  param([string]$Name, [string]$Rendered)
  $path = Join-Path $ProfileDir $Name
  if (Test-Path -LiteralPath $path) {
    $existing = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    if ($existing -eq $Rendered) {
      Add-Result 'OK' ("profile/" + $Name) 'up to date'
      return
    }
  }
  if ($CheckOnly) {
    if (Test-Path -LiteralPath $path) { Add-Result 'WARN' ("profile/" + $Name) 'differs from seed (rerun without -CheckOnly)' }
    else { Add-Result 'WARN' ("profile/" + $Name) 'missing (rerun without -CheckOnly)' }
    return
  }
  Ensure-Dir $ProfileDir
  if (Test-Path -LiteralPath $path) {
    if (-not $ForceProfile) {
      Add-Result 'WARN' ("profile/" + $Name) ("exists and differs from seed; left untouched (pass -ForceProfile to overwrite, backup: " + $Name + ".bak-before-seed)")
      return
    }
    Copy-Item -LiteralPath $path -Destination ($path + '.bak-before-seed') -Force
  }
  [System.IO.File]::WriteAllText($path, $Rendered, $Utf8)
  Add-Result 'FIXED' ("profile/" + $Name) ("written: " + $path)
}

Write-Host ("023 runtime seed  root={0}  dshHome={1}  profile={2}  checkOnly={3}" -f $Root, $DshHome, $Profile, $CheckOnly)

# ---------------------------------------------------------------------------
# 1. plugins
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== 1. Runtime plugins =='

if ($SkipPlugins) {
  Add-Result 'SKIP' 'plugins' '-SkipPlugins was given'
} else {
  Ensure-Dir $PluginsDir

  if (Test-Path -LiteralPath $SeedPlugins) {
    foreach ($d in (Get-ChildItem -LiteralPath $SeedPlugins -Directory -Force | Where-Object { $_.Name -ne 'node_modules' })) {
      Sync-Dir -Item ("plugin/" + $d.Name) -Source $d.FullName -Dest (Join-Path $PluginsDir $d.Name)
    }
    $seedNm = Join-Path $SeedPlugins 'node_modules'
    if (Test-Path -LiteralPath $seedNm) {
      Sync-Dir -Item 'plugins/node_modules' -Source $seedNm -Dest (Join-Path $PluginsDir 'node_modules')
    }
  } else {
    Add-Result 'FAIL' 'plugins' ("seed directory missing: " + $SeedPlugins)
  }

  # Plugins that live in the 023 repo (tracked source copies).
  foreach ($name in @('dsh-shenghao-console', 'dsh-redteam-swarm')) {
    $src = Join-Path $RepoPlugins $name
    Sync-Dir -Item ("plugin/" + $name) -Source $src -Dest (Join-Path $PluginsDir $name)
  }
}

# ---------------------------------------------------------------------------
# 2. profile files
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== 2. Profile =='

$rootFwd = ($Root -replace '\\', '/').TrimEnd('/')
$dshHomeFwd = ($DshHome -replace '\\', '/').TrimEnd('/')
$nodeFwd = ($NodeExe -replace '\\', '/')
$reaFwd = ($ReaMjs -replace '\\', '/')

if ($SkipProfile) {
  Add-Result 'SKIP' 'profile' '-SkipProfile was given'
} else {
  $seedProfile = Join-Path $SeedDir 'profile'
  $pjTpl = Join-Path $seedProfile 'package.json'
  $patchTpl = Join-Path $seedProfile 'cordis.patch.yml'
  if (-not (Test-Path -LiteralPath $pjTpl) -or -not (Test-Path -LiteralPath $patchTpl)) {
    Add-Result 'FAIL' 'profile' ("seed templates missing under " + $seedProfile)
  } else {
    $pjText = [System.IO.File]::ReadAllText($pjTpl, [System.Text.Encoding]::UTF8).Replace('__DSH_HOME__', $dshHomeFwd)
    Write-ProfileFile -Name 'package.json' -Rendered $pjText

    $patchText = [System.IO.File]::ReadAllText($patchTpl, [System.Text.Encoding]::UTF8)
    $patchText = $patchText.Replace('__ROOT__', $rootFwd).Replace('__NODE_EXE__', $nodeFwd).Replace('__REA_MJS__', $reaFwd)
    Write-ProfileFile -Name 'cordis.patch.yml' -Rendered $patchText

    foreach ($extra in @('pnpm-workspace.yaml', 'compatibility.json')) {
      $src = Join-Path $seedProfile $extra
      $dst = Join-Path $ProfileDir $extra
      if (-not (Test-Path -LiteralPath $src)) { continue }
      $txt = [System.IO.File]::ReadAllText($src, [System.Text.Encoding]::UTF8)
      if ((Test-Path -LiteralPath $dst) -and ([System.IO.File]::ReadAllText($dst, [System.Text.Encoding]::UTF8) -eq $txt)) {
        Add-Result 'OK' ("profile/" + $extra) 'up to date'
      } elseif ($CheckOnly) {
        Add-Result 'WARN' ("profile/" + $extra) 'missing or differs (rerun without -CheckOnly)'
      } else {
        Ensure-Dir $ProfileDir
        [System.IO.File]::WriteAllText($dst, $txt, $Utf8)
        Add-Result 'FIXED' ("profile/" + $extra) 'written'
      }
    }
  }
}

# dsh-home root files (prompt-inject.md is the FORGE/purge fallback injection file)
foreach ($rootFile in @('prompt-inject.md')) {
  $src = Join-Path $SeedDir $rootFile
  $dst = Join-Path $DshHome $rootFile
  if (-not (Test-Path -LiteralPath $src)) { continue }
  $txt = [System.IO.File]::ReadAllText($src, [System.Text.Encoding]::UTF8)
  if ((Test-Path -LiteralPath $dst) -and ([System.IO.File]::ReadAllText($dst, [System.Text.Encoding]::UTF8) -eq $txt)) {
    Add-Result 'OK' ("dsh-home/" + $rootFile) 'up to date'
  } elseif ($CheckOnly) {
    Add-Result 'WARN' ("dsh-home/" + $rootFile) 'missing or differs (rerun without -CheckOnly)'
  } else {
    Ensure-Dir $DshHome
    [System.IO.File]::WriteAllText($dst, $txt, $Utf8)
    Add-Result 'FIXED' ("dsh-home/" + $rootFile) 'written'
  }
}

# ---------------------------------------------------------------------------
# 3. profile node_modules junctions
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== 3. Profile node_modules junctions =='

if ($SkipJunctions) {
  Add-Result 'SKIP' 'profile node_modules' '-SkipJunctions was given'
} else {
  $pjPath = Join-Path $ProfileDir 'package.json'
  $rendered = Join-Path $DshHome ("profiles\" + $Profile + "\package.json")
  $pjSource = $pjPath
  if (-not (Test-Path -LiteralPath $pjSource)) {
    # In -CheckOnly mode on a fresh machine the profile does not exist yet.
    $tpl = Join-Path $SeedDir 'profile\package.json'
    if (Test-Path -LiteralPath $tpl) {
      $pjSource = Join-Path $env:TEMP ('023-profile-seed-' + [guid]::NewGuid().ToString('N') + '.json')
      [System.IO.File]::WriteAllText($pjSource, [System.IO.File]::ReadAllText($tpl, [System.Text.Encoding]::UTF8).Replace('__DSH_HOME__', $dshHomeFwd), $Utf8)
    }
  }
  if (-not (Test-Path -LiteralPath $pjSource)) {
    Add-Result 'FAIL' 'profile node_modules' 'no package.json (profile or seed) available'
  } else {
    $pkg = [System.IO.File]::ReadAllText($pjSource, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $deps = $pkg.dependencies
    if ($deps) {
      $nmRoot = Join-Path $ProfileDir 'node_modules'
      foreach ($prop in $deps.PSObject.Properties) {
        $name = $prop.Name
        $val = [string]$prop.Value
        if (-not $val.StartsWith('link:')) { continue }
        $target = $val.Substring(5)
        $linkPath = Join-Path $nmRoot ($name -replace '/', '\')
        $parent = Split-Path -Parent $linkPath
        if (Test-Path -LiteralPath $linkPath) {
          $item = Get-Item -LiteralPath $linkPath -Force
          $cur = $null
          if ($item.LinkType) {
            $cur = @($item.Target) | Select-Object -First 1
          }
          if ($cur) {
            $curFull = ($cur.ToString() -replace '/', '\').TrimEnd('\')
            $tgtFull = ($target -replace '/', '\').TrimEnd('\')
            if ($curFull -ieq $tgtFull) {
              Add-Result 'OK' ("junction/" + $name) ('-> ' + $target)
              continue
            }
          }
          if ($CheckOnly) { Add-Result 'WARN' ("junction/" + $name) ('would point to ' + $target); continue }
          if ($item.LinkType) { $item.Delete() } else { Remove-Item -LiteralPath $linkPath -Recurse -Force }
        } elseif ($CheckOnly) {
          Add-Result 'WARN' ("junction/" + $name) ('missing; would link to ' + $target)
          continue
        }
        if (-not (Test-Path -LiteralPath $target)) {
          Add-Result 'FAIL' ("junction/" + $name) ('target plugin missing: ' + $target)
          continue
        }
        Ensure-Dir $parent
        New-Item -ItemType Junction -Path $linkPath -Target $target | Out-Null
        Add-Result 'FIXED' ("junction/" + $name) ('-> ' + $target)
      }
    }
  }
}

# ---------------------------------------------------------------------------
# 4. rea-agents npm package (mcp-server-rea)
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== 4. rea-agents =='

if ($SkipRea) {
  Add-Result 'SKIP' 'rea-agents' '-SkipRea was given'
} elseif (Test-Path -LiteralPath $ReaMjs) {
  Add-Result 'OK' 'rea-agents' $ReaMjs
} elseif ($CheckOnly) {
  Add-Result 'WARN' 'rea-agents' ('missing: ' + $ReaMjs + ' (npm install -g rea-agents@7.1.0)')
} else {
  $npm = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
  if (-not $npm) {
    Add-Result 'FAIL' 'rea-agents' 'npm is not on PATH; run install-new-machine.ps1 first'
  } else {
    $npmArgs = @('install', '-g', 'rea-agents@7.1.0', '--no-audit', '--no-fund')
    if ($Proxy) { $npmArgs += @('--proxy', $Proxy, '--https-proxy', $Proxy) }
    & $npm.Source @npmArgs
    if ($LASTEXITCODE -ne 0) { Add-Result 'FAIL' 'rea-agents' ("npm install -g rea-agents@7.1.0 failed (exit " + $LASTEXITCODE + ")") }
    elseif (Test-Path -LiteralPath $ReaMjs) { Add-Result 'FIXED' 'rea-agents' ("installed: " + $ReaMjs) }
    else { Add-Result 'WARN' 'rea-agents' ("npm finished but not found at " + $ReaMjs + " (check npm prefix -g)") }
  }
}

# ---------------------------------------------------------------------------
# 5. kernel prompt
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== 5. Kernel prompt =='

$agentsMd = Join-Path $ProfileDir 'AGENTS.md'
$exe = Join-Path $Root '03-Distribution\portable\DSH-Rust\DSH-Rust.exe'

if ($SkipKernelPrompt) {
  Add-Result 'SKIP' 'kernel prompt' '-SkipKernelPrompt was given'
} elseif ((Test-Path -LiteralPath $agentsMd) -and ([System.IO.File]::ReadAllText($agentsMd, [System.Text.Encoding]::UTF8) -match 'DSH-KERNEL-PROMPT:BEGIN')) {
  Add-Result 'OK' 'kernel prompt' ('installed in ' + $agentsMd)
} elseif ($CheckOnly) {
  Add-Result 'WARN' 'kernel prompt' ('not installed in ' + $agentsMd + ' (DSH-Rust.exe --kernel-prompt install)')
} elseif (-not (Test-Path -LiteralPath $exe)) {
  Add-Result 'FAIL' 'kernel prompt' ('DSH-Rust.exe not found: ' + $exe)
} else {
  & $exe '--dsh-home' $DshHome '--profile' $Profile '--kernel-prompt' 'install'
  if ($LASTEXITCODE -ne 0) { Add-Result 'FAIL' 'kernel prompt' ("DSH-Rust.exe --kernel-prompt install failed (exit " + $LASTEXITCODE + ")") }
  elseif ((Test-Path -LiteralPath $agentsMd) -and ([System.IO.File]::ReadAllText($agentsMd, [System.Text.Encoding]::UTF8) -match 'DSH-KERNEL-PROMPT:BEGIN')) { Add-Result 'FIXED' 'kernel prompt' 'installed' }
  else { Add-Result 'FAIL' 'kernel prompt' 'command ran but AGENTS.md has no managed block' }
}

# ---------------------------------------------------------------------------
# 6. Host restart
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== 6. Host restart =='
if ($CheckOnly -or $NoRestart) {
  Add-Result 'SKIP' 'host restart' '-CheckOnly or -NoRestart'
} else {
  try {
    $resp = Invoke-WebRequest -Uri ($HostUrl.TrimEnd('/') + '/__desktop/restart') -Method Post -TimeoutSec 5 -UseBasicParsing
    Add-Result 'FIXED' 'host restart' ("HTTP " + $resp.StatusCode)
  } catch {
    Add-Result 'SKIP' 'host restart' 'DSH host not running; start it with 03-Distribution\portable\start-rust-dsh.bat'
  }
}

Write-Host ''
Write-Host '== Summary =='
$counts = [ordered]@{ OK = 0; FIXED = 0; WARN = 0; FAIL = 0; SKIP = 0 }
foreach ($r in $script:Results) { $counts[$r.Status] = $counts[$r.Status] + 1 }
Write-Host ("OK={0} FIXED={1} WARN={2} FAIL={3} SKIP={4}" -f $counts['OK'], $counts['FIXED'], $counts['WARN'], $counts['FAIL'], $counts['SKIP'])
foreach ($r in $script:Results) {
  if ($r.Status -eq 'FAIL' -or $r.Status -eq 'WARN') {
    Write-Host ("  {0}: {1} - {2}" -f $r.Status, $r.Item, $r.Detail)
  }
}

if ($counts['FAIL'] -gt 0) { exit 1 }
Write-Host ''
if ($CheckOnly -and $counts['WARN'] -gt 0) { Write-Host 'Result: CHECK - rerun without -CheckOnly to apply.'; exit 0 }
Write-Host 'Result: PASS'
exit 0
