# 更新、修复、回滚（maintenance）

- **更新**：`cd 01-Development/source/dsh-harness-rs && git pull`（若有远端）→ `cargo build --release` → 替换 `03-Distribution/portable/DSH-Rust/DSH-Rust.exe` → 更新 `integrity` 校验值
- **修复**：
  - 界面异常/插件冲突：删除或还原 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 中插件相关条目，重启程序会自动重新内嵌安装 `dsh-unified-hub`
  - 启动失败：看 `/__desktop/status`、`/__desktop/logs`，或 `DSH-Rust.exe --self-test`
  - 依赖问题：Rust `cargo update`；Python 在 `harness2/` 下 `uv sync`
- **回滚**：
  - 程序：`git checkout <旧提交>` 重新构建，或 git worktree 取旧提交构建后替换 exe
  - 数据：用 `04-Operations/backup-management` 的备份还原 `%USERPROFILE%\.dsh`
- 操作前：先备份运行时数据，确认无 DSH 进程占用文件
- **ARTEX 更新**：从 GitHub Releases 下载新版 `artex-<ver>-windows-amd64.zip`，解压覆盖 `03-Distribution/portable/ARTEX/`（保留 `config.json` 与 `keys/`），停止旧 `artex.exe` 后双击 `start.bat`；MCP 服务重编 `cd 01-Development/source/artex && go build -trimpath -o bin/artex-mcp-server.exe ./cmd/artex-mcp-server` 并重启 DSH Host
- **ARTEX 回滚**：用备份恢复 PostgreSQL 与 `keys/secret.key`，换回旧版 `artex.exe`；版本变更见 `source/artex/CHANGELOG.md`
