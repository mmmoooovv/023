# 023 — DeepSeek Harness Rust 重写工程（框架化管理）

> **免责声明 / Disclaimer**
> 023 是一个把 DeepSeek Harness 用 Rust 重写的个人实验工程：能跑、很脆、随时坏，别拿去生产。
> A personal experimental rewrite of DeepSeek Harness in Rust — it runs, it's fragile, it breaks anytime. Don't use it in production.

Desktop 上的 `023` 目录按「开发 / 工程 / 交付 / 运维」四段式框架组织。
源码都在 `01-Development/source/` 下：主工程 `dsh-harness-rs`，
加上两个第三方逆向工具仓库 `zword`（Rust 逆向引擎，自带 `zword-mcp`）和 `rea`（REA 逆向 Agent 工具集），
以及第三方 AI 渗透测试系统 `artex`（ARTEX 0.7.3，Go 单二进制 + Next.js 控制台，Windows 发行版放在 `03-Distribution/portable/ARTEX`）。
第三方仓库在 023 仓库的 `.gitignore` 里忽略，只在本地保留。
框架里的 `plugins/`、`tests/` 通过目录联接（Windows Junction）指向仓库内对应目录，避免重复拷贝造成分叉。

## 目录结构

```
023/
├── 01-Development/              # 开发管理
│   ├── source/                  # 源码仓库（各自独立 git）
│   │   ├── dsh-harness-rs/      # 主工程（dsh-harness-rs 0.4.0，HEAD 1373b57）
│   │   ├── zword/               # 第三方：逆向引擎 0.2.7（CLI `zword` + MCP 服务 `zword-mcp`）
│   │   ├── rea/                 # 第三方：REA 7.1.0（Agent 逆向工具集，Node/npm 包 `rea-agents`）
│   │   └── artex/               # 第三方：ARTEX 0.7.3 自主 AI 渗透系统源码（Go + Next.js，AGPL-3.0）
│   ├── plugins/                 # 插件源码（联接 → source/dsh-harness-rs/plugins）
│   ├── tests/                   # 测试（联接 → source/dsh-harness-rs/harness2/tests）
│   └── docs/                    # 技术文档索引
│
├── 02-Engineering/              # 工程管理
│   ├── version-control/         # Git 管理规范
│   ├── dependencies/            # 依赖锁定清单
│   ├── environment/             # 环境管理（工具链、安装位置）
│   ├── plugin-registry/         # 插件注册与版本
│   ├── configuration/           # 配置规范
│   └── automation/              # 自动化脚本清单
│
├── 03-Distribution/             # 软件交付
│   ├── installer/               # 安装版（待补，当前为便携版）
│   ├── portable/                # 便携版：DSH-Rust.exe + 内置 Node + dsh-web 前端 + 启动脚本；ARTEX/ 为 artex.exe 发行版
│   ├── release/                 # 发行版本管理
│   ├── integrity/               # 完整性校验（SHA-256）
│   └── recovery/                # 恢复工具
│
└── 04-Operations/               # 运行与维护
    ├── data-management/         # 数据管理（%USERPROFILE%\.dsh）
    ├── backup-management/       # 备份管理
    ├── credential-management/   # 凭证管理
    ├── logging/                 # 日志管理
    ├── monitoring/              # 状态检测
    ├── dsh-home-seed/           # DSH 运行时 seed（profile、插件、多模型路由、MCP 行、prompt-inject.md；不含密钥）
    └── maintenance/             # 更新、修复、回滚
```

## 快速开始

### 新机器：clone 即用

```powershell
git clone -c core.longpaths=true https://github.com/mmmoooovv/023.git "$env:USERPROFILE\Desktop\023"
```

克隆完成后**双击 `03-Distribution\portable\start-rust-dsh.bat` 即可**：

- 便携 Node（`03-Distribution/portable/DSH-Rust/node`）、官方 dsh-web 前端 `node_modules`、
  zword / rea / artex 源码与可执行文件、`01-Development/tests` 都已随仓库提交，无需再下载或构建。
- `04-Operations/dsh-home-seed` 是 DSH 运行时 seed（profile `package.json`、`cordis.patch.yml`
  含 7 家 pi-ai 多模型路由 + dsh-forge + zword/rea/artex 三条 MCP、13 个插件、`prompt-inject.md`）。
  首次启动时 bat 会调用 `03-Distribution\installer\install-runtime-seed.ps1` 把它播种到
  `%APPDATA%\DeepSeekHarnessRust\dsh-home`，再拉起 `DSH-Rust.exe`。
- 唯一需要手工补的是密钥：启动后在「设置 → 模型」填写各家 API key（`OPENAI_API_KEY` 等）。
  凭据（`.credentials.yaml` / API key）不入库。
- 如果这台机器还缺工具链（node/gcc/gh/rg/uv/python/cargo/go），再跑一次
  `powershell -NoProfile -ExecutionPolicy Bypass -File 03-Distribution\bootstrap.ps1`
  （idempotent，`-CheckOnly` 只检查不改动）。

启动便携版：双击 `03-Distribution/portable/start-rust-dsh.bat`。

启动 ARTEX（可选，AI 渗透平台）：双击 `03-Distribution/portable/ARTEX/start.bat`，控制台默认 `http://127.0.0.1:8787`。
运行时需自备 PostgreSQL 并填写 `config.json`（见 `04-Operations/data-management`）。

## 原目录映射

| 原位置 | 新位置 |
|---|---|
| `023/git仓库` | `01-Development/source/dsh-harness-rs` |
| `023/DSH-Rust` | `03-Distribution/portable/DSH-Rust` |
| `023/start-rust-dsh.bat` | `03-Distribution/portable/start-rust-dsh.bat` |

> 仓库内 `dsh-web` 符号链接已更新为指向新的 `03-Distribution/portable/DSH-Rust/dsh-web`（相对路径），移动整个 023 目录后依然有效。
