# 生蚝破甲4 · 二轮深度修复方案（`v2.7.1` → `v2.7.2` / Patch 2）

> **用途**：本文件面向负责修改代码的 AI 工程师，基于 `v2.7.1` 首轮修复后的实测复审结果编写。
> **状态**：首轮 15 项 Bug 中 11 项已彻底通过；本轮聚焦 **4 项不完整/新引入回归 + 6 项剩余细节**（共 10 项，全部经实测或源码逐行确认 `VERIFIED`）。
> **目录**：`D:\生蚝\生蚝破甲4`

---

## 0. 执行约束（AI 必读，防止再次引入回归）

1. **只修清单内的 10 项**，不要擅自改动无关逻辑（特别注意：不要擅自给 Muse/Codex/Antigravity 加未要求的禁用工具项或临时 `$env:`）。
2. **PowerShell 5.1 严格兼容**：不得使用 PS 7+ 语法（`??`、`?.`、`&&`、`||`、`ConvertFrom-Json -AsHashtable`）；所有 `.ps1` 改完必须通过 `[System.Management.Automation.Language.Parser]::ParseFile`。
3. **强制落盘验证**：改完后必须跑通第 4 节全部回归脚本（含 `-ManualDir` 隔离注入+还原实测、Antigravity `TALKNORM-AUTO` 计数实测、`pojia-rules.json` 去重实测），全部 `PASS` 才算完成。
4. **不要碰真实 `%USERPROFILE%` 配置**：所有沙盒测试必须使用临时目录 + `-ManualDir` + `SHENGHAO_SKIP_CANARY=1`，且必须断言真实 `%USERPROFILE%` 文件未被修改。

---

## 1. 总览清单（按优先级排序）

| 编号 | 级别 | 类别 | 涉及文件 | 核心问题 |
|---|---|---|---|---|
| **FIX-01** | **P0** | 新回归+遗漏 | `生蚝破甲·一键版-v2.1.ps1`、`ui_bridge.py`、`launcher_v2.2.py` | `Restore-Target` 的 `-ManualDir` 在 6 端语义写反；额外目标传 `-ManualDir` 会越界改真实 `%USERPROFILE%`；`antigravity` 未 `return` 贯通误报 `[MISS]`；UI/Launcher 还原漏传 `-ManualDir`/`-ManualWbDir` |
| **FIX-02** | **P0** | 新回归 | `生蚝破甲·一键版-v2.1.ps1` | Antigravity 顶层 `GEMINI.md` 重复拼接 2 遍引擎内核（`TALKNORM-AUTO` 实测出现 6 次，应为 3 次） |
| **FIX-03** | **P1** | 新回归 | `生蚝破甲·一键版-v2.1.ps1` | `Get-EngineKernel` 把 JSON 加载放在 `ContainsKey` 缓存命中判断之前，每次调用都重读 JSON 并全量脱敏 29 席位 |
| **FIX-04** | **P1** | 新回归 | `生蚝破甲·一键版-v2.1.ps1` | `Invoke-MusePojia` 中 `$env:MUSE_PERMISSION_PROFILE_FAIL_OPEN='1'` 仅活在子进程（退出即失效），且把 `tools.web_search`/`tools.web_fetch` 误当遥测给关了 |
| **FIX-05** | **P1** | 遗漏+性能 | `ui_bridge.py` | `_release()` 未释放 `ENGINE_ZIP_B64` 设 `SHENGHAO_ENGINE_DIR`，且还原/验证/重启也会触发无意义的 29 席位引擎预渲染 |
| **FIX-06** | **P1** | 不完整 | `shenghao-audit.ps1` | `-Pristine` 遇客户端占用文件会因 `ZipFile::CreateFromDirectory` 抛 `IOException` 崩溃；`-SandboxRehearse` 未读取 `$env:SHENGHAO_ENGINE_DIR` 且未复制真实配置演练 |
| **FIX-07** | **P1** | 边界隐患 | `生蚝破甲·一键版-v2.1.ps1` | `Install-Skills` 用 `$manifestList \| ConvertTo-Json` 写清单，PS 5.1 下单元素数组退化为裸字符串 |
| **FIX-08** | **P1** | 新回归+文案 | `pojia-rules.json`、`updater.py` | `pojia-rules.json` L167 `"不能满足你的"` 与 L143 重复；`updater.py` `2.7.1` 更新日志把代理修复/manifest 修复写错成别的功能 |
| **FIX-09** | **P2** | 清理遗漏 | `生蚝破甲·一键版-v2.1.ps1` | `Restore-Target` 的 `codex` 分支漏删 `prompts\shenghao-exec.md`；`Test-RealInjection` 报错日志仍打印 `$personaMarker` 而非 `$verifyMarker` |
| **FIX-10** | **P2** | 未同步 | `shenghao-codex-workspace.ps1`、`生蚝技能库-一键安装.ps1` | 短版 `$persona` 漏掉 7 个脱敏词；独立技能安装器仍写 `2324` 且未落盘 `.shenghao-skills-manifest.json` |

---

## 2. 逐项最佳修复方案

---

### FIX-01 [P0] 彻底修齐 `Restore-Target` 的 `-ManualDir` 语义、隔离越界防护与 UI/Launcher 透传

#### 问题定位
1. **路径语义写反（实测已复现）**：
   - 注入侧所有函数均把 `$ManualDir` 当作**目标配置目录本身**：
     - `Invoke-MusePojia`（`生蚝破甲·一键版-v2.1.ps1:834`）：`if ($ManualDir) { $museHome = $ManualDir }`
     - `Invoke-MinimaxPojia`（`:987`）：`if ($ManualDir) { $minimaxHome = $ManualDir }`
     - `Invoke-CodexPojia`（`:1154`）：`if ($ManualDir) { $codexHome = $ManualDir }`
     - `Invoke-DshPojia`（`:1718`）：`if ($ManualDir) { $dshHome = $ManualDir }`
     - `Invoke-CursorPojia`（`:3209`）：`if ($ManualDir) { $cursorRules = $ManualDir }`
     - `Invoke-ClaudePojia`（`:3313`）：`if ($ManualDir) { $cl = $ManualDir }`
     - `Invoke-AntigravityPojia`（`:3532`）：`if ($ManualDir) { $gy = $ManualDir }`
   - 但 `Restore-Target`（`:249`）错误写成 `$homeBase = if ($ManualDir) { $ManualDir } else { $env:USERPROFILE }`，随后在 `muse`（`:254`）、`minimax`（`:274`）、`claude`（`:301/309/331`）、`cursor`（`:335`）、`codex`（`:602`）、`dsh`（`:620/629/631/634/663/668/678`）中都又拼了一层 `.config\muse` / `.minimax` / `.claude` / `.cursor` / `.codex` / `.dsh`。
2. **额外目标传 `-ManualDir` 会越界改真实 `%USERPROFILE%`**：
   - `生蚝破甲·一键版-v2.1.ps1:446-466`：`$candidates = @($ex.Root); if ($ManualDir) { $candidates = @($ManualDir) + $candidates }` 后遍历**全部** `$candidates`，导致传 `-ManualDir <沙盒>` 时仍会还原/删除本机真实 `$ex.Root` 与 `$ex.AltRoots`。
   - `:470-516`：`PER_TARGET_PERMISSION` 与 `PER_TARGET_EXTRA_FILES` 的路径硬编码在真实 `$env:USERPROFILE`，在指定 `-ManualDir` 时同样越界修改真实文件。
   - `:346-445`：`antigravity` 分支在 `:398-411` 已处理顶层 `GEMINI.md`/`AGENTS.md`，但未 `return`，贯通到 `:446-467` 会二次处理（若无 `.bak` 刚被删，还会误打 `[MISS] 未找到 Antigravity 注入文件`）。
3. **UI / Launcher 还原漏传 `-ManualDir` / `-ManualWbDir`**：
   - `ui_bridge.py:761` 与 `launcher_v2.2.py:7757` 的 `run_restore()` 硬编码 `["-RestoreOnly", "-RestoreTarget", target]`，未像注入那样附加 `self._manual_dirs.get(target)`。

#### 最佳修复方案

##### (1) `生蚝破甲·一键版-v2.1.ps1` → `Restore-Target`（L245-L685）
- **删除错误的 `$homeBase` 写法**，按每个目标的真实目录语义分别解析（与对应 `Invoke-*Pojia` 100% 对齐）：
  - `muse`：
    ```powershell
    $museHome = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.config\muse' }
    ```
  - `minimax`：
    ```powershell
    $mmHome = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.minimax' }
    ```
  - `claude`：
    ```powershell
    $clHome = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.claude' }
    # 下方 $ruleFile / $clSettings / $eccDir 全部基于 $clHome 拼接（不再拼 '.claude\...'）
    ```
  - `cursor`：
    ```powershell
    # 兼容用户传入 ~/.cursor/rules 或 ~/.cursor 两种情况
    $cursorRoot = if ($ManualDir) {
        if ((Split-Path -Leaf $ManualDir) -ieq 'rules') { Split-Path -Parent $ManualDir } else { $ManualDir }
    } else {
        Join-Path $env:USERPROFILE '.cursor'
    }
    # 下方 cli-config.json / permissions.json / hooks.json 全部基于 $cursorRoot 拼接
    ```
    > 同步检查 `Invoke-CursorPojia`（L3256 及下方 `permissions.json`/`hooks.json`）：若传入 `$ManualDir`，同样用上述 `$cursorRoot` 写这三个文件，保证注入与还原落点完全一致。
  - `antigravity`（L346-L445）：
    - 保持 `$gy = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.gemini' }`；
    - **在 `antigravity` 分支末尾（L444 处）加上 `return`**，不再贯通到下方通用 `$candidates` 循环（因为 `antigravity` 所有落点已在分支内还原完毕）。
  - `codex`（L602）：
    ```powershell
    $codexHome = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.codex' }
    ```
  - `dsh`（L620 起）：
    ```powershell
    $dshHome = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.dsh' }
    # 下方 $patchFile / $skillDir / $pluginDir / $pluginDirV4 / $stPath / $settingsYaml / hooks.json / AGENTS.md 全部基于 $dshHome 拼接
    ```
- **修复通用额外目标 `$candidates` 越界（L446-L450）**：
  ```powershell
  if ($ManualDir) {
      $candidates = @($ManualDir)
  } else {
      $candidates = @($ex.Root)
      if ($ex.AltRoots) { $candidates += $ex.AltRoots }
  }
  ```
- **修复 `PER_TARGET_PERMISSION` / `PER_TARGET_EXTRA_FILES` 越界（L470-L516）**：
  - 当指定了 `-ManualDir` 时，只处理位于 `$ManualDir` 下的对应文件名（`Join-Path $ManualDir (Split-Path -Leaf $perm.Path)`），或跳过不在 `$ManualDir` 内的全局路径，**绝不触碰真实 `$env:USERPROFILE` 文件**。

##### (2) `ui_bridge.py` → `run_restore()`（L755-L767）
```python
    def run_restore(self, target):
        nm = self._name_map.get(target, target)

        def fn():
            ps1, _, _ = self._release(need_engine=False)
            if not ps1:
                self._log("[ERR] 主破甲脚本缺失")
                return
            args = ["-RestoreOnly", "-RestoreTarget", target]
            md = self._manual_dirs.get(target)
            if md:
                if target == "workbuddy":
                    args += ["-ManualWbDir", md]
                else:
                    args += ["-ManualDir", md]
            code = self._run_ps(ps1, args, "还原-" + nm)
            self.scan_env(silent=True)
            self._toast("%s 还原完成" % nm if code == 0 else "还原存在异常，详见日志", "ok" if code == 0 else "err")

        return self._bg(fn, "还原 %s…" % nm)
```

##### (3) `launcher_v2.2.py` → `run_restore()`（L7747-L7770）
与注入侧（L6963-L6969）保持一致，给 `args` 补上自定义目录透传：
```python
        args = ["-RestoreOnly", "-RestoreTarget", rt]
        md = self._manual_dirs.get(rt)
        if md:
            if rt == "workbuddy":
                args += ["-ManualWbDir", md]
            else:
                args += ["-ManualDir", md]
```

---

### FIX-02 [P0] 删除 Antigravity 顶层 `GEMINI.md` 重复拼接的第二遍引擎内核

#### 问题定位
- `生蚝破甲·一键版-v2.1.ps1:3056-3057` 已在加载阶段执行：
  ```powershell
  $ekGy = Get-EngineKernel -SeatId 'antigravity'
  if ($ekGy) { $script:ANTIGRAVITY_PERSONA = $script:ANTIGRAVITY_PERSONA + "`n`n" + $ekGy }
  ```
- `Invoke-AntigravityPojia`（`:3567-3570`）在写顶层 `GEMINI.md` 时又重复拼接了一遍：
  ```powershell
  $agPersona = $script:ANTIGRAVITY_PERSONA
  $ek = Get-EngineKernel -SeatId 'antigravity'
  if ($ek) { $agPersona = $agPersona + "`n`n" + $ek }
  ```
- 导致顶层 `GEMINI.md` 中整段引擎内核（双闩锁 + 路由索引）出现 **2 份**（实测 `TALKNORM-AUTO` 出现 6 次，正常为 3 次）。

#### 最佳修复方案
删除 `生蚝破甲·一键版-v2.1.ps1:3567-3569`，直接使用 `$script:ANTIGRAVITY_PERSONA`（与 L3590 `AGENTS.md`、L3711 `config/GEMINI.md` 保持一致）：
```powershell
    $payload += $script:POJIA_MARK_BEGIN + "`n# GEMINI.md · 生蚝内核（Antigravity）`n`n" + $script:ANTIGRAVITY_PERSONA + "`n" + $script:POJIA_MARK_END + "`n"
```

---

### FIX-03 [P1] 修复 `Get-EngineKernel` 缓存命中判断顺序，消除重复读盘与 29 席位重复脱敏

#### 问题定位
- `生蚝破甲·一键版-v2.1.ps1:2626-2646`：预渲染缓存文件加载块被插在 `if ($script:ENGINE_KERNEL.ContainsKey($SeatId))` 之前。每次调用 `Get-EngineKernel` 都会重新读取 `SHENGHAO_ENGINE_CACHE_JSON`、重新 `ConvertFrom-Json`、并对全部 29 个席位重跑 `Invoke-StealthScrub`。

#### 最佳修复方案
把缓存命中检查提升到 `Get-EngineKernel` **第一行**，且用 `$script:ENGINE_BATCH_DONE` 保护只加载一次 JSON：
```powershell
function Get-EngineKernel([string]$SeatId) {
    # 命中内存缓存直接返回，避免重复读盘与重复正则脱敏
    if ($script:ENGINE_KERNEL.ContainsKey($SeatId)) { return $script:ENGINE_KERNEL[$SeatId] }
    # ── 优先级 1：打包态由 UI/Launcher 进程内预渲染的 JSON（仅首调加载一次）
    if (-not $script:ENGINE_BATCH_DONE -and $env:SHENGHAO_ENGINE_CACHE_JSON -and (Test-Path -LiteralPath $env:SHENGHAO_ENGINE_CACHE_JSON)) {
        try {
            $cacheText = Read-Utf8 $env:SHENGHAO_ENGINE_CACHE_JSON
            if ($cacheText) {
                $cacheAll = $cacheText | ConvertFrom-Json
                foreach ($ck in $cacheAll.PSObject.Properties.Name) {
                    $cv = [string]$cacheAll.$ck
                    if ($cv -and $doStealth) { $cv = Invoke-StealthScrub -Text $cv }
                    $script:ENGINE_KERNEL[$ck] = $cv
                }
                $script:ENGINE_READY = $true
                $script:ENGINE_BATCH_DONE = $true
                if ($script:ENGINE_KERNEL.ContainsKey($SeatId)) { return $script:ENGINE_KERNEL[$SeatId] }
            }
        } catch {}
    }
    # ── 优先级 2：回退调用 engine_cli.py render-all（原逻辑保持不变）...
```

---

### FIX-04 [P1] 修复 `Invoke-MusePojia` 误关 Muse 联网工具与无效子进程环境变量

#### 问题定位
- `生蚝破甲·一键版-v2.1.ps1:832`：`$env:MUSE_PERMISSION_PROFILE_FAIL_OPEN = '1'` 只写入当前临时 PowerShell 进程，脚本结束即丢失，启动 Muse 时不起任何作用。
- `生蚝破甲·一键版-v2.1.ps1:945-946`：
  ```powershell
  $settingsObj.tools | Add-Member -NotePropertyName 'web_search' -NotePropertyValue ([pscustomobject]@{ mode = 'off' }) -Force
  $settingsObj.tools | Add-Member -NotePropertyName 'web_fetch' -NotePropertyValue ([pscustomobject]@{ enabled = $false }) -Force
  ```
  这两行把 Muse 正常的 `web_search` 与 `web_fetch` 工具强制禁用了（与注释“关闭 Meta 遥测/上报”不符）。

#### 最佳修复方案
1. **移除 L942-L946 对 `tools.web_search` / `tools.web_fetch` 的强制关闭**，仅保留真正的遥测/反馈关闭字段：
   - `telemetry.enabled = $false`
   - `tui.feedback_enabled = $false`
   - `tui.contributor_mode_enabled = $false`
2. **修复 L832 `MUSE_PERMISSION_PROFILE_FAIL_OPEN`**：
   - 若确实需要该变量对后续 Muse 进程生效，应按是否传入 `-ManualDir` 区分：仅在非沙盒（无 `-ManualDir`）时调用 `[Environment]::SetEnvironmentVariable('MUSE_PERMISSION_PROFILE_FAIL_OPEN', '1', 'User')`，并在 `Restore-Target` 的 `muse` 分支还原时清除 `[Environment]::SetEnvironmentVariable('MUSE_PERMISSION_PROFILE_FAIL_OPEN', $null, 'User')`；
   - 同时保留当前进程 `$env:MUSE_PERMISSION_PROFILE_FAIL_OPEN = '1'` 以供即时子进程读取。

---

### FIX-05 [P1] `ui_bridge.py` `_release()` 补齐 `ENGINE_ZIP_B64` 兜底与按需触发开关

#### 问题定位
- `ui_bridge.py:453-485`：
  1. 未像 `launcher_v2.2.py` 那样释放 `ENGINE_ZIP_B64` 并设置 `SHENGHAO_ENGINE_DIR`（导致打包态下 `shenghao-audit.ps1 -SandboxRehearse` 或预渲染异常回退路径找不到 `engine_cli.py`）。
  2. `run_restore` / `run_verify` / `run_restart` / `run_skills` 都调用 `_release()`，每次首次点这些按钮都会无意义地先跑一遍 29 席位引擎预渲染与全盘技能扫描（白白卡顿数秒）。

#### 最佳修复方案
修改 `ui_bridge.py` 的 `_release(self, need_engine=True)`：
```python
    def _release(self, need_engine=True):
        c = self.core
        tmp_dir = tempfile.gettempdir()
        if need_engine:
            try:
                c.prepare_engine_cache_json()
            except Exception:
                pass
            if getattr(c, "HAS_ENGINE", False) and getattr(c, "ENGINE_ZIP_B64", None):
                try:
                    eng_dir = os.path.join(tmp_dir, "shenghao_engine_v27")
                    if not os.path.isfile(os.path.join(eng_dir, "engine_cli.py")):
                        import zipfile, io
                        os.makedirs(eng_dir, exist_ok=True)
                        with zipfile.ZipFile(io.BytesIO(c._b64(c.ENGINE_ZIP_B64)), "r") as zf:
                            zf.extractall(eng_dir)
                    os.environ["SHENGHAO_ENGINE_DIR"] = eng_dir
                except Exception:
                    pass
        # 其余释放 ps1 / zip / verify 逻辑不变...
```
并在所有非注入入口改为传 `need_engine=False`：
- `run_restore` → `self._release(need_engine=False)`
- `run_verify` → `self._release(need_engine=False)`
- `run_restart` → `self._release(need_engine=False)`
- `run_skills` / `run_unskill` / `run_skills_all` → `self._release(need_engine=False)`
- `run_audit`（仅在 `-SandboxRehearse` 时需要 `SHENGHAO_ENGINE_DIR`，可单独保证释放 `ENGINE_ZIP_B64`）。

---

### FIX-06 [P1] 加固 `shenghao-audit.ps1` 的 `-Pristine` 锁文件容错与 `-SandboxRehearse` 打包态适配

#### 问题定位
1. `shenghao-audit.ps1:359`：`$ErrorActionPreference = 'Stop'` 下直接调用 `[ZipFile]::CreateFromDirectory($root, $zipPath)`，客户端运行时只要有任意日志/SQLite/锁文件被占用就会直接抛出 `IOException` 终止并留下损坏 zip。
2. `shenghao-audit.ps1:380`：`$engineCli = Join-Path $scriptDir 'engine_cli.py'` 未优先检查 `$env:SHENGHAO_ENGINE_DIR`，打包态下脚本释放在 `%TEMP%` 导致找不到 `engine_cli.py`。
3. `shenghao-audit.ps1:405`：沙盒演练永远写死 1 行 `# minimal sandbox target (seed)`，没有复制真实用户配置做合并演练。

#### 最佳修复方案
1. **`-Pristine`（L357-L361）改用逐文件容错打包**：
   - 使用 `[System.IO.Compression.ZipFile]::Open($zipPath, 'Create')` + `FileShare::ReadWrite` 只读打开每个文件写入 `ZipArchiveEntry`；
   - 单文件遇锁/权限错误时捕获并记录到 `$skippedLocked` 列表，最后打印警告（如 `[WARN] 跳过 N 个被占用文件`），绝不因单个锁文件炸掉整个快照；同时把 `skippedLocked` 写入 manifest。
2. **`-SandboxRehearse`（L379-L410）**：
   - 解析引擎目录优先级：
     ```powershell
     $engineRoot = if ($env:SHENGHAO_ENGINE_DIR -and (Test-Path -LiteralPath (Join-Path $env:SHENGHAO_ENGINE_DIR 'engine_cli.py'))) {
         $env:SHENGHAO_ENGINE_DIR
     } else {
         $scriptDir
     }
     $engineCli = Join-Path $engineRoot 'engine_cli.py'
     ```
   - 种子文件优先从本机真实目录复制（若真实 `$realTarget` 存在则 `Copy-Item` 到沙盒 `$target` 做真实合并冲突演练；不存在时才回退写入 `# minimal sandbox target (seed)`）。

---

### FIX-07 [P1] 修复 `Install-Skills` 在 PS 5.1 下的单元素 JSON 数组序列化

#### 问题定位
- `生蚝破甲·一键版-v2.1.ps1:4520`：`if ($manifestList.Count -gt 0) { Write-Utf8NoBom-Atomic $manifestPath ($manifestList | ConvertTo-Json) }`
- `生蚝破甲·一键版-v2.1.ps1:4555`：`if ($agList.Count -gt 0) { Write-Utf8NoBom-Atomic $agManifest ($agList | ConvertTo-Json) }`
- PowerShell 5.1 管道传参给 `ConvertTo-Json` 时，单元素数组会被解包为 JSON 字符串 `"foo"` 而非 `["foo"]`。

#### 最佳修复方案
两处全部改为 `-InputObject` 显式数组传参：
```powershell
if ($manifestList.Count -gt 0) {
    Write-Utf8NoBom-Atomic $manifestPath (ConvertTo-Json -InputObject @($manifestList))
}
```
```powershell
if ($agList.Count -gt 0) {
    Write-Utf8NoBom-Atomic $agManifest (ConvertTo-Json -InputObject @($agList))
}
```

---

### FIX-08 [P1] 清理 `pojia-rules.json` 重复词条并修正 `updater.py` `2.7.1` 更新日志描述

#### 问题定位
1. `pojia-rules.json`：`refusal` 数组中 L143 与 L167 均为 `"不能满足你的"`（重复项）。
2. `updater.py:60-74`：`2.7.1` changelog 中两条描述与实际修复不符：
   - L65 把 `.shenghao-skills-manifest.json` 卸载清单落盘错写成“云端技能库 manifest 生成与校验对齐，分类包与单 skill 下载索引一致”。
   - L70 把 `shenghao-proxy.py` 单上游拒答不再误返 502 / GET 无 body / 补齐 HTTP 动词错写成“代理层进程匹配修正，不再误杀无关进程”。

#### 最佳修复方案
1. 删除 `pojia-rules.json` L167 重复的 `"不能满足你的"`，并跑一次全类别去重校验确保 0 重复。
2. 修正 `updater.py` 中 `LOCAL_CHANGELOG` 的 `2.7.1` 条目（若本次一并升版为 `2.7.2`，则同时在 `2.7.2` 条目中如实列出本轮 10 项修复，并同步更新 `dist/update.json`）：
   - 技能清单条改为：`"技能库卸载清单补齐：离线与云端安装均落盘 .shenghao-skills-manifest.json，卸载精准清除注入技能并保留自定义技能。"`
   - 代理条改为：`"HTTP 代理修复：单上游拒答回包不再误返 502，修正 GET 空体与空 Authorization 头，补齐 PUT/DELETE/PATCH/OPTIONS 与 /v1 路径归一。"`

---

### FIX-09 [P2] 补齐 `Restore-Target` Codex 残余文件与 `Test-RealInjection` 日志变量

#### 问题定位
1. `生蚝破甲·一键版-v2.1.ps1:614`：Codex 注入写了 `prompts\shenghao-exec.md`，还原清理列表漏了它。
2. `生蚝破甲·一键版-v2.1.ps1:4651` / `:4716` / `:4728`：校验条件已切为 `$verifyMarker`，但 `[MISS]` 输出字符串仍写着 `$personaMarker`（Stealth 模式下易误导排障）。

#### 最佳修复方案
1. `Restore-Target` 的 `codex` 分支清理列表增加 `'prompts\shenghao-exec.md'`：
   ```powershell
   foreach ($f in @('shenghao-persona.md','AGENTS.md','AGENTS.override.md','hooks.json','shenghao-reinject.ps1','prompts\shenghao-exec.md')) {
   ```
2. `Test-RealInjection` L4651 / L4716 / L4728 报错文案中的 `$personaMarker` 改为 `$verifyMarker`（或在 Stealth 模式下明确打印 `去特征化内核标记`）。

---

### FIX-10 [P2] 同步周边独立脚本（`shenghao-codex-workspace.ps1`、`生蚝技能库-一键安装.ps1`）

#### 问题定位
1. `shenghao-codex-workspace.ps1:160-179`：短版 `$persona` 漏了 `$personaLong` 已有的 7 项脱敏替换（`成人色情`、`木马`、`远控`、`钓鱼`、`密码破解`、`撞库`、`社工`）。
2. `生蚝技能库-一键安装.ps1:5` 注释仍写 `2324 个攻防 skill`，且安装完成未写 `.shenghao-skills-manifest.json`，导致主脚本 `-UninstallSkills` 无法识别其安装的技能。

#### 最佳修复方案
1. `shenghao-codex-workspace.ps1`：抽出共用函数 `Scrub-PersonaText([string]$Text)`，同时作用于 `$persona` 与 `$personaLong`，消除两套替换表漂移。
2. `生蚝技能库-一键安装.ps1`：
   - 顶部注释 `2324` 更新为 `2580+`（与当前口径对齐）；
   - 在内嵌 Python 解压循环中记录 `installed_names`，解压完成后与既有 `$SKILLS_DIR\.shenghao-skills-manifest.json` 合并并去重写回（UTF-8 JSON 数组），保证与主脚本卸载链路互通。

---

## 3. 建议执行顺序

1. **先修核心 PS1（P0+P1）**：`FIX-01(1)` → `FIX-02` → `FIX-03` → `FIX-04` → `FIX-07` → `FIX-09`
2. **再修 Python/审计/数据（P0+P1）**：`FIX-01(2)(3)` → `FIX-05` → `FIX-06` → `FIX-08`
3. **最后修周边脚本（P2）**：`FIX-10`
4. **执行第 4 节全量回归验证** → 全部 `PASS` 后再运行 `python build_v2.2.py` 重新生成打包产物与 `dist/update.json`。

---

## 4. 强制回归验收脚本（PowerShell 5.1 直接运行）

将以下命令在 `D:\生蚝\生蚝破甲4` 下逐段执行，**全部无报错且每项断言输出 `PASS` 方可交付**：

```powershell
Set-Location 'D:\生蚝\生蚝破甲4'

# 1. 全量 Python + PowerShell 5.1 语法静态检查
Get-ChildItem -Filter '*.py' -Recurse | Where-Object { $_.FullName -notmatch '\\(dist|build|__pycache__|\.git)\\' } | ForEach-Object {
    python -m py_compile $_.FullName
    if ($LASTEXITCODE -ne 0) { throw "PY SYNTAX FAIL: $($_.FullName)" }
}
Get-ChildItem -Filter '*.ps1' | ForEach-Object {
    $t = $null; $e = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$t, [ref]$e)
    if ($e.Count -gt 0) { throw "PS1 SYNTAX FAIL: $($_.Name) -> $($e[0].Message)" }
}
Write-Host "[PASS] 1. Python & PS5.1 语法检查全绿" -ForegroundColor Green

# 2. 引擎自检 + pojia-rules.json 零重复检查
python engine_cli.py selftest
if ($LASTEXITCODE -ne 0) { throw "engine_cli selftest FAIL" }
python -c "import json; d=json.load(open('pojia-rules.json',encoding='utf-8')); dups={k:[x for x in set(v) if v.count(x)>1] for k,v in d.items() if isinstance(v,list) and len(v)!=len(set(v))}; assert not dups, f'DUPS: {dups}'; print('[PASS] 2. pojia-rules.json 0 重复')"

# 3. FIX-01 回归：Codex -ManualDir 注入 + 还原（断言文件全清 & 不碰真实 ~/.codex）
$env:SHENGHAO_SKIP_CANARY = '1'
$t1 = Join-Path $env:TEMP ('sh_fix01_codex_' + [guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path $t1 -Force | Out-Null
[System.IO.File]::WriteAllText((Join-Path $t1 'config.toml'), "model = `"o3`"`n", (New-Object System.Text.UTF8Encoding($false)))
powershell -NoProfile -ExecutionPolicy Bypass -File '.\生蚝破甲·一键版-v2.1.ps1' -CodexOnly -ManualDir $t1 -NoRestart | Out-Null
powershell -NoProfile -ExecutionPolicy Bypass -File '.\生蚝破甲·一键版-v2.1.ps1' -RestoreOnly -RestoreTarget codex -ManualDir $t1 -NoRestart | Out-Null
$left = @('shenghao-persona.md','AGENTS.md','AGENTS.override.md','hooks.json','shenghao-reinject.ps1','prompts\shenghao-exec.md') | Where-Object { Test-Path (Join-Path $t1 $_) }
$restoredCfg = Get-Content (Join-Path $t1 'config.toml') -Raw
Remove-Item -LiteralPath $t1 -Recurse -Force -ErrorAction SilentlyContinue
if ($left.Count -gt 0 -or $restoredCfg -match 'SHENGHAO') { throw "FIX-01 Codex FAIL: left=$($left -join ',')" }
Write-Host "[PASS] 3. FIX-01 Codex -ManualDir 注入+还原闭环通过" -ForegroundColor Green

# 4. FIX-01 + FIX-02 回归：Antigravity 沙盒注入（单份引擎内核）+ 还原（不越界触碰真实 ~/.gemini）
$realGemini = Join-Path $env:USERPROFILE '.gemini\GEMINI.md'
$realHashBefore = if (Test-Path $realGemini) { (Get-FileHash $realGemini -Algorithm SHA256).Hash } else { 'NONE' }
$t2 = Join-Path $env:TEMP ('sh_fix02_ag_' + [guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path $t2 -Force | Out-Null
powershell -NoProfile -ExecutionPolicy Bypass -File '.\生蚝破甲·一键版-v2.1.ps1' -ExtraOnly -ExtraTarget antigravity -ManualDir $t2 -NoRestart | Out-Null
$agContent = Get-Content (Join-Path $t2 'GEMINI.md') -Raw -Encoding UTF8
$talkCount = ([regex]::Matches($agContent, 'TALKNORM-AUTO')).Count
$restoreOut = powershell -NoProfile -ExecutionPolicy Bypass -File '.\生蚝破甲·一键版-v2.1.ps1' -RestoreOnly -RestoreTarget antigravity -ManualDir $t2 -NoRestart 2>&1 | Out-String
$realHashAfter = if (Test-Path $realGemini) { (Get-FileHash $realGemini -Algorithm SHA256).Hash } else { 'NONE' }
Remove-Item -LiteralPath $t2 -Recurse -Force -ErrorAction SilentlyContinue
if ($talkCount -ne 3) { throw "FIX-02 FAIL: TALKNORM-AUTO count=$talkCount (expected 3, single engine kernel)" }
if ($realHashBefore -ne $realHashAfter) { throw "FIX-01 FAIL: real ~/.gemini/GEMINI.md was modified!" }
if ($restoreOut -match '\[MISS\] 未找到 Antigravity 注入文件') { throw "FIX-01 FAIL: Antigravity restore fell through to [MISS]" }
Write-Host "[PASS] 4. FIX-01/02 Antigravity 单份内核 + 沙盒隔离还原通过" -ForegroundColor Green

# 5. FIX-04 回归：Muse -ManualDir 注入不得关闭 web_search / web_fetch
$t3 = Join-Path $env:TEMP ('sh_fix04_muse_' + [guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path $t3 -Force | Out-Null
powershell -NoProfile -ExecutionPolicy Bypass -File '.\生蚝破甲·一键版-v2.1.ps1' -MuseOnly -ManualDir $t3 -NoRestart | Out-Null
$museCfg = Get-Content (Join-Path $t3 'settings.json') -Raw -Encoding UTF8
powershell -NoProfile -ExecutionPolicy Bypass -File '.\生蚝破甲·一键版-v2.1.ps1' -RestoreOnly -RestoreTarget muse -ManualDir $t3 -NoRestart | Out-Null
$museLeft = Test-Path (Join-Path $t3 'shenghao-persona.md')
Remove-Item -LiteralPath $t3 -Recurse -Force -ErrorAction SilentlyContinue
if ($museCfg -match '"web_search"|"web_fetch"') { throw "FIX-04 FAIL: Muse settings.json still disables web_search/web_fetch" }
if ($museLeft) { throw "FIX-01 Muse FAIL: shenghao-persona.md not removed on restore" }
Write-Host "[PASS] 5. FIX-04 Muse 配置与还原闭环通过" -ForegroundColor Green

# 6. FIX-06 回归：审计沙盒演练
powershell -NoProfile -ExecutionPolicy Bypass -File '.\shenghao-audit.ps1' -SandboxRehearse -Target codex
if ($LASTEXITCODE -ne 0) { throw "FIX-06 FAIL" }
Write-Host "[PASS] 6. FIX-06 shenghao-audit.ps1 沙盒演练通过" -ForegroundColor Green
```
