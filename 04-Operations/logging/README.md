# 日志管理（logging）

| 日志 | 位置 |
|---|---|
| DSH / 插件日志 | `%USERPROFILE%\.dsh\logs\`（如 `dsh-forge-console.log`、`dsh-hermes-hub.log`） |
| 桌面壳日志 | 内存环形缓冲，经 HTTP `/__desktop/logs` 查看（对 `dsh-desktop-session=` 与 `sk-*` 脱敏） |
| Host 子进程输出 | 由 Rust 壳捕获并聚合，见 `src/host.rs` |

注意：`*.log` 已被 git 忽略；分享前确认无敏感信息。日志排障优先看 `/__desktop/status` 与 `/__desktop/logs`。

ARTEX 日志：`artex.exe` 前台控制台输出（重定向到文件时写 `artex.log`）；首次启动的 setup token 只打印在 stderr 控制台，不写入日志文件。MCP 服务 `artex-mcp-server` 的 stderr 由 DSH Host 捕获。
