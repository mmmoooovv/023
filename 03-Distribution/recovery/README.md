# 恢复工具（recovery）

本目录给出故障时的恢复路径（未放置独立可执行文件）：

1. **程序损坏 / 丢失**：从 `01-Development/source/dsh-harness-rs` 重新构建
   （`cargo build --release`），拷贝产物覆盖 `03-Distribution/portable/DSH-Rust/DSH-Rust.exe`；
   或用 `DSH-Rust.exe --version` / `--self-test`（隔离沙盒自检）确认可用性。
2. **回退到旧版本**：`git log` 找到目标提交，`git worktree add <tmp> <commit>` 构建后替换 exe；
   或从 `03-Distribution/integrity` 校验现存文件是否被改动。
3. **插件异常导致界面起不来**：`dsh-unified-hub` 安装时会备份 profile 的 `package.json`，
   删除 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 中相关条目或恢复备份即可（见 `src/install.rs`）。
4. **运行时数据损坏**：用 `04-Operations/backup-management` 中的备份覆盖 `%USERPROFILE%\.dsh`。
5. **配置重置**：备份后删除 `%USERPROFILE%\.dsh\AGENTS.md`、`prompt-inject.md` 让程序重新生成。

恢复前先按 `04-Operations/backup-management` 做一次备份。
