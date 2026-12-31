# Add multi-provider routes (@deepseek-ai/dsh-llm-pi-ai) to the 023 DSH profile.
# Idempotent: does nothing when llm-pi-ai-openai is already present.
# ASCII-only on purpose so Windows PowerShell 5.1 (ANSI codepage) parses it.
param(
  [string]$DshHome = (Join-Path $env:APPDATA 'DeepSeekHarnessRust\dsh-home'),
  [string]$Profile = 'dsh',
  [string]$PatchPath = '',
  [string]$HostUrl = 'http://127.0.0.1:53221',
  [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'

if (-not $PatchPath) {
  $PatchPath = Join-Path $DshHome "profiles\$Profile\cordis.patch.yml"
}
if (-not (Test-Path -LiteralPath $PatchPath)) {
  Write-Error "Profile patch not found: $PatchPath (launch DSH-Rust once to create the profile first)"
}

$text = Get-Content -LiteralPath $PatchPath -Raw -Encoding UTF8
if ($text -match '(?m)^\s*-\s*id:\s*llm-pi-ai-openai\s*$') {
  Write-Host "[ok] Multi-provider routes already present, nothing to do: $PatchPath"
  return
}

$markerStart = '# >>> 023 multi-model providers (dsh-llm-pi-ai) >>>'
$markerEnd = '# <<< 023 multi-model providers (dsh-llm-pi-ai) <<<'
$block = @"

$markerStart
- insert:
    - id: llm-pi-ai-openai
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: openai
        displayName: OpenAI
        apiKeyEnv: OPENAI_API_KEY
    - id: llm-pi-ai-anthropic
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: anthropic
        displayName: Anthropic
        apiKeyEnv: ANTHROPIC_API_KEY
    - id: llm-pi-ai-google
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: google
        displayName: Google
        apiKeyEnv: GEMINI_API_KEY
    - id: llm-pi-ai-openrouter
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: openrouter
        displayName: OpenRouter
        apiKeyEnv: OPENROUTER_API_KEY
    - id: llm-pi-ai-xai
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: xai
        displayName: xAI
        apiKeyEnv: XAI_API_KEY
    - id: llm-pi-ai-groq
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: groq
        displayName: Groq
        apiKeyEnv: GROQ_API_KEY
    - id: llm-pi-ai-moonshot
      name: "@deepseek-ai/dsh-llm-pi-ai/provider"
      config:
        provider: moonshotai
        displayName: Moonshot
        apiKeyEnv: MOONSHOT_API_KEY
$markerEnd
"@

$backup = "$PatchPath.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $PatchPath -Destination $backup
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($PatchPath, $text.TrimEnd() + "`r`n" + $block, $utf8NoBom)
Write-Host "[ok] Added 7 pi-ai provider routes to: $PatchPath"
Write-Host "[ok] Backup written: $backup"

if ($NoRestart) {
  Write-Host "[i] Skipped Host restart (-NoRestart). Restart DSH-Rust or POST $HostUrl/__desktop/restart to apply."
  return
}
try {
  $resp = Invoke-WebRequest -Uri "$HostUrl/__desktop/restart" -Method Post -TimeoutSec 5 -UseBasicParsing
  Write-Host "[ok] Asked the running DSH Host to restart (HTTP $($resp.StatusCode)). Providers appear under Settings -> Models in a few seconds."
} catch {
  Write-Warning "Could not reach the running DSH Host ($($_.Exception.Message)). Restart DSH-Rust manually to apply the patch."
}
