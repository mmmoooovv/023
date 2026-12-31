# 发行版本管理（release）

| 组件 | 版本 | 说明 |
|---|---|---|
| dsh-harness-rs | 0.4.0 | 主程序（Rust 重写桌面壳） |
| dsh-unified-hub | 0.1.0 | 左栏融合插件（随程序内嵌安装） |
| harness2 | 0.1.0 | Python 子工程 |
| 官方 dsh-web 前端 | 随官方 DeepSeek Harness 0.3.0-rc.4 | 便携版 `DSH-Rust/dsh-web` |
| 源仓库 HEAD | `1373b57`（main，共 10 个提交） | 2026-12-29 |
| zword（第三方逆向工具） | 0.2.7（HEAD `9b04013`） | `source/zword` 本地 `cargo build --release` 产出 `target/release/zword.exe`、`zword-mcp.exe`（不入库） |
| rea（第三方逆向工具） | 7.1.0（`rea-agents`，HEAD `ec47190`） | `source/rea` 仓库克隆，Node 包，依赖未安装 |
| ARTEX（第三方 AI 渗透平台） | 0.7.3（AGPL-3.0） | 源码 `source/artex`；Windows 发行版 `portable/ARTEX`（`artex.exe` + `start.bat` + `skills/` + `wordlists/`）；MCP 服务 `source/artex/bin/artex-mcp-server.exe` |

## 当前发行说明（v0.4.0）

- 自动探测 DSH 安装目录，托管官方 dsh web CLI 后端，独立应用 DSH home + kernel 内置提示词清理
- kernel 级内置 FORGE CORE 提示词（内嵌、AGENTS.md 受管块）+ harness2-rs 库 + selfevolve 驱动
- 修复 /api 经网关转发、前端启动桥接；一次启动完成（不再二次加载插件）
- 瞬时壳启动 + 插件惰性挂载

## 发布清单（每次发版核对）

1. `cargo build --release` 并替换 `03-Distribution/portable/DSH-Rust/DSH-Rust.exe`
2. 更新 `Cargo.toml` 版本号并提交、打 tag（如 `v0.4.1`）
3. 重算 `03-Distribution/integrity/checksums.sha256`
4. 更新本文件版本表与插件注册表版本号
