# 依赖锁定（dependencies）

| 生态 | 清单/锁文件 | 说明 |
|---|---|---|
| Rust（主 crate） | `source/dsh-harness-rs/Cargo.toml`、`Cargo.lock` | `dsh-harness-rs 0.4.0`：serde_json 1.0、tokio 1.41、本地 path 依赖 `harness2-rs` |
| Rust（子 crate） | `source/dsh-harness-rs/harness2-rs/Cargo.toml`、`Cargo.lock` | harness2-rs 库 |
| Cargo 源配置 | `source/dsh-harness-rs/.cargo/config.toml` | crates.io 走 rsproxy.cn 稀疏镜像，git-fetch-with-cli |
| Python | `source/dsh-harness-rs/harness2/pyproject.toml` | `harness2 0.1.0`，Python `>=3.12,<3.14`；可选依赖组 render / bridge |
| Node（前端） | `portable/DSH-Rust/dsh-web/package.json` + `node_modules` | 官方 dsh web 前端包，另有自带 Node 运行时 `portable/DSH-Rust/node/node.exe` |
| Node（插件） | `source/dsh-harness-rs/plugins/dsh-unified-hub/package.json` | 融合插件 0.1.0，peerDependency `@deepseek-ai/cordis ^4.0.1` |
| 多模型供应商（复用 Host 自带） | `portable/DSH-Rust/dsh-web/node_modules/@deepseek-ai/dsh-llm-pi-ai`（0.4.0-rc.1）+ `@earendil-works/pi-ai`（^1.11.0） | 随官方 dsh-web 前端预装，**未新增依赖**；023 只在其上写 profile 路由配置（见 `02-Engineering/configuration`） |
| Rust（zword，第三方） | `source/zword/Cargo.toml`、`Cargo.lock` | `zword 0.2.7`，edition 2024，rust-version 1.98（本机 rustc 1.101 可编）；产 `zword` 与 `zword-mcp` 两个可执行文件 |
| Node（rea，第三方） | `source/rea/package.json`、`package-lock.json` | `rea-agents 7.1.0`；`third_party/` 下 5 个 git 子模块（binwalk、unblob、jadx-headless-mcp、ghidra-nativeaot、wakaru）未初始化，按需 `git submodule update --init` |
| Go（artex，第三方） | `source/artex/go.mod`、`go.sum` | 模块 `github.com/Autumn-27/artex`，`go 1.26.12`，纯 Go 构建；MCP 二进制 `source/artex/bin/artex-mcp-server.exe` 由 `go build -trimpath -o bin/artex-mcp-server.exe ./cmd/artex-mcp-server` 产出（`bin/` 随 `.gitignore` 忽略）；Windows 预编译主程序见 `03-Distribution/portable/ARTEX/artex.exe`（0.7.3） |
| 红队蜂群（第三方克隆） | `source/swarm/<id>`（21 个，shallow clone） | 清单 `source/dsh-harness-rs/plugins/dsh-redteam-swarm/swarm.manifest.json`；自主渗透蜂 10 / MCP 工具桥 3 / 研究框架蜂 4 / 越狱评测蜂 4；源码在 .gitignore 排除，由 `03-Distribution/portable/install-redteam-swarm.ps1` 拉取 |
| 红队蜂群插件 | `source/dsh-harness-rs/plugins/dsh-redteam-swarm/package.json` | `dsh-redteam-swarm 1.0.0`，无新增依赖，peerDependency `@deepseek-ai/cordis ^4.0.1` |
| 生蚝破甲侧栏插件 | `source/dsh-harness-rs/plugins/dsh-shenghao-console/package.json` | `dsh-shenghao-console 1.0.0`，无新增依赖；运行时依赖本机 Python + 桌面版生蚝破甲源码（`C:/Users/h2/Desktop/shenghao-pojia`，`SHENGHAO_APP_ROOT` 可覆盖） |

## 换机恢复

新机器上没有 `node_modules`、Rust `target/`、便携 `node/` 与被忽略的第三方源码，用
`03-Distribution/installer/install-new-machine.ps1` 一键补齐（清单见 `01-Development/docs/new-machine-checklist.md`）。

## 更新方式

- Rust：`cargo update -p <crate>` 后提交 `Cargo.lock`
- Python：`uv sync`（在 `harness2/` 目录，使用 Python 3.12/3.13）
- 前端：保持在 `portable/DSH-Rust/dsh-web`，随便携版分发，不入仓库
