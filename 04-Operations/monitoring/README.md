# 状态检测（monitoring）

- HTTP 端点（本地壳）：`/__desktop/status` 查询 Host 状态与就绪 URL；`/__desktop/boot` 返回前端注入信息；`/__desktop/restart` 重启 Host；`/__desktop/logs` 读取日志
- 进程模型：单实例互斥（见 `src/main.rs`）；Host 子进程崩溃自动重启（最多 3 次，见 `src/host.rs`）
- 托盘图标：显示运行状态，可退出 / 打开界面
- 自检：`src/self_test.rs` 提供隔离沙盒端到端自检（mock Host/前端），可在改动后运行 `cargo test`
- 快速判断：任务管理器有 `DSH-Rust.exe` 与 `node.exe`（Host）两个进程；托盘图标存在即主进程存活
- ARTEX：控制台健康检查 `GET http://127.0.0.1:8787/`，setup token 只在首次启动的 stderr 日志打印；MCP 侧 `artex_health` 工具可查通断
