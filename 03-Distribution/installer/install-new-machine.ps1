# 023 new-machine installer: restores the local-only pieces a fresh clone of
# https://github.com/mmmoooovv/023 is missing (toolchains, node_modules, Rust
# build cache, gitignored third-party sources, directory junctions, portable
# node runtime). Idempotent; a failed step is reported and the script exits 1.
# ASCII-only on purpose so Windows PowerShell 5.1 (ANSI codepage) parses it.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\installer\install-new-machine.ps1
#   ... -CheckOnly            # report only, change nothing
#   ... -SkipTools -SkipBuild # run a subset
#   ... -Proxy http://127.0.0.1:7897
param(
  [string]$Root = '',
  [string]$Proxy = '',
  [switch]$CheckOnly,
  [switch]$SkipTools,
  [switch]$SkipNpm,
  [switch]$SkipBuild,
  [switch]$SkipSources,
  [switch]$SkipJunctions,
  [switch]$Deploy,
  [string]$NodeUrl = 'https://nodejs.org/dist/v26.15.1/node-v26.15.1-win-x64.zip',
  [string]$MinGWUrl = 'https://github.com/niXman/mingw-builds-binaries/releases/download/16.2.0-rt_v14-rev1/x86_64-16.2.0-release-posix-seh-ucrt-rt_v14-rev1.7z',
  [string]$GhUrl = 'https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_windows_amd64.zip',
  [string]$RgUrl = 'https://github.com/BurntSushi/ripgrep/releases/download/14.1.1/ripgrep-14.1.1-x86_64-pc-windows-msvc.zip',
  [string]$UvUrl = 'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip',
  [string]$GoUrl = 'https://go.dev/dl/go1.27.2.windows-amd64.zip',
  [string]$RustupUrl = 'https://win.rustup.rs/x86_64'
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
if (-not $Proxy) {
  if ($env:HTTPS_PROXY) { $Proxy = $env:HTTPS_PROXY }
  elseif ($env:HTTP_PROXY) { $Proxy = $env:HTTP_PROXY }
}

$UserHome = $env:USERPROFILE
$Tools = Join-Path $UserHome 'tools'
$LocalBin = Join-Path $UserHome '.local\bin'
$CargoBin = Join-Path $UserHome '.cargo\bin'
$NpmGlobal = Join-Path $env:APPDATA 'npm'
$GoBin = Join-Path $Tools 'go\go\bin'

$PathPrefix = @(
  (Join-Path $Tools 'node'),
  (Join-Path $Tools 'mingw64\bin'),
  (Join-Path $Tools 'gh\bin'),
  (Join-Path $Tools 'rg'),
  $GoBin,
  $LocalBin,
  $CargoBin,
  $NpmGlobal
)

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

function Get-RemoteFile {
  param([string]$Url, [string]$Dest)
  if ($script:CheckOnly) { throw "download skipped in -CheckOnly mode: $Url" }
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $client = New-Object System.Net.WebClient
  if ($script:Proxy) { $client.Proxy = New-Object System.Net.WebProxy($script:Proxy, $true) }
  $client.Headers.Add('User-Agent', '023-installer')
  Write-Host ("        downloading {0}" -f $Url)
  $client.DownloadFile($Url, $Dest)
}

function Invoke-Git {
  param([string[]]$ArgList, [string]$WorkDir = '')
  $gitArgs = @()
  if ($script:Proxy) { $gitArgs += @('-c', "http.proxy=$script:Proxy", '-c', "https.proxy=$script:Proxy") }
  $gitArgs += $ArgList
  $prev = Get-Location
  if ($WorkDir) { Set-Location -LiteralPath $WorkDir }
  try {
    & git @gitArgs | Out-Host
    return $LASTEXITCODE
  } finally {
    Set-Location $prev
  }
}

function Get-ToolVersionLine {
  param([string]$Command, [string]$ArgLine)
  $cmd = Get-Command $Command -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  $argList = @()
  if ($ArgLine) { $argList = $ArgLine.Split(' ') }
  try {
    $out = & $cmd.Source @argList 2>&1
    $text = ($out | Out-String).Trim()
    if (-not $text) { return $null }
    $first = ($text -split "`r?`n")[0].Trim()
    return $first
  } catch {
    return $null
  }
}

function Get-CurrentPath {
  # Refresh the process PATH from the user/machine PATH plus our expected dirs.
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $parts = New-Object System.Collections.ArrayList
  foreach ($p in $PathPrefix) {
    if ((Test-Path -LiteralPath $p) -and ($parts -notcontains $p)) { [void]$parts.Add($p) }
  }
  foreach ($src in @($userPath, $machinePath)) {
    if (-not $src) { continue }
    foreach ($e in $src.Split(';')) {
      $t = $e.Trim()
      if ($t -and ($parts -notcontains $t)) { [void]$parts.Add($t) }
    }
  }
  return ($parts -join ';')
}

$env:Path = Get-CurrentPath

# ---------------------------------------------------------------------------
# 1. Toolchains
# ---------------------------------------------------------------------------

$ToolSpecs = @(
  [pscustomobject]@{ Name = 'node';    Cmd = 'node';    ArgLine = '-v';        Expected = 'v26.15.1' },
  [pscustomobject]@{ Name = 'npm';     Cmd = 'npm.cmd'; ArgLine = '-v';        Expected = '11.21.3' },
  [pscustomobject]@{ Name = 'gcc';     Cmd = 'gcc';     ArgLine = '--version'; Expected = '16.2.0' },
  [pscustomobject]@{ Name = 'gh';      Cmd = 'gh';      ArgLine = '--version'; Expected = '2.108.0' },
  [pscustomobject]@{ Name = 'ripgrep'; Cmd = 'rg';      ArgLine = '--version'; Expected = '14.1.1' },
  [pscustomobject]@{ Name = 'uv';      Cmd = 'uv';      ArgLine = '--version'; Expected = '0.14.0' },
  [pscustomobject]@{ Name = 'python';  Cmd = 'python';  ArgLine = '--version'; Expected = '3.13.18' },
  [pscustomobject]@{ Name = 'cargo';   Cmd = 'cargo';   ArgLine = '--version'; Expected = '1.101.0' },
  [pscustomobject]@{ Name = 'rustc';   Cmd = 'rustc';   ArgLine = '--version'; Expected = '1.101.0' },
  [pscustomobject]@{ Name = 'go';      Cmd = 'go';      ArgLine = 'version';   Expected = '1.27.2' }
)

function Install-Node {
  $tmp = Join-Path $env:TEMP '023-node.zip'
  $ext = Join-Path $env:TEMP '023-node-extract'
  Get-RemoteFile -Url $NodeUrl -Dest $tmp
  if (Test-Path -LiteralPath $ext) { Remove-Item -LiteralPath $ext -Recurse -Force }
  Expand-Archive -LiteralPath $tmp -DestinationPath $ext -Force
  $inner = Get-ChildItem -LiteralPath $ext -Directory | Select-Object -First 1
  if (-not $inner) { throw "unexpected node archive layout" }
  if (Test-Path -LiteralPath (Join-Path $Tools 'node')) { Remove-Item -LiteralPath (Join-Path $Tools 'node') -Recurse -Force }
  Ensure-Dir $Tools
  Move-Item -LiteralPath $inner.FullName -Destination (Join-Path $Tools 'node')
}

function Install-MinGW {
  $tmp = Join-Path $env:TEMP '023-mingw.7z'
  $ext = Join-Path $env:TEMP '023-mingw-extract'
  Get-RemoteFile -Url $MinGWUrl -Dest $tmp
  if (Test-Path -LiteralPath $ext) { Remove-Item -LiteralPath $ext -Recurse -Force }
  Ensure-Dir $ext
  # Windows 10 bsdtar reads .7z archives.
  & "$env:SystemRoot\System32\tar.exe" -xf $tmp -C $ext
  if ($LASTEXITCODE -ne 0) { throw "tar.exe could not extract $tmp (need 7-Zip or a manual WinLibs install into $Tools\mingw64)" }
  $inner = Join-Path $ext 'mingw64'
  if (-not (Test-Path -LiteralPath (Join-Path $inner 'bin\gcc.exe'))) { throw "unexpected mingw archive layout (no mingw64\bin\gcc.exe)" }
  if (Test-Path -LiteralPath (Join-Path $Tools 'mingw64')) { Remove-Item -LiteralPath (Join-Path $Tools 'mingw64') -Recurse -Force }
  Move-Item -LiteralPath $inner -Destination (Join-Path $Tools 'mingw64')
}

function Install-Gh {
  $tmp = Join-Path $env:TEMP '023-gh.zip'
  $ext = Join-Path $env:TEMP '023-gh-extract'
  Get-RemoteFile -Url $GhUrl -Dest $tmp
  if (Test-Path -LiteralPath $ext) { Remove-Item -LiteralPath $ext -Recurse -Force }
  Expand-Archive -LiteralPath $tmp -DestinationPath $ext -Force
  $exe = Get-ChildItem -LiteralPath $ext -Recurse -Filter 'gh.exe' | Select-Object -First 1
  if (-not $exe) { throw "gh.exe not found in archive" }
  $destDir = Join-Path $Tools 'gh\bin'
  Ensure-Dir $destDir
  Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $destDir 'gh.exe') -Force
}

function Install-Ripgrep {
  $tmp = Join-Path $env:TEMP '023-rg.zip'
  $ext = Join-Path $env:TEMP '023-rg-extract'
  Get-RemoteFile -Url $RgUrl -Dest $tmp
  if (Test-Path -LiteralPath $ext) { Remove-Item -LiteralPath $ext -Recurse -Force }
  Expand-Archive -LiteralPath $tmp -DestinationPath $ext -Force
  $exe = Get-ChildItem -LiteralPath $ext -Recurse -Filter 'rg.exe' | Select-Object -First 1
  if (-not $exe) { throw "rg.exe not found in archive" }
  $destDir = Join-Path $Tools 'rg'
  Ensure-Dir $destDir
  Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $destDir 'rg.exe') -Force
}

function Install-Uv {
  $tmp = Join-Path $env:TEMP '023-uv.zip'
  $ext = Join-Path $env:TEMP '023-uv-extract'
  Get-RemoteFile -Url $UvUrl -Dest $tmp
  if (Test-Path -LiteralPath $ext) { Remove-Item -LiteralPath $ext -Recurse -Force }
  Expand-Archive -LiteralPath $tmp -DestinationPath $ext -Force
  $exe = Get-ChildItem -LiteralPath $ext -Recurse -Filter 'uv.exe' | Select-Object -First 1
  if (-not $exe) { throw "uv.exe not found in archive" }
  Ensure-Dir $LocalBin
  Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $LocalBin 'uv.exe') -Force
  $uvx = Join-Path $exe.DirectoryName 'uvx.exe'
  if (Test-Path -LiteralPath $uvx) { Copy-Item -LiteralPath $uvx -Destination (Join-Path $LocalBin 'uvx.exe') -Force }
}

function Install-Python {
  $uv = Get-Command 'uv' -ErrorAction SilentlyContinue
  if (-not $uv) { throw "uv is required before Python can be installed" }
  & $uv.Source 'python' 'install' '3.13.18'
  if ($LASTEXITCODE -ne 0) { throw "uv python install 3.13.18 failed (exit $LASTEXITCODE)" }
}

function Install-Rust {
  $tmp = Join-Path $env:TEMP '023-rustup-init.exe'
  Get-RemoteFile -Url $RustupUrl -Dest $tmp
  & $tmp '-y' '--default-host' 'x86_64-pc-windows-gnu' '--profile' 'default'
  if ($LASTEXITCODE -ne 0) { throw "rustup-init failed (exit $LASTEXITCODE)" }
}

function Install-Go {
  $tmp = Join-Path $env:TEMP '023-go.zip'
  $ext = Join-Path $env:TEMP '023-go-extract'
  Get-RemoteFile -Url $GoUrl -Dest $tmp
  if (Test-Path -LiteralPath $ext) { Remove-Item -LiteralPath $ext -Recurse -Force }
  Expand-Archive -LiteralPath $tmp -DestinationPath $ext -Force
  $inner = Join-Path $ext 'go'
  if (-not (Test-Path -LiteralPath (Join-Path $inner 'bin\go.exe'))) { throw "unexpected go archive layout" }
  if (Test-Path -LiteralPath (Join-Path $Tools 'go')) { Remove-Item -LiteralPath (Join-Path $Tools 'go') -Recurse -Force }
  Ensure-Dir $Tools
  Move-Item -LiteralPath $inner -Destination (Join-Path $Tools 'go')
}

function Invoke-ToolchainStep {
  Write-Host ''
  Write-Host '== 1. Toolchains =='

  $installers = @{
    'node'    = { Install-Node }
    'gcc'     = { Install-MinGW }
    'gh'      = { Install-Gh }
    'ripgrep' = { Install-Ripgrep }
    'uv'      = { Install-Uv }
    'python'  = { Install-Python }
    'cargo'   = { Install-Rust }
    'go'      = { Install-Go }
  }

  # npm ships with node and rustc with cargo.
  $order = @('node', 'gcc', 'gh', 'ripgrep', 'uv', 'python', 'cargo', 'go')

  foreach ($name in $order) {
    $spec = $ToolSpecs | Where-Object { $_.Name -eq $name } | Select-Object -First 1
    $line = Get-ToolVersionLine -Command $spec.Cmd -ArgLine $spec.ArgLine
    if (-not $line) {
      if ($SkipTools) { Add-Result 'FAIL' $name ("missing and -SkipTools was given; install " + $spec.Expected + " manually"); continue }
      if ($CheckOnly) { Add-Result 'WARN' $name ("missing (expected " + $spec.Expected + "); rerun without -CheckOnly to install"); continue }
      Write-Host ("[install] {0} {1}" -f $name, $spec.Expected)
      try {
        & $installers[$name]
        $env:Path = Get-CurrentPath
        $line = Get-ToolVersionLine -Command $spec.Cmd -ArgLine $spec.ArgLine
        if (-not $line) { Add-Result 'FAIL' $name "installer ran but $($spec.Cmd) is still not on PATH"; continue }
        Add-Result 'FIXED' $name ("installed: " + $line)
      } catch {
        Add-Result 'FAIL' $name ("install failed: " + $_.Exception.Message)
      }
    } elseif ($line -notlike ("*" + $spec.Expected + "*")) {
      Add-Result 'WARN' $name ("version mismatch: expected " + $spec.Expected + ", found '" + $line + "'")
    } else {
      Add-Result 'OK' $name $line
    }
  }

  # npm / rustc companion checks (not installed separately).
  foreach ($pair in @(
      @('npm', 'npm.cmd', '-v', '11.21.3'),
      @('rustc', 'rustc', '--version', '1.101.0'))) {
    $line = Get-ToolVersionLine -Command $pair[1] -ArgLine $pair[2]
    if (-not $line) { Add-Result 'FAIL' $pair[0] 'missing' }
    elseif ($line -notlike ("*" + $pair[3] + "*")) { Add-Result 'WARN' $pair[0] ("version mismatch: expected " + $pair[3] + ", found '" + $line + "'") }
    else { Add-Result 'OK' $pair[0] $line }
  }
}

function Invoke-PathStep {
  Write-Host ''
  Write-Host '== 2. User PATH =='
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @()
  if ($userPath) { $entries = $userPath.Split(';') | Where-Object { $_.Trim() } }
  $missing = @()
  foreach ($p in $PathPrefix) {
    if (($entries -notcontains $p) -and (Test-Path -LiteralPath $p)) { $missing += $p }
  }
  if ($missing.Count -eq 0) {
    Add-Result 'OK' 'user PATH' 'all tool directories are already present'
    return
  }
  if ($CheckOnly) {
    Add-Result 'WARN' 'user PATH' ("missing entries: " + ($missing -join '; '))
    return
  }
  $prefixed = @()
  foreach ($p in $PathPrefix) {
    if (($prefixed -notcontains $p) -and (($missing -contains $p) -or ($entries -contains $p))) { $prefixed += $p }
  }
  $rest = @()
  foreach ($e in $entries) {
    if (($rest -notcontains $e) -and ($prefixed -notcontains $e)) { $rest += $e }
  }
  $newPath = (($prefixed + $rest) -join ';')
  [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
  $env:Path = Get-CurrentPath
  Add-Result 'FIXED' 'user PATH' ("prepended: " + ($missing -join '; ') + " (open a new terminal to pick it up)")
}

# ---------------------------------------------------------------------------
# 3. Third-party sources (gitignored in 023, tracked in their own repos)
# ---------------------------------------------------------------------------

function Invoke-SourcesStep {
  Write-Host ''
  Write-Host '== 3. Third-party sources =='

  $sourceSpecs = @(
    [pscustomobject]@{ Id = 'zword'; Url = 'https://github.com/sai2fast/zword.git'; Branch = '' },
    [pscustomobject]@{ Id = 'rea';   Url = 'https://github.com/Morluto/Rea.git';    Branch = '' },
    [pscustomobject]@{ Id = 'artex'; Url = 'https://github.com/BaaRai/ARTEX.git';   Branch = 'v0.7.3' }
  )

  foreach ($s in $sourceSpecs) {
    $dest = Join-Path $Root ("01-Development\source\" + $s.Id)
    $hasContent = $false
    if (Test-Path -LiteralPath $dest) {
      $hasContent = @(Get-ChildItem -LiteralPath $dest -Force | Select-Object -First 1).Count -gt 0
    }
    if ($hasContent) {
      Add-Result 'OK' ("source/" + $s.Id) ("present: " + $dest)
      continue
    }
    if ($CheckOnly) { Add-Result 'WARN' ("source/" + $s.Id) ("missing; would clone " + $s.Url); continue }
    Ensure-Dir (Split-Path $dest -Parent)
    $cloneArgs = @('clone', '--depth', '1')
    if ($s.Branch) { $cloneArgs += @('--branch', $s.Branch) }
    $cloneArgs += @($s.Url, $dest)
    Write-Host ("[clone] {0} -> {1}" -f $s.Url, $dest)
    $code = Invoke-Git -ArgList $cloneArgs
    if ($code -ne 0) { Add-Result 'FAIL' ("source/" + $s.Id) ("git clone failed (exit $code): " + $s.Url); continue }
    Add-Result 'FIXED' ("source/" + $s.Id) ("cloned " + $s.Url)
  }

  # Red-team swarm: 21 shallow clones driven by the existing manifest script.
  $swarmDir = Join-Path $Root '01-Development\source\swarm'
  $swarmCount = 0
  if (Test-Path -LiteralPath $swarmDir) {
    $swarmCount = @(Get-ChildItem -LiteralPath $swarmDir -Directory -Force).Count
  }
  if ($swarmCount -ge 21) {
    Add-Result 'OK' 'source/swarm' ("present ($swarmCount projects)")
  } elseif ($CheckOnly) {
    Add-Result 'WARN' 'source/swarm' ("missing or partial ($swarmCount/21); run install-redteam-swarm.ps1")
  } else {
    $swarmScript = Join-Path $Root '03-Distribution\portable\install-redteam-swarm.ps1'
    if (-not (Test-Path -LiteralPath $swarmScript)) {
      Add-Result 'FAIL' 'source/swarm' ("manifest script not found: " + $swarmScript)
    } else {
      Write-Host '[clone] red-team swarm (21 projects)'
      & powershell -NoProfile -ExecutionPolicy Bypass -File $swarmScript -Root $Root
      if ($LASTEXITCODE -ne 0) { Add-Result 'FAIL' 'source/swarm' ("install-redteam-swarm.ps1 failed (exit $LASTEXITCODE)") }
      else { Add-Result 'FIXED' 'source/swarm' 'cloned via install-redteam-swarm.ps1' }
    }
  }
}

# ---------------------------------------------------------------------------
# 4. npm install
# ---------------------------------------------------------------------------

function Invoke-NpmStep {
  Write-Host ''
  Write-Host '== 4. node_modules =='
  if ($SkipNpm) { Add-Result 'SKIP' 'node_modules' '-SkipNpm was given'; return }

  $npmDirs = @(
    '03-Distribution\portable\DSH-Rust\dsh-web',
    '01-Development\source\dsh-harness-rs\dsh-web'
  )

  foreach ($rel in $npmDirs) {
    $dir = Join-Path $Root $rel
    $pkg = Join-Path $dir 'package.json'
    $nm = Join-Path $dir 'node_modules'
    if (-not (Test-Path -LiteralPath $pkg)) {
      Add-Result 'FAIL' $rel 'package.json missing; repository checkout is incomplete'
      continue
    }
    if (Test-Path -LiteralPath $nm) {
      $hasNm = @(Get-ChildItem -LiteralPath $nm -Force | Select-Object -First 1).Count -gt 0
      if ($hasNm) { Add-Result 'OK' ($rel + '\node_modules') 'present'; continue }
    }
    if ($CheckOnly) { Add-Result 'WARN' ($rel + '\node_modules') 'missing; rerun without -CheckOnly to run npm install'; continue }

    $npm = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
    if (-not $npm) { Add-Result 'FAIL' $rel 'npm is not on PATH'; continue }
    Write-Host ("[npm] install in {0}" -f $dir)
    Push-Location -LiteralPath $dir
    try {
      & $npm.Source 'install' '--no-audit' '--no-fund'
      $code = $LASTEXITCODE
    } finally {
      Pop-Location
    }
    if ($code -ne 0) { Add-Result 'FAIL' ($rel + '\node_modules') ("npm install failed (exit $code)"); continue }

    # The tracked package.json is only a stub; the official frontend packages
    # (@deepseek-ai/...) are not fetched by npm install.
    $needsOfficial = $rel -like '*portable\DSH-Rust\dsh-web'
    if ($needsOfficial -and (-not (Test-Path -LiteralPath (Join-Path $nm '@deepseek-ai')))) {
      Add-Result 'WARN' ($rel + '\node_modules') 'npm install finished but @deepseek-ai/* is absent; copy node_modules from the old machine or the installed DeepSeek Harness'
    } else {
      Add-Result 'FIXED' ($rel + '\node_modules') 'npm install finished'
    }
  }
}

# ---------------------------------------------------------------------------
# 5. Rust build
# ---------------------------------------------------------------------------

function Invoke-BuildStep {
  Write-Host ''
  Write-Host '== 5. Rust build =='
  if ($SkipBuild) { Add-Result 'SKIP' 'cargo build' '-SkipBuild was given'; return }

  $targets = @(
    [pscustomobject]@{ Dir = '01-Development\source\dsh-harness-rs'; Exe = 'target\release\dsh-harness-rs.exe' },
    [pscustomobject]@{ Dir = '01-Development\source\zword'; Exe = 'target\release\zword.exe' }
  )

  $cargo = Get-Command 'cargo' -ErrorAction SilentlyContinue
  foreach ($t in $targets) {
    $dir = Join-Path $Root $t.Dir
    if (-not (Test-Path -LiteralPath (Join-Path $dir 'Cargo.toml'))) {
      Add-Result 'WARN' $t.Dir 'Cargo.toml not present, skipped'
      continue
    }
    $exePath = Join-Path $dir $t.Exe
    if ($CheckOnly) {
      if (Test-Path -LiteralPath $exePath) { Add-Result 'OK' $t.Dir ('built: ' + $t.Exe) }
      else { Add-Result 'WARN' $t.Dir ('build output missing: ' + $t.Exe) }
      continue
    }
    if (-not $cargo) { Add-Result 'FAIL' $t.Dir 'cargo is not on PATH'; continue }
    Write-Host ("[cargo] build --release in {0}" -f $dir)
    Push-Location -LiteralPath $dir
    try {
      & $cargo.Source 'build' '--release'
      $code = $LASTEXITCODE
    } finally {
      Pop-Location
    }
    if ($code -ne 0) { Add-Result 'FAIL' $t.Dir ("cargo build --release failed (exit $code)"); continue }
    if (-not (Test-Path -LiteralPath $exePath)) { Add-Result 'FAIL' $t.Dir ("build succeeded but " + $t.Exe + " is missing"); continue }
    Add-Result 'FIXED' $t.Dir ('built: ' + $t.Exe)
  }

  # zword MCP row (mcp-server-zword) points at source/zword/bin/zword-mcp.exe: publish the
  # release build there after compiling.
  $zwordRelease = Join-Path $Root '01-Development\source\zword\target\release'
  $zwordBin = Join-Path $Root '01-Development\source\zword\bin'
  foreach ($exeName in @('zword.exe', 'zword-mcp.exe')) {
    $src = Join-Path $zwordRelease $exeName
    $dst = Join-Path $zwordBin $exeName
    if (Test-Path -LiteralPath $dst) {
      Add-Result 'OK' 'zword/bin' ($exeName + ' present')
      continue
    }
    if (-not (Test-Path -LiteralPath $src)) {
      if ($CheckOnly) { Add-Result 'WARN' 'zword/bin' ($exeName + ' missing') }
      continue
    }
    if ($CheckOnly) { Add-Result 'WARN' 'zword/bin' ($exeName + ' missing; would copy from target/release'); continue }
    Ensure-Dir $zwordBin
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Add-Result 'FIXED' 'zword/bin' ($exeName + ' copied')
  }

  # ARTEX MCP server (Go): source/artex/bin/artex-mcp-server.exe is gitignored.
  $artexDir = Join-Path $Root '01-Development\source\artex'
  $artexExe = Join-Path $artexDir 'bin\artex-mcp-server.exe'
  if (Test-Path -LiteralPath $artexExe) {
    Add-Result 'OK' 'artex-mcp-server' 'built'
  } elseif (-not (Test-Path -LiteralPath (Join-Path $artexDir 'go.mod'))) {
    Add-Result 'WARN' 'artex-mcp-server' 'artex source not present, skipped'
  } elseif ($CheckOnly) {
    Add-Result 'WARN' 'artex-mcp-server' 'build output missing: bin\artex-mcp-server.exe'
  } elseif (-not (Get-Command 'go' -ErrorAction SilentlyContinue)) {
    Add-Result 'FAIL' 'artex-mcp-server' 'go is not on PATH'
  } else {
    Write-Host ("[go] build artex-mcp-server in {0}" -f $artexDir)
    Push-Location -LiteralPath $artexDir
    try {
      & go build -trimpath -o 'bin\artex-mcp-server.exe' './cmd/artex-mcp-server'
      $goCode = $LASTEXITCODE
    } finally {
      Pop-Location
    }
    if ($goCode -ne 0) { Add-Result 'FAIL' 'artex-mcp-server' ("go build failed (exit " + $goCode + ")") }
    elseif (Test-Path -LiteralPath $artexExe) { Add-Result 'FIXED' 'artex-mcp-server' 'built' }
    else { Add-Result 'FAIL' 'artex-mcp-server' 'go build succeeded but bin\artex-mcp-server.exe is missing' }
  }

  if (-not $CheckOnly -and $SkipBuild -eq $false) {
    $built = Join-Path $Root '01-Development\source\dsh-harness-rs\target\release\dsh-harness-rs.exe'
    $portableExe = Join-Path $Root '03-Distribution\portable\DSH-Rust\DSH-Rust.exe'
    if ($Deploy -and (Test-Path -LiteralPath $built)) {
      Copy-Item -LiteralPath $built -Destination $portableExe -Force
      Add-Result 'FIXED' 'portable DSH-Rust.exe' 'deployed from cargo build --release'
    } elseif (Test-Path -LiteralPath $built) {
      Add-Result 'OK' 'portable DSH-Rust.exe' 'left untouched (pass -Deploy to copy the fresh build over it)'
    }
  }
}

# ---------------------------------------------------------------------------
# 6. Portable node runtime
# ---------------------------------------------------------------------------

function Invoke-PortableNodeStep {
  Write-Host ''
  Write-Host '== 6. Portable node runtime =='
  $nodeDir = Join-Path $Root '03-Distribution\portable\DSH-Rust\node'
  $nodeExe = Join-Path $nodeDir 'node.exe'
  if (Test-Path -LiteralPath $nodeExe) {
    Add-Result 'OK' 'portable node' $nodeExe
    return
  }
  if ($CheckOnly) { Add-Result 'WARN' 'portable node' 'node.exe missing; it is gitignored (see 01-Development/docs/new-machine-checklist.md)'; return }
  $sysNode = Get-Command 'node' -ErrorAction SilentlyContinue
  if (-not $sysNode) { Add-Result 'FAIL' 'portable node' 'system node is not on PATH, cannot seed portable node.exe'; return }
  Ensure-Dir $nodeDir
  Copy-Item -LiteralPath $sysNode.Source -Destination $nodeExe -Force
  Add-Result 'FIXED' 'portable node' 'copied system node.exe; checksum differs from the original v24 runtime in 03-Distribution/integrity/checksums.sha256'
}

# ---------------------------------------------------------------------------
# 7. Directory junctions
# ---------------------------------------------------------------------------

function Invoke-JunctionStep {
  Write-Host ''
  Write-Host '== 7. Directory junctions =='
  if ($SkipJunctions) { Add-Result 'SKIP' 'junctions' '-SkipJunctions was given'; return }

  $junctions = @(
    [pscustomobject]@{ Link = '01-Development\plugins'; Target = '01-Development\source\dsh-harness-rs\plugins' }
  )

  foreach ($j in $junctions) {
    $linkPath = Join-Path $Root $j.Link
    $targetPath = Join-Path $Root $j.Target
    if (-not (Test-Path -LiteralPath $targetPath)) {
      Add-Result 'FAIL' $j.Link ("junction target missing: " + $j.Target)
      continue
    }
    $targetFull = (Resolve-Path -LiteralPath $targetPath).Path
    if (Test-Path -LiteralPath $linkPath) {
      $item = Get-Item -LiteralPath $linkPath -Force
      $isReparse = ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
      if (-not $isReparse) {
        Add-Result 'FAIL' $j.Link ('exists as a real directory (not a junction); move it aside before rerunning: ' + $linkPath)
        continue
      }
      $current = @($item.Target) | Select-Object -First 1
      if ($current) {
        $currentFull = $current.ToString().TrimEnd('\')
        if ($currentFull -ieq $targetFull.TrimEnd('\')) {
          Add-Result 'OK' $j.Link ('junction -> ' + $j.Target)
          continue
        }
      }
      if ($CheckOnly) { Add-Result 'WARN' $j.Link ('junction points elsewhere; would relink to ' + $j.Target); continue }
      & cmd.exe /c "rmdir `"$linkPath`""
      if ($LASTEXITCODE -ne 0) { Add-Result 'FAIL' $j.Link 'could not remove stale junction'; continue }
      New-Item -ItemType Junction -Path $linkPath -Target $targetFull | Out-Null
      Add-Result 'FIXED' $j.Link ('junction rebuilt -> ' + $j.Target)
    } else {
      if ($CheckOnly) { Add-Result 'WARN' $j.Link ('missing junction; would link to ' + $j.Target); continue }
      New-Item -ItemType Junction -Path $linkPath -Target $targetFull | Out-Null
      Add-Result 'FIXED' $j.Link ('junction created -> ' + $j.Target)
    }
  }
}

# ---------------------------------------------------------------------------
# Run
# ---------------------------------------------------------------------------

Write-Host ("023 new-machine installer  root={0}  proxy={1}  checkOnly={2}" -f $Root, ($(if ($Proxy) { $Proxy } else { '(none)' })), $CheckOnly)

Invoke-ToolchainStep
Invoke-PathStep
if (-not $SkipSources) { Invoke-SourcesStep } else { Add-Result 'SKIP' 'third-party sources' '-SkipSources was given' }
Invoke-NpmStep
Invoke-BuildStep
Invoke-PortableNodeStep
Invoke-JunctionStep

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

if ($counts['FAIL'] -gt 0) {
  Write-Host ''
  Write-Host 'Result: FAIL - see the FAIL lines above, fix them and rerun this script.'
  exit 1
}
if ($CheckOnly -and $counts['WARN'] -gt 0) {
  Write-Host ''
  Write-Host 'Result: CHECK - some items still need installing; rerun without -CheckOnly.'
  exit 0
}
Write-Host ''
Write-Host 'Result: PASS'
exit 0
