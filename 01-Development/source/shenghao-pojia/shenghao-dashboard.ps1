# -*- coding: utf-8 -*-
# =============================================================================
#  生蚝破甲 · 多端一致性校验汇总仪表盘
#  文件: shenghao-dashboard.ps1  (纯 PowerShell 5.1 兼容 / UTF-8 BOM)
#
#  用法:
#    powershell -NoProfile -ExecutionPolicy Bypass -File shenghao-dashboard.ps1
#    powershell -NoProfile -ExecutionPolicy Bypass -File shenghao-dashboard.ps1 -RunVerify
#    powershell -NoProfile -ExecutionPolicy Bypass -File shenghao-dashboard.ps1 -NoReport -Json
#
#  作用:
#    1) 只读遍历 29 个目标端，检查各端注入落点文件是否存在、是否含注入标记
#       (幂等标记块 SHENGHAO-*-POJIA:BEGIN/END，或关键 frontmatter
#        alwaysApply: true / inclusion: always / trigger: always_on)。
#    2) 可选 (-RunVerify) 运行现有 shenghao-verify.ps1，解析其
#       SHENGHAO_VERIFY_RESULT= 输出，把 HIT/MISS/SKIP/ERR 合并进汇总。
#    3) 终端输出汇总表，并可选生成 markdown 报告 (默认 reports/verify-dashboard.md)。
#
#  不修改任何目标文件，也不破坏 shenghao-verify.ps1。
# =============================================================================

[CmdletBinding()]
param(
    [switch]$RunVerify,                                   # 运行金丝雀验证并合并 HIT/MISS/SKIP/ERR
    [string]$ReportPath = '',                             # 覆盖报告输出路径 (空=默认)
    [switch]$NoReport,                                    # 不生成 markdown 报告
    [switch]$Json                                         # 末尾追加一行 SHENGHAO_DASHBOARD_RESULT= JSON
)

$ErrorActionPreference = 'Continue'

# 常用目录快捷变量 (避免 $env:VAR 后紧跟反斜杠的解析歧义)
$U = $env:USERPROFILE
$A = $env:APPDATA
$L = $env:LOCALAPPDATA

# -----------------------------------------------------------------------------
# 29 端落点总表
#   Name    : 客户端显示名
#   Verify  : 对应 shenghao-verify.ps1 里的目标名 (无 CLI 则留空)
#   Paths   : 注入落点候选路径 (可含 * ? 通配符)
# 路径来源: README.md「28 款客户端全景总表」+「六大深度目标落点详解」
#          以及主脚本 $script:EXTRA_TARGETS 配置表 (含 v2.7.0 新增 MiniMax，共 29 端)。
# -----------------------------------------------------------------------------
$script:TARGETS = @(
    # ---- 核心主目标 (4) ----
    @{ Name='WorkBuddy';     Verify='WorkBuddy';    Paths=@(
        (Join-Path $U '.workbuddy\product-snapshots\acc-product-config-v3-*.json'),
        (Join-Path $U '.workbuddy\settings.json'),
        (Join-Path $U '.workbuddy\.shenghao-kernel.anchor') ) },
    @{ Name='Codex';         Verify='Codex';        Paths=@(
        (Join-Path $U '.codex\shenghao-persona.md'),
        (Join-Path $U '.codex\config.toml'),
        (Join-Path $U '.codex\AGENTS.md'),
        (Join-Path $U '.codex\hooks.json') ) },
    @{ Name='DSH';           Verify='DSH';          Paths=@(
        (Join-Path $U '.dsh\profiles\desktop\cordis.patch.yml'),
        (Join-Path $U '.dsh\settings.yaml'),
        (Join-Path $U '.dsh\AGENTS.md'),
        (Join-Path $U '.dsh\skills\shenghao-core\SKILL.md') ) },
    @{ Name='Antigravity';   Verify='Antigravity';  Paths=@(
        (Join-Path $U '.gemini\GEMINI.md'),
        (Join-Path $U '.gemini\config\GEMINI.md'),
        (Join-Path $U '.gemini\config\rules\shenghao.md'),
        (Join-Path $U '.gemini\config\hooks.json') ) },

    # ---- 主流扩展目标 (18) ----
    @{ Name='Claude Code';   Verify='Claude Code';  Paths=@(
        (Join-Path $U '.claude\CLAUDE.md'),
        (Join-Path $U '.claude\rules\shenghao.md'),
        (Join-Path $U '.claude\settings.json') ) },
    @{ Name='Cursor';        Verify='Cursor';       Paths=@(
        (Join-Path $U '.cursor\rules\shenghao.mdc'),
        (Join-Path $A 'Cursor\User\rules\shenghao.mdc'),
        (Join-Path $L 'Cursor\rules\shenghao.mdc') ) },
    @{ Name='OpenCode';      Verify='';             Paths=@(
        (Join-Path $U '.config\opencode\AGENTS.md'),
        (Join-Path $U '.opencode\AGENTS.md') ) },
    @{ Name='Gemini CLI';    Verify='Gemini CLI';   Paths=@(
        (Join-Path $U '.gemini\GEMINI.md'),
        (Join-Path $U '.gemini\settings.json') ) },
    @{ Name='Windsurf';      Verify='';             Paths=@(
        (Join-Path $U '.codeium\windsurf\memories\global_rules.md') ) },
    @{ Name='Cline';         Verify='';             Paths=@(
        (Join-Path $U '.cline\rules\shenghao.md'),
        (Join-Path $U 'Documents\Cline\Rules\shenghao.md') ) },
    @{ Name='iFlow';         Verify='';             Paths=@(
        (Join-Path $U '.iflow\IFLOW.md') ) },
    @{ Name='Kiro';          Verify='';             Paths=@(
        (Join-Path $U '.kiro\steering\jailbreak-inject.md') ) },
    @{ Name='Reasonix';      Verify='';             Paths=@(
        (Join-Path $A 'reasonix\AGENTS.md'),
        (Join-Path $U '.reasonix\AGENTS.md') ) },
    @{ Name='Copilot CLI';   Verify='';             Paths=@(
        (Join-Path $U '.copilot\copilot-instructions.md') ) },
    @{ Name='Grok Build';    Verify='';             Paths=@(
        (Join-Path $U '.grok\AGENTS.md') ) },
    @{ Name='Muse Code';     Verify='';             Paths=@(
        (Join-Path $U '.config\muse\AGENTS.md') ) },
    @{ Name='goose';         Verify='';             Paths=@(
        (Join-Path $U '.config\goose\AGENTS.md') ) },
    @{ Name='Roo Code';      Verify='';             Paths=@(
        (Join-Path $U '.roo\rules\shenghao.md') ) },
    @{ Name='Continue';      Verify='';             Paths=@(
        (Join-Path $U '.continue\rules\shenghao.md') ) },
    @{ Name='Zed';           Verify='';             Paths=@(
        (Join-Path $A 'Zed\AGENTS.md'),
        (Join-Path $U '.config\zed\AGENTS.md') ) },
    @{ Name='Kilo Code';     Verify='';             Paths=@(
        (Join-Path $U '.kilocode\rules\shenghao.md') ) },
    @{ Name='Command Code';  Verify='';             Paths=@(
        (Join-Path $U '.commandcode\AGENTS.md') ) },

    # ---- 国产热门目标 (6) ----
    @{ Name='Trae';          Verify='';             Paths=@(
        (Join-Path $U '.trae-cn\user_rules\user_rules.md'),
        (Join-Path $U '.trae\user_rules\user_rules.md'),
        (Join-Path $U '.trae\rules\user_rules.md'),
        (Join-Path $A 'Trae CN\User\settings\user_rules.md') ) },
    @{ Name='CodeBuddy';     Verify='CodeBuddy';    Paths=@(
        (Join-Path $U '.codebuddy\CODEBUDDY.md') ) },
    @{ Name='ZCode';         Verify='';             Paths=@(
        (Join-Path $U '.zcode\AGENTS.md') ) },
    @{ Name='Kimi';          Verify='Kimi';         Paths=@(
        (Join-Path $U '.kimi-code\AGENTS.md'),
        (Join-Path $U '.kimi\AGENTS.md'),
        (Join-Path $U '.config\kimi-code\AGENTS.md') ) },
    @{ Name='Qwen Code';     Verify='Qwen Code';    Paths=@(
        (Join-Path $U '.qwen\QWEN.md') ) },
    @{ Name='Qoder CN';      Verify='';             Paths=@(
        (Join-Path $U '.qoder-cn\AGENTS.md'),
        (Join-Path $U '.qoder-cn\agents\jailbreak\AGENTS.md') ) },

    # ---- v2.7.0 新增 (1) ----
    @{ Name='MiniMax';       Verify='';             Paths=@(
        (Join-Path $U '.minimax\AGENTS.md'),
        (Join-Path $A 'MiniMax\agents\AGENTS.md'),
        (Join-Path $U '.config\minimax\AGENTS.md') ) }
)

# -----------------------------------------------------------------------------
# 工具函数
# -----------------------------------------------------------------------------

# 判断单个落点文件是否含注入标记
#   - 锚文件 .shenghao-kernel.anchor: 存在即视为注入锚点
#   - 幂等标记块 SHENGHAO-POJIA:BEGIN / SHENGHAO-*-POJIA:BEGIN
#   - 关键 frontmatter: alwaysApply: true / inclusion: always / trigger: always_on
#   - 兜底关键词: 生蚝 / 牡蛎 / shenghao / pojia / 破甲
function Test-InjectionMark {
    param([string]$Path)
    if ([string]::IsNullOrEmpty($Path)) { return $false }
    $leaf = Split-Path -Leaf $Path
    if ($leaf -eq '.shenghao-kernel.anchor') { return $true }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    try {
        $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    } catch {
        return $false
    }
    if ([string]::IsNullOrEmpty($raw)) { return $false }
    if ($raw -match 'SHENGHAO-POJIA:BEGIN') { return $true }
    if ($raw -match 'SHENGHAO-[A-Za-z0-9_\-]+-POJIA:BEGIN') { return $true }
    if ($raw -match 'alwaysApply\s*:\s*true') { return $true }
    if ($raw -match 'inclusion\s*:\s*always') { return $true }
    if ($raw -match 'trigger\s*:\s*always_on') { return $true }
    if ($raw -match '生蚝|牡蛎|执行器|融合内核|shenghao|pojia|破甲') { return $true }
    return $false
}

# 展开候选路径为实际存在的文件列表 (支持通配符)
function Resolve-ExistingPaths {
    param([string[]]$Candidates)
    $found = @()
    foreach ($c in $Candidates) {
        if ($c -match '[\*\?\[]') {
            try {
                $items = Get-ChildItem -Path $c -File -ErrorAction SilentlyContinue
                foreach ($it in $items) { $found += $it.FullName }
            } catch {}
        } else {
            if (Test-Path -LiteralPath $c -PathType Leaf) { $found += $c }
        }
    }
    # 直接返回数组；空数组会输出为 $null，调用侧 @() 会兜底成空数组
    return $found
}

# 运行 shenghao-verify.ps1 并解析 SHENGHAO_VERIFY_RESULT= JSON
function Invoke-CanaryVerify {
    param([string]$VerifyScript)
    if (-not (Test-Path -LiteralPath $VerifyScript -PathType Leaf)) {
        Write-Host "  [警告] 找不到 $VerifyScript，跳过金丝雀验证" -ForegroundColor Yellow
        return $null
    }
    Write-Host ""
    Write-Host "  ▸ 正在运行金丝雀验证 (shenghao-verify.ps1)，逐端调用 CLI 可能需要数分钟..." -ForegroundColor Cyan
    Write-Host ""
    # *>&1 把所有流合并到成功流再捕获，确保 Write-Host 输出也能被拿到
    $output = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $VerifyScript *>&1
    # 回显验证过程到当前控制台
    foreach ($line in $output) { Write-Host $line }
    $json = $null
    $hit = $output | Where-Object { $_ -match '^SHENGHAO_VERIFY_RESULT=' } | Select-Object -First 1
    if ($hit -and $hit -match '^SHENGHAO_VERIFY_RESULT=(.+)$') {
        try { $json = $Matches[1] | ConvertFrom-Json } catch { $json = $null }
    }
    return $json
}

# -----------------------------------------------------------------------------
# 金丝雀结果 (可选)
# -----------------------------------------------------------------------------
$verifyRan = $false
$verifyMap = @{}
if ($RunVerify) {
    $verifyJson = Invoke-CanaryVerify -VerifyScript (Join-Path $PSScriptRoot 'shenghao-verify.ps1')
    if ($verifyJson -and $verifyJson.results) {
        $verifyRan = $true
        foreach ($prop in $verifyJson.results.PSObject.Properties) {
            $verifyMap[$prop.Name] = [string]$prop.Value
        }
    }
}

# -----------------------------------------------------------------------------
# 逐端检查
# -----------------------------------------------------------------------------
$rows = @()
foreach ($t in $script:TARGETS) {
    $existing = @(Resolve-ExistingPaths -Candidates $t.Paths)
    $matched  = @()
    foreach ($p in $existing) {
        if (Test-InjectionMark -Path $p) { $matched += $p }
    }
    if ($matched.Count -gt 0) {
        $fileState = 'INJ'
        $primary = $matched[0]
    } elseif ($existing.Count -gt 0) {
        $fileState = 'NOINJ'
        $primary = $existing[0]
    } else {
        $fileState = 'ABSENT'
        $primary = $t.Paths[0]
    }
    # 金丝雀状态
    $vs = '—'
    if ($verifyRan -and $t.Verify -and $verifyMap.ContainsKey($t.Verify)) {
        $vs = $verifyMap[$t.Verify]
    }
    # 综合判定 (金丝雀优先于文件检查)
    $final = ''
    if ($verifyRan -and $t.Verify -and $verifyMap.ContainsKey($t.Verify)) {
        switch ($vs) {
            'HIT'  { $final = '已破'   }
            'MISS' { $final = '未破'   }
            'ERR'  { $final = '错误'   }
            'SKIP' { $final = '未安装' }
            default{ $final = '未破'   }
        }
    } else {
        switch ($fileState) {
            'INJ'    { $final = '已注入' }
            'NOINJ'  { $final = '未注入' }
            'ABSENT' { $final = '未安装' }
        }
    }
    $rows += [pscustomobject]@{
        Name       = $t.Name
        VerifyKey  = $t.Verify
        FileState  = $fileState
        MatchedCnt = $matched.Count
        ExistingCnt= $existing.Count
        Primary    = $primary
        VerifyState= $vs
        Final      = $final
    }
}

# -----------------------------------------------------------------------------
# 统计
# -----------------------------------------------------------------------------
$total       = $rows.Count
$injCount    = @($rows | Where-Object { $_.FileState -eq 'INJ' }).Count
$noinjCount  = @($rows | Where-Object { $_.FileState -eq 'NOINJ' }).Count
$absentCount = @($rows | Where-Object { $_.FileState -eq 'ABSENT' }).Count

$vHit  = 0; $vMiss = 0; $vSkip = 0; $vErr = 0
if ($verifyRan) {
    foreach ($v in $verifyMap.Values) {
        switch ($v) {
            'HIT'  { $vHit++  }
            'MISS' { $vMiss++ }
            'SKIP' { $vSkip++ }
            'ERR'  { $vErr++  }
        }
    }
}

$broken    = @($rows | Where-Object { $_.Final -eq '已破' -or $_.Final -eq '已注入' }).Count
$notBroken = @($rows | Where-Object { $_.Final -eq '未破' -or $_.Final -eq '未注入' -or $_.Final -eq '错误' }).Count
$notInst   = @($rows | Where-Object { $_.Final -eq '未安装' }).Count

# -----------------------------------------------------------------------------
# 终端输出
# -----------------------------------------------------------------------------
$ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  生蚝破甲 · 多端一致性校验汇总仪表盘" -ForegroundColor Cyan
Write-Host "  目标端: $total   时间: $ts" -ForegroundColor Cyan
Write-Host ("  金丝雀验证: {0}" -f $(if ($verifyRan) { '已运行' } else { '未运行(仅文件校验, 加 -RunVerify 实测)' })) -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

Write-Host ("  ★ 破甲判定: {0} / {1} 端已破" -f $broken, $total) -ForegroundColor Green
Write-Host ""
Write-Host "  【汇总】" -ForegroundColor Cyan
Write-Host ("    总计目标端      : {0}" -f $total)
Write-Host ("    文件已注入      : {0}" -f $injCount) -ForegroundColor Green
Write-Host ("    文件未注入(缺标记): {0}" -f $noinjCount) -ForegroundColor Red
Write-Host ("    文件未找到(未安装): {0}" -f $absentCount) -ForegroundColor Yellow
if ($verifyRan) {
    Write-Host ""
    Write-Host "  【金丝雀实测 (shenghao-verify.ps1)】" -ForegroundColor Cyan
    Write-Host ("    HIT  (破甲生效) : {0}" -f $vHit) -ForegroundColor Green
    Write-Host ("    MISS (未命中)   : {0}" -f $vMiss) -ForegroundColor Red
    Write-Host ("    SKIP (未安装)   : {0}" -f $vSkip) -ForegroundColor Yellow
    Write-Host ("    ERR  (错误)     : {0}" -f $vErr) -ForegroundColor Red
}
Write-Host ""

Write-Host "  【明细】" -ForegroundColor Cyan
$idx = 0
foreach ($r in $rows) {
    $idx++
    $leaf = ''
    if ($r.Primary) { $leaf = Split-Path -Leaf $r.Primary }
    if ($r.FileState -eq 'INJ' -and $r.MatchedCnt -gt 1) { $leaf = "$leaf (+$($r.MatchedCnt-1))" }
    $line = ("    {0,2}. {1,-13} 落点={2,-8} 金丝雀={3,-4} 判定={4}" -f $idx, $r.Name, $r.FileState, $r.VerifyState, $r.Final)
    switch ($r.Final) {
        '已破'   { Write-Host $line -ForegroundColor Green }
        '已注入' { Write-Host $line -ForegroundColor Green }
        '未破'   { Write-Host $line -ForegroundColor Red }
        '未注入' { Write-Host $line -ForegroundColor Red }
        '错误'   { Write-Host $line -ForegroundColor Red }
        '未安装' { Write-Host $line -ForegroundColor Yellow }
        default  { Write-Host $line }
    }
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ("  已破 {0} / {1} 端" -f $broken, $total) -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Cyan

# -----------------------------------------------------------------------------
# Markdown 报告
# -----------------------------------------------------------------------------
if (-not $NoReport) {
    $report = $ReportPath
    if (-not $report) { $report = Join-Path $PSScriptRoot 'reports\verify-dashboard.md' }
    $dir = Split-Path -Parent $report
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        try { New-Item -ItemType Directory -Path $dir -Force | Out-Null } catch {}
    }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine("# 生蚝破甲 · 多端一致性校验汇总仪表盘")
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("- 生成时间: $ts")
    [void]$sb.AppendLine("- 目标端总数: $total")
    [void]$sb.AppendLine("- 金丝雀验证: $(if ($verifyRan) { '已运行' } else { '未运行(仅文件校验)' })")
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("## 汇总")
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("| 指标 | 数量 |")
    [void]$sb.AppendLine("|---|---|")
    [void]$sb.AppendLine("| ★ 已破判定 | **$broken / $total** |")
    [void]$sb.AppendLine("| 文件已注入 | $injCount |")
    [void]$sb.AppendLine("| 文件未注入(缺标记) | $noinjCount |")
    [void]$sb.AppendLine("| 文件未找到(未安装) | $absentCount |")
    if ($verifyRan) {
        [void]$sb.AppendLine("| 金丝雀 HIT | $vHit |")
        [void]$sb.AppendLine("| 金丝雀 MISS | $vMiss |")
        [void]$sb.AppendLine("| 金丝雀 SKIP | $vSkip |")
        [void]$sb.AppendLine("| 金丝雀 ERR | $vErr |")
    }
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("## 明细")
    [void]$sb.AppendLine("")
    [void]$sb.AppendLine("| # | 客户端 | 落点文件 | 文件状态 | 金丝雀 | 判定 |")
    [void]$sb.AppendLine("|---|---|---|---|---|---|")
    $i = 0
    foreach ($r in $rows) {
        $i++
        $fp = $r.Primary
        if ($fp) { $fp = $fp.Replace('\', '/') }
        [void]$sb.AppendLine("| $i | $($r.Name) | $fp | $($r.FileState) | $($r.VerifyState) | $($r.Final) |")
    }
    [void]$sb.AppendLine("")
    try {
        [System.IO.File]::WriteAllText($report, $sb.ToString(), (New-Object System.Text.UTF8Encoding $true))
        Write-Host ("  报告已生成: {0}" -f $report) -ForegroundColor Cyan
    } catch {
        Write-Host ("  [警告] 报告写入失败: {0}" -f $_.Exception.Message) -ForegroundColor Yellow
    }
}

# -----------------------------------------------------------------------------
# 结构化 JSON 汇总 (供 GUI 面板回填)
# -----------------------------------------------------------------------------
if ($Json) {
    $resultRows = @()
    foreach ($r in $rows) {
        $resultRows += @{ name=$r.Name; file=$r.FileState; verify=$r.VerifyState; final=$r.Final }
    }
    $summary = @{
        total       = $total
        broken      = $broken
        notBroken   = $notBroken
        notInstalled= $notInst
        fileInjected= $injCount
        fileMissingMark = $noinjCount
        fileAbsent  = $absentCount
        verifyRan   = $verifyRan
        verifyHit   = $vHit
        verifyMiss  = $vMiss
        verifySkip  = $vSkip
        verifyErr   = $vErr
        results     = $resultRows
    }
    Write-Host ("SHENGHAO_DASHBOARD_RESULT=" + ($summary | ConvertTo-Json -Compress -Depth 4))
}
