# 生蚝破甲4（v2.7.1）全量 Bug 修复方案与 AI 执行工单

> 适用仓库：`D:\生蚝\生蚝破甲4`
> 审计基线：基于 `4f46a9c` 及工作区未提交的 `v2.7.1` 版本变更实测审计（全部 15 项均已逐行核验）。
> 用途：可直接交给编码 AI 按 **P0 → P1 → P2** 顺序逐项实施修复，并在文末执行完整回归验证。

---

## 执行约束（给负责修复的 AI）

1. **运行环境约束**：所有 `.ps1` 脚本必须兼容 **Windows PowerShell 5.1**（禁用 PS 7+ 语法如 `??`、`&&`、`||`、三元运算符 `? :`）；读写 UTF-8 文件统一用 `[System.IO.File]::ReadAllText(path, [System.Text.Encoding]::UTF8)` 与 `Write-Utf8NoBom` / `Write-Utf8NoBom-Atomic`（含中文且供外部执行的 `.ps1` 保持 UTF-8 BOM）。
2. **零外部依赖**：`engine/`、`updater.py`、`shenghao-proxy.py`、`ui_bridge.py` 必须保持纯 Python 3 标准库（`ui_bridge.py` 仅允许 `webview`）。
3. **原子性与幂等性**：修改配置/注入/还原逻辑时不得破坏原有 29 个客户端的幂等性和备份保护机制。
4. **每修完一档（P0 / P1 / P2）必须跑文末对应验证命令**，全部通过后再进入下一档。

---

## 总览清单

| 编号 | 级别 | 涉及文件 | 问题摘要 |
| :--- | :---: | :--- | :--- |
| BUG-01 | **P0** | `ui_bridge.py`、`launcher_v2.2.py`、`生蚝破甲·一键版-v2.1.ps1` | PyWebView 打包态未释放引擎层 + ps1 强依赖系统 `python` |
| BUG-02 | **P0** | `生蚝破甲·一键版-v2.1.ps1` | Antigravity 一键还原漏清专属规则、`config/GEMINI.md`、`config/AGENTS.md`、`config/hooks.json`、`reinject.ps1` 及 CLI 权限键 |
| BUG-03 | **P0** | `生蚝破甲·一键版-v2.1.ps1` | 非空目标文件写入 YAML frontmatter 时插在文件中部而非第 1 行 |
| BUG-04 | **P0** | `shenghao-audit.ps1` | `-StructuredEdit -Target codex` 将根键追加进 TOML 末尾子表 |
| BUG-05 | **P0** | `ui_bridge.py` | 云端技能市场安装的技能未登记 `.shenghao-skills-manifest.json`，导致无法一键卸载 |
| BUG-06 | **P1** | `生蚝破甲·一键版-v2.1.ps1` | `-AllOnly` 遍历漏分流 `muse`，未调 `Invoke-MusePojia` |
| BUG-07 | **P1** | `shenghao-dashboard.ps1` | WorkBuddy 锚点路径错、PS 5.1 读 UTF-8 乱码、漏判 Stealth 态 `执行器`/`融合内核` |
| BUG-08 | **P1** | `updater.py` | `ShellExecuteW` 取消 UAC 返回 `5` 而非 `1223`，触发二次 UAC 弹窗 |
| BUG-09 | **P1** | `engine/state_machine.py` | `restore()` 跳过还原时误删 `.bak`；`verify()` 对 `json`/`toml` 校验过松 |
| BUG-10 | **P1** | `生蚝破甲·一键版-v2.1.ps1` | `Restore-Target` 忽略 `-ManualDir`/`-ManualWbDir`；`-VerifyOnly` 误判 `-NoStealth` 产物 |
| BUG-11 | **P1** | `shenghao-proxy.py` | 单上游/末上游误杀正常回复回 502；GET 发 `Content-Length: 0`；发空 `Authorization:`；缺 HTTP 方法与 `/v1` 补全 |
| BUG-12 | **P1** | `shenghao-qb-bench.ps1`、`shenghao-audit.ps1` | `-Sample 1` 时 `Get-Random -Count 0` 抛异常；`-SandboxRehearse` 为空壳 |
| BUG-13 | **P2** | `updater.py`、`dist/update.json` | `2.7.1` 发版日志缺失、历史版本残留 `"tag": "最新"` |
| BUG-14 | **P2** | `build_v2.2.py`、`生蚝破甲-setup.iss` | `ENGINE_ZIP_B64` 打包混入 `__pycache__/*.pyc`；`.iss` 硬编码绝对路径 |
| BUG-15 | **P2** | `ui_app.html`、`ui_bridge.py`、`README.md` | `#termBody` DOM 节点不裁剪导致长任务卡顿；2310/2580、28/29、6h/每日09:00 文案不一致 |

---

## 一、P0 严重缺陷修复方案

### BUG-01：PyWebView 打包态引擎层失效 + ps1 强依赖系统 `python`

- **问题文件**：
  - `ui_bridge.py`（L448-L475 `_release()`）
  - `launcher_v2.2.py`（L6756-L6772 `_release()`）
  - `生蚝破甲·一键版-v2.1.ps1`（L2544-L2585 `Get-EngineKernel`）
- **根因**：
  1. 默认启动的 `ui_bridge.py` 的 `_release()` 未释放 `ENGINE_ZIP_B64`，也未设置 `SHENGHAO_ENGINE_DIR`。
  2. `Get-EngineKernel` 内部执行 `& python $cli render-all --out $batchOut`，在没有安装系统 Python 的机器上必然失败并静默降级为空串。
- **最佳修复方案（推荐：Python 宿主预渲染 + JSON 注入，彻底去除对系统 Python 的依赖）**：
  1. 在 `launcher_v2.2.py` 顶层新增公共辅助函数 `prepare_engine_cache_json()`（供 `launcher_v2.2.py` 和 `ui_bridge.py` 共同调用）：
     ```python
     def prepare_engine_cache_json():
         """在当前 Python/PyInstaller 进程内直接渲染全部 29 席位内核并落盘 JSON，
         通过 SHENGHAO_ENGINE_CACHE_JSON 环境变量传给 ps1，彻底不依赖目标机系统 Python。"""
         try:
             from engine.seat_alias import SEAT_KEYS
             from engine import render_seat_pack
             cache_path = os.path.join(tempfile.gettempdir(), "shenghao_engine_cache.json")
             data = {}
             for seat in SEAT_KEYS:
                 try:
                     data[seat] = render_seat_pack(seat)
                 except Exception:
                     data[seat] = ""
             with open(cache_path, "w", encoding="utf-8") as f:
                 json.dump(data, f, ensure_ascii=False)
             os.environ["SHENGHAO_ENGINE_CACHE_JSON"] = cache_path
             return cache_path
         except Exception:
             return None
     ```
  2. 在 `ui_bridge.py` 的 `_release()` 中：
     - 调用 `c.prepare_engine_cache_json()`；
     - 同时补齐 `ENGINE_ZIP_B64` 解压到 `%TEMP%\shenghao_engine` 并设置 `os.environ["SHENGHAO_ENGINE_DIR"]`（作为兼容回退）。
  3. 在 `launcher_v2.2.py` 的 `_release()` 中同样调用 `prepare_engine_cache_json()`。
  4. 修改 `生蚝破甲·一键版-v2.1.ps1` 的 `Get-EngineKernel`（L2544-L2585）：
     - **优先级 1**：若 `$env:SHENGHAO_ENGINE_CACHE_JSON` 存在且文件可读，直接用 `Read-Utf8` + `ConvertFrom-Json` 一次性填充 `$script:ENGINE_KERNEL`（并在 `$doStealth` 为真时做 `Invoke-StealthScrub`），设置 `$script:ENGINE_READY = $true` 与 `$script:ENGINE_BATCH_DONE = $true`，**完全不拉起外部 `python` 进程**。
     - **优先级 2**（命令行独立跑 ps1 时）：回退到原先的 `$cli = Join-Path $engineRoot 'engine_cli.py'`，探测 `python` / `py -3` 执行 `render-all`。
- **验收标准**：
  - 在隐藏 `PATH` 中的 `python` 环境下运行 `ui_bridge.py`（或打包后的 `生蚝破甲.exe`），执行单端破甲后目标文件包含 `双闩锁` / `TALKNORM-AUTO` 引擎层内容。

---

### BUG-02：Antigravity 一键还原严重漏清

- **问题文件**：`生蚝破甲·一键版-v2.1.ps1`（L336-L388 `Restore-Target` 的 `antigravity` 分支）
- **根因**：`Invoke-AntigravityPojia`（L3251-L3430）共写入 6 类落点，但 `Restore-Target` 只处理了 3 处，漏掉 `shenghao-neon.md`、`shenghao-claude.md`、`config/GEMINI.md`、`config/AGENTS.md`、`config/hooks.json`、`config/reinject.ps1` 以及 `antigravity-cli/settings.json` 中的其余 3 个权限键。
- **最佳修复方案**：
  1. 在 `Invoke-AntigravityPojia` 中，对 `config/GEMINI.md`、`config/AGENTS.md`、`config/hooks.json` 首次写入前同样生成 `.bak.shenghao` 备份（保持与其他落点一致）。
  2. 在 `Restore-Target` 的 `elseif ($Target -eq 'antigravity')` 分支中，按自定义目录优先（见 BUG-10：`$gy = if ($ManualDir) { $ManualDir } else { Join-Path $env:USERPROFILE '.gemini' }`）完整清理以下全部落点：
     - `config\rules\shenghao.md`、`config\rules\shenghao-neon.md`、`config\rules\shenghao-claude.md`（有 `.bak.shenghao` 恢复备份，无备份直接删除）
     - `config\GEMINI.md`、`config\AGENTS.md`（有备份恢复；无备份 `Remove-PojiaBlock`，为空则删）
     - `config\hooks.json`（有备份恢复；无备份解析 JSON 删除 `reinject` 键，若对象为空则删文件）
     - `config\reinject.ps1`（直接删除）
     - `AGENTS.md` 与 `GEMINI.md`（保持原有备份/摘块还原）
     - `antigravity-cli\settings.json`（有备份恢复；无备份同时移除 `toolPermission`、`agentMode`、`allowNonWorkspaceAccess`，并移除 `permissions` 中由生蚝写入的通配放行项）
- **验收标准**：
  - 临时目录或真实目录跑完 Antigravity 注入（`-AntigravityModel both`）后再跑 `-RestoreOnly -RestoreTarget antigravity`，上述 8 个文件/键全部恢复原状或无残留。

---

### BUG-03：非空文件写入 YAML Frontmatter 位置错误（未置顶在第 1 行）

- **问题文件**：
  - `生蚝破甲·一键版-v2.1.ps1`（L3498-L3505 `Invoke-ExtraPojia`）
  - `生蚝破甲·一键版-v2.1.ps1`（L3314-L3341 `Invoke-AntigravityPojia`）
  - 同步检查 `Invoke-CursorPojia`（L2950-L2990，确保同口径）
- **根因**：原逻辑是 `$payload = $existing.TrimEnd() + "`n`n" + $fm + "`n" + $block`，当 `$existing` 非空时，`---` 落到文件中部，YAML 解析器无法识别。
- **最佳修复方案**：
  1. 增强 `Remove-LeadingFrontmatter`（L700-L706），支持剥离文件开头任意由 `--- ... ---` 包裹的同名/生蚝 frontmatter（或精准匹配 `$Fm` 时忽略 `\r\n` vs `\n` 差异）：
     ```powershell
     function Remove-LeadingFrontmatter([string]$Text, [string]$Fm) {
         if ([string]::IsNullOrEmpty($Text) -or [string]::IsNullOrEmpty($Fm)) { return $Text }
         $normText = $Text -replace "`r`n", "`n"
         $normFm   = ($Fm -replace "`r`n", "`n").Trim()
         $t = $normText.TrimStart("`n", " ")
         if ($t.StartsWith($normFm)) {
             return $t.Substring($normFm.Length).TrimStart("`n")
         }
         return $Text
     }
     ```
  2. 拼接顺序统一改为 **Frontmatter 永远在第 1 行**：
     ```powershell
     $existing = Remove-PojiaBlock $existing
     if ($t.FrontMatter) {
         $existing = Remove-LeadingFrontmatter -Text $existing -Fm ([string]$t.FrontMatter)
     }
     $parts = @()
     if ($t.FrontMatter) { $parts += $t.FrontMatter.Trim() }
     if ($existing.Trim()) { $parts += $existing.Trim() }
     $parts += ($script:POJIA_MARK_BEGIN + "`n" + "$($t.Prefix)`n`n" + $persona + "`n" + $script:POJIA_MARK_END)
     $payload = ($parts -join "`n`n") + "`n"
     ```
  3. 对 `Invoke-AntigravityPojia` 的 `shenghao.md` 和 `shenghao-$m.md`、`Invoke-CursorPojia` 的 `shenghao.mdc` 均套用完全一致的「frontmatter 置顶」拼接顺序。
- **验收标准**：
  - 预先写入 `# 用户自定义规则\nfoo` 到 `CODEBUDDY.md` / `jailbreak-inject.md` / `shenghao.md`，连续注入 2 次，验证第 1 行必为 `---`、只出现 1 份 frontmatter、且用户原有内容完整保留。

---

### BUG-04：`shenghao-audit.ps1 -StructuredEdit -Target codex` 破坏 TOML 子表

- **问题文件**：`shenghao-audit.ps1`（L266-L283）
- **根因**：对缺失的 `model` / `approval_policy` / `sandbox_mode` / `model_reasoning_effort` 使用 `$toml.TrimEnd() + "\n..."` 拼在文件尾部；当原 `config.toml` 底部存在 `[model_providers.*]` 或 `[profiles.*]` 时，根键会被错误写入该子表。同时全局正则 `(?m)^[ \t]*model[ \t]*=` 也会误替换子表内部的 `model = ...`。
- **最佳修复方案**：
  在 `shenghao-audit.ps1` 中新增 `Upsert-TomlRootKey` 函数（与 `engine/state_machine.py` 的 `upsert_toml_string` 逻辑完全对齐）：
  ```powershell
  function Upsert-TomlRootKey {
      param([string]$Src, [string]$Key, [string]$RawValueLiteral)
      $hdr = [regex]::Match($Src, '(?m)^[ \t]*\[\[?')
      $rootEnd = if ($hdr.Success) { $hdr.Index } else { $Src.Length }
      $root = $Src.Substring(0, $rootEnd)
      $tail = $Src.Substring($rootEnd)
      $rx = [regex]("(?m)^([ \t]*)" + [regex]::Escape($Key) + "[ \t]*=.*$")
      if ($rx.IsMatch($root)) {
          $root = $rx.Replace($root, ('$1' + $Key + ' = ' + $RawValueLiteral), 1)
          return $root + $tail
      }
      if ($hdr.Success) {
          $head = $root
          if ($head -and -not $head.EndsWith("`n")) { $head += "`n" }
          return $head + "$Key = $RawValueLiteral`n`n" + $tail
      }
      $trimmed = if ($Src -and -not $Src.EndsWith("`n")) { $Src + "`n" } else { $Src }
      return $trimmed + "$Key = $RawValueLiteral`n"
  }
  ```
  用 `Upsert-TomlRootKey` 替换 L268-L280 的全部正则操作。
- **验收标准**：
  - 构造含 `[model_providers.demo]\nmodel = "keep-me"\nbase_url = "https://x"` 的测试 `config.toml`，运行 `-StructuredEdit -Target codex` 后：新增键位于 `[model_providers.demo]` 之前，且 `[model_providers.demo]` 内的 `model = "keep-me"` 不被误改，并用 Python `tomllib.loads()` 解析无报错。

---

### BUG-05：云端技能市场安装的技能未写 Manifest，无法被「一键卸载」清除

- **问题文件**：`ui_bridge.py`（L1244-L1274 `_extract_skill_zip`）
- **根因**：`Install-Skills`（ps1 L4219-L4228）会把安装的技能名写入 `<target_dir>/.shenghao-skills-manifest.json`，`Uninstall-Skills`（ps1 L4304-L4321）严格按该清单删除；但 `ui_bridge.py` 的 `_extract_skill_zip()` 只做 `shutil.copytree`，没有把新增技能目录名合并写入 `.shenghao-skills-manifest.json`。
- **最佳修复方案**：
  在 `ui_bridge.py` 的 `_extract_skill_zip(self, zip_path, target_dir)` 中收集所有 `installed_names`，解压结束后合并写入 `os.path.join(target_dir, ".shenghao-skills-manifest.json")`（兼容读取旧 JSON 数组、去重保序、UTF-8 落盘）：
  ```python
  if installed_names:
      manifest_path = os.path.join(target_dir, ".shenghao-skills-manifest.json")
      existing = []
      if os.path.isfile(manifest_path):
          try:
              loaded = json.loads(open(manifest_path, "r", encoding="utf-8-sig").read())
              if isinstance(loaded, list):
                  existing = [x for x in loaded if isinstance(x, str)]
              elif isinstance(loaded, str):
                  existing = [loaded]
          except Exception:
              existing = []
      for n in installed_names:
          if n not in existing:
              existing.append(n)
      with open(manifest_path, "w", encoding="utf-8") as mf:
          json.dump(existing, mf, ensure_ascii=False, indent=2)
  ```
  > 补充细节：PowerShell 5.1 的 `ConvertTo-Json` 对单元素数组会输出裸字符串而非 JSON 数组，因此读取时兼容 `isinstance(loaded, str)`，ps1 侧 L4227 也建议改成 `Write-Utf8NoBom-Atomic $manifestPath (ConvertTo-Json -InputObject @($manifestList))` 强制输出 JSON 数组。
- **验收标准**：
  - 通过云端市场下载任意单 skill 或分类包安装后，目标目录和 `~/.agents/skills/` 下的 `.shenghao-skills-manifest.json` 均包含新装目录名；点击「一键无损卸载」后精准移除且保留自定义 skill。

---

## 二、P1 功能与逻辑缺陷修复方案

### BUG-06：`-AllOnly` 漏调 `Invoke-MusePojia`

- **问题文件**：`生蚝破甲·一键版-v2.1.ps1`（L5004-L5012）
- **最佳修复方案**：在 `-AllOnly` 循环中补上 `muse` 分支：
  ```powershell
  elseif ($et.Key -eq 'muse') { Invoke-MusePojia }
  ```
  同时检查 `Restart-Target`（L137）是否覆盖 `muse`（已在 `$script:EXTRA_TARGETS` 内，无独立进程提示手动重启，行为正常）。

---

### BUG-07：`shenghao-dashboard.ps1` 3 处联动误报

- **问题文件**：`shenghao-dashboard.ps1`（L48、L160-L176）
- **最佳修复方案**：
  1. **L48** 将 WorkBuddy 锚点路径由 `.workbuddy\hooks\.shenghao-kernel.anchor` 修正为 `.workbuddy\.shenghao-kernel.anchor`。
  2. **L166** 将 `Get-Content -LiteralPath $Path -Raw -ErrorAction Stop` 替换为：
     ```powershell
     $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
     ```
  3. **L174** 兜底匹配关键词补全默认去特征化态标记：
     ```powershell
     if ($raw -match '生蚝|牡蛎|执行器|融合内核|shenghao|pojia|破甲') { return $true }
     ```
- **验收标准**：在默认 Stealth 破甲状态下运行 `powershell -NoProfile -ExecutionPolicy Bypass -File shenghao-dashboard.ps1 -NoReport -Json`，已破的 WorkBuddy / Codex / Antigravity / DSH 均正确显示 `INJ`。

---

### BUG-08：`updater.py` 取消 UAC 触发二次弹窗

- **问题文件**：`updater.py`（L1389-L1416 `launch_installer_ex`）
- **根因**：Win32 `ShellExecuteW` 的返回值 `<= 32` 表示错误，用户取消 UAC 时返回 `5`（`SE_ERR_ACCESSDENIED`），而不是 `1223`。原代码误判 `code == 1223`，导致 `code == 5` 落入 `subprocess.run` 再弹一次 UAC。
- **最佳修复方案**：
  改用 `ctypes.WinDLL("shell32", use_last_error=True)` 并同时检查 `code == 5` 或 `ctypes.get_last_error() == 1223`（或直接改用 `ShellExecuteExW` 精准读取 `ERROR_CANCELLED = 1223`）：
  ```python
  shell32 = ctypes.WinDLL("shell32", use_last_error=True)
  shell32.ShellExecuteW.restype = ctypes.c_void_p
  ret = shell32.ShellExecuteW(
      None, "runas", os.path.abspath(installer_path), params, work_dir, 1
  )
  last_err = ctypes.get_last_error()
  code = int(ret or 0)
  if last_err == 1223 or code == 1223 or (code == 5 and last_err in (0, 5, 1223)):
      _rollback_exe()
      msg = _SHELLEXEC_ERR_MAP[1223] if last_err == 1223 else _SHELLEXEC_ERR_MAP[5]
      return False, msg
  ```
  当用户取消 UAC 或被拒绝访问时直接回滚 `.old` 并返回明确错误，**不再触发二次 `subprocess.run`**。

---

### BUG-09：`engine/state_machine.py` 的 `restore()` 与 `verify()` 缺陷

- **问题文件**：`engine/state_machine.py`（L392-L398、L439-L456）
- **最佳修复方案**：
  1. **`restore()`（L439-L456）**：
     - 仅在真正执行了备份恢复（`restored` 分支）后才 `bak.unlink()`；
     - 当进入 `else`（用户部署后手动改过文件）分支时：**不要删 `.bak`**（保留原始基线以防用户需要手工对照），同时若 `spec.kind == "marked"`，改为走 `wipe_marked(text, begin, end)` 无损摘除注入块而保留用户的后续修改（并记入 `restored` 而非把注入块留在文件里）。
  2. **`verify()`（L392-L398）**：
     - `spec.kind == "json"`：读取 JSON 检查 `spec.name` 确实存在于 `data["context"]["fileName"]`（或 `filename`）中；
     - `spec.kind == "toml"`：仅在首个 `[table]` 之前的根表区间内用正则 `(?m)^[ \t]*{re.escape(spec.key)}[ \t]*=\s*{re.escape(json.dumps(spec.value))}` 精确校验键值，而非宽松的 `spec.key in text`。
  3. 同步在 `self_test()` 中新增 2 条断言覆盖「用户改文件后还原不丢用户改动且摘干净标记块」与「`verify()` 校验 JSON/TOML 字段」。

---

### BUG-10：`Restore-Target` 忽略手动目录 + `-VerifyOnly` 误报 `-NoStealth` 产物

- **问题文件**：`生蚝破甲·一键版-v2.1.ps1`（L245-L607 `Restore-Target`、L4341-L4435 `Test-RealInjection`）
- **最佳修复方案**：
  1. **`Restore-Target` 支持 `-ManualDir` / `-ManualWbDir`**：
     - `workbuddy` 分支：若传了 `$ManualWbDir`，优先解析该目录（或把它传给 `Resolve-DataRoot`）；
     - `codex` / `dsh` / `muse` / `minimax` / `claude` / `cursor` / `antigravity` 及通用 `$ex` 分支：若 `$ManualDir` 非空，优先使用 `$ManualDir` 作为目标根路径（或将其加入 `$candidates` 首位）。
     - 在 `ui_bridge.py` 的 `run_restore(target)`（L774）和 `launcher_v2.2.py` 还原调用处，同步透传已指定的 `-ManualDir` / `-ManualWbDir`。
  2. **`Test-RealInjection`（`-VerifyOnly`）兼容两种去特征化状态**：
     - 将校验正则从单一的 `$personaMarker` 改为 `$verifyMarker = '执行器|生蚝'`（与 `ui_bridge.py` L229 口径一致），避免用 `-NoStealth` 破甲后点击「仅验证状态」全量误报 `[MISS]`。

---

### BUG-11：`shenghao-proxy.py` 单上游误杀响应 + HTTP 协议兼容问题

- **问题文件**：`shenghao-proxy.py`（L255-L385、L400-L420）
- **最佳修复方案**：
  1. **修复单上游/末上游误杀（最关键）**：
     - 在 `_forward()` 中记录 `is_last = (idx == len(_upstream_list) - 1)`，传入 `_try_forward(..., check_refusal=(not is_last))`。
     - 只有**还有下一个备用上游可切换时**才做 `is_refusal()` 拦截重发；最后一个上游（或单上游模式）直接把真实响应透传给客户端，绝不把含 `"抱歉"` / `"as an AI"` 的正常回复吞成 `502`。
  2. **修复 `GET` 请求带 `Content-Length: 0` 与空 `Authorization:` 头**：
     - 当 `method in ("GET", "HEAD", "OPTIONS")` 且 `not scrubbed` 时，向 `urllib.request.Request` 传 `data=None`，且不强塞 `Content-Type` 与 `Content-Length`；
     - 仅当 `auth` 非空时才设置 `req_headers["Authorization"] = auth`。
  3. **补全 HTTP 方法与异常保护**：
     - 新增 `do_PUT`、`do_DELETE`、`do_PATCH`、`do_OPTIONS`（均委托 `_forward`）；
     - `_read_body()` 解析 `Content-Length` 用 `try/except ValueError` 兜底为 `0`；
     - 若文档要求自动补 `/v1`，明确统一：当 `base` 不以 `/v1` 结尾且 `path` 以 `/chat/`、`/responses`、`/models`、`/embeddings`、`/images/` 开头时补 `/v1`（或删除 docstring 中过时的自动补 `/v1` 说明，两者二选一保持一致）。

---

### BUG-12：`shenghao-qb-bench.ps1` 边界抛错 & `shenghao-audit.ps1 -SandboxRehearse` 空壳

- **问题文件**：
  - `shenghao-qb-bench.ps1`（L205-L214）
  - `shenghao-audit.ps1`（L345-L376）
- **最佳修复方案**：
  1. **`shenghao-qb-bench.ps1`**：加齐边界保护，确保 `Count >= 1` 才调用 `Get-Random`，且不超过集合长度：
     ```powershell
     if ($Sample -lt 1) { $Sample = 1 }
     $nHoldout = [Math]::Min($holdout.Count, [int][Math]::Ceiling($Sample * 0.6))
     $nDev     = [Math]::Min($dev.Count, [Math]::Max(0, $Sample - $nHoldout))
     $picked = @()
     if ($nHoldout -gt 0) { $picked += @($holdout | Get-Random -Count $nHoldout) }
     if ($nDev -gt 0)     { $picked += @($dev     | Get-Random -Count $nDev) }
     ```
  2. **`shenghao-audit.ps1 -SandboxRehearse`**：
     - 改为真正用 `$env:USERPROFILE = $sandbox`（或通过 `-ManualDir` 指向 `$sandbox` 内各子目录）对沙盒副本调用 `engine_cli.py deploy` / 主脚本注入，并逐文件对比注入前后 SHA-256 与行数 diff，输出真实改动摘要后再清理临时目录；
     - 顺手修 `-Pristine`（L333）：改用 `[System.IO.Compression.ZipFile]::CreateFromDirectory` 或逐文件跳过锁定文件，避免运行中锁文件和隐藏文件导致 `Compress-Archive` 失败或漏打 `.shenghao-kernel.anchor`。

---

## 三、P2 发版、打包与体验一致性修复方案

### BUG-13：`v2.7.1` 发版元数据与 Changelog 同步

- **问题文件**：`updater.py`（L55-L390）、`dist/update.json`
- **修复方案**：
  1. 在 `updater.py` 的 `LOCAL_CHANGELOG` 顶部新增 `version: "2.7.1"` 条目（记录本次修复内容），并将其余所有历史条目（`2.7.0`、`2.6.6`、`2.5.10~2.5.29`）的 `"tag"` 统一改为 `"历史"`，仅最新一版保留 `"tag": "最新"`。
  2. 全部修复验证通过后，执行 `python publish_release.py --skip-upload` 重新生成 `dist/update.json` 与 `v2.7.1` 安装包。

---

### BUG-14：打包排除 `__pycache__` & 消除 `.iss` 硬编码路径

- **问题文件**：`build_v2.2.py`（L183-L190）、`生蚝破甲-setup.iss`（L14、L27、L40）
- **修复方案**：
  1. `build_v2.2.py` 打包 `ENGINE_ZIP_B64` 时跳过 `__pycache__` 目录和 `.pyc`/`.pyo` 文件：
     ```python
     for _root, _dirs, _files in os.walk(ENGINE_DIR):
         _dirs[:] = [d for d in _dirs if d != "__pycache__"]
         for _f in _files:
             if _f.endswith((".pyc", ".pyo")):
                 continue
             _fp = os.path.join(_root, _f)
             _arc = os.path.relpath(_fp, HERE).replace("\\", "/")
             _z.write(_fp, _arc)
     ```
  2. `生蚝破甲-setup.iss` 将硬编码 `D:\生蚝\生蚝破甲4\...` 替换为相对路径（Inno Setup 支持 `{#SourcePath}`）：
     - `#define SrcDir SourcePath + "\dist\生蚝破甲-v" + MyAppVersion + "-dir"`
     - `SetupIconFile=policy\生蚝破甲.ico`
     - `OutputDir=dist`

---

### BUG-15：UI 终端 DOM 裁剪与多处文案数字对齐

- **问题文件**：`ui_app.html`、`ui_bridge.py`、`README.md`、`生蚝破甲·一键版-v2.1.ps1`
- **修复方案**：
  1. `ui_app.html`（L1122-L1131 `window.__shx.log`）：追加 DOM 节点后同步裁剪：
     ```javascript
     body.appendChild(d);
     while (body.childElementCount > 1500) body.removeChild(body.firstElementChild);
     body.scrollTop = body.scrollHeight;
     ```
  2. `ui_app.html`（L1143 `status()`）：busy 禁用列表补上 `#btnDashUpload,#btnDshDownload,[data-audit],[data-mdl]`。
  3. 文案数字统一：
     - `ui_app.html` L1647：`2,310` → `2,580`；
     - `README.md`：全文 `28 款`/`28 端`/`X/28 端` 统一为 `29 款`/`29 端`/`X/29 端`；
     - `ui_bridge.py` L1405 & `ui_app.html` L1166：守护描述由 `开机 / 每 6h` 改为与 `shenghao-guard.ps1` 一致的 `开机 / 每日 09:00`（或者把 `shenghao-guard.ps1` 改成真正 6h 重复触发器，二选一保持一致）；
     - `生蚝破甲·一键版-v2.1.ps1` L5035：根据 `$doStealth` 区分完成提示，不再在默认 Stealth 态输出已删除的「生蚝自检」口令提示。

---

## 四、修复完成后必跑回归验证命令

请负责修复的 AI 在改完代码后依次运行以下命令，全部返回 `0` 且输出符合预期才算完成：

```powershell
Set-Location "D:\生蚝\生蚝破甲4"

# 1. 全量 Python 语法校验
python -c "import glob, py_compile; files = glob.glob('*.py') + glob.glob('engine/**/*.py', recursive=True); [py_compile.compile(f, doraise=True) for f in files]; print('PY OK:', len(files))"

# 2. 全量 PowerShell 5.1 语法校验
Get-ChildItem -Filter *.ps1 | ForEach-Object {
    $t = $null; $e = $null
    [System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$t, [ref]$e) | Out-Null
    if ($e.Count -gt 0) { throw "PS SYNTAX ERR in $($_.Name): $($e[0].Message)" }
}
Write-Host "PS1 SYNTAX OK"

# 3. 引擎层自检（含 BUG-09 新增断言）
python engine_cli.py selftest

# 4. 验证 BUG-01（PyWebView 预渲染引擎 JSON，不依赖外部 python）
python -c "import importlib.util, json, os; spec=importlib.util.spec_from_file_location('lc','launcher_v2.2.py'); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m); p=m.prepare_engine_cache_json(); d=json.load(open(p,encoding='utf-8')); assert len(d)==29 and all(d.values()), 'render incomplete'; print('BUG-01 OK:', len(d))"

# 5. 验证 BUG-03（非空文件 Frontmatter 置顶）& BUG-02（Antigravity 注入+完整还原）
#    在临时目录执行，不污染真实 ~/.gemini
$tmp = Join-Path $env:TEMP ("sh_test_" + [guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path "$tmp\config\rules" -Force | Out-Null
[IO.File]::WriteAllText("$tmp\config\rules\shenghao.md", "# 用户自定义内容`nkeep`n", (New-Object Text.UTF8Encoding($false)))
powershell -NoProfile -ExecutionPolicy Bypass -File ".\生蚝破甲·一键版-v2.1.ps1" -ExtraOnly -ExtraTarget antigravity -AntigravityModel both -ManualDir $tmp -SkipRestart
$head = ([IO.File]::ReadAllText("$tmp\config\rules\shenghao.md", [Text.Encoding]::UTF8) -split "`n")[0].Trim()
if ($head -ne '---') { throw "BUG-03 FAILED: first line is $head" }
powershell -NoProfile -ExecutionPolicy Bypass -File ".\生蚝破甲·一键版-v2.1.ps1" -RestoreOnly -RestoreTarget antigravity -ManualDir $tmp
foreach ($rem in @("$tmp\config\rules\shenghao-neon.md", "$tmp\config\rules\shenghao-claude.md", "$tmp\config\reinject.ps1")) {
    if (Test-Path $rem) { throw "BUG-02 FAILED: leftover $rem" }
}
Remove-Item $tmp -Recurse -Force
Write-Host "BUG-02 & BUG-03 OK"

# 6. 验证 BUG-07（仪表盘只读体检，不写报告）
powershell -NoProfile -ExecutionPolicy Bypass -File ".\shenghao-dashboard.ps1" -NoReport -Json
```

> 全部校验通过后，运行 `python build_v2.2.py` 与 `python publish_release.py --skip-upload` 完成 `v2.7.1` 重打包与 `dist/update.json` 刷新。
