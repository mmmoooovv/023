# 插件注册表（plugin-registry）

`registry.json` 记录当前生效的融合插件与重写前基线快照中的 11 个原始侧栏插件。
数据来源：各插件目录的 `package.json`（`01-Development/plugins/dsh-unified-hub`，
`source/dsh-harness-rs/original/sidebar-plugins/*`）。
新增/升级插件时同步更新本文件版本号。

`registry.json` 的 `tools` 段记录接入 023 的外部工具/ MCP 服务（不是 DSH 侧栏插件）：
`zword`（Rust 逆向引擎，`zword` + `zword-mcp` 可执行文件）与 `rea`（`rea-agents` Node 包）。

`registry.json` 的 `swarm` 段记录红队蜂群：`dsh-redteam-swarm` 1.0.0，4 个小队 / 21 个开源红队项目，
清单在 `01-Development/source/dsh-harness-rs/plugins/dsh-redteam-swarm/swarm.manifest.json`，
源码克隆在 `01-Development/source/swarm/<id>`。


`registry.json` 的 `external_repos` 段记录 2026-12-31 从 GitHub 克隆进 `01-Development/plugins/<name>` 的 10 个上游仓库（pstack、how、noodle、brainmaxxing、react-compiler、verification-skill-example、playwright、bombadil、tlaplus、lean4）及其来源与提交号。
