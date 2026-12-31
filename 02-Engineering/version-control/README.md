# Git 管理规范（version-control）

- 仓库位置：`01-Development/source/dsh-harness-rs`（git 仓库，仅此一份源码）
- 分支：`main`（单分支）；当前 HEAD：`1373b57`，共 10 个提交
- 远程：暂未配置（本地仓库）。建议补一个远端并打 tag（见 release 文档）
- 提交信息风格（沿用历史）：`feat: ...` / `fix: ...` / `chore: ...`，标题单行、说明动机与影响

## 忽略规则（.gitignore）

- 构建产物与依赖：`target/`、`**/target/`、`node_modules/`、`**/node_modules/`
- 敏感文件：`.env`、`.env.*`、`**/secrets*`、`**/.credentials*`、`**/*apikey*`、`**/*api-key*`、`*.key`、`*.pem`
- 日志：`*.log`
- 官方 dsh web 运行时：`dsh-web/`（体积大，随 03-Distribution/portable 分发）

## 日常操作

```bash
cd 01-Development/source/dsh-harness-rs
git status
git add -A && git commit -m "feat: ..."
```

## 铁律：完整提交

- 每次提交必须覆盖工作区**全部**改动（含未跟踪文件）：一律 `git add -A`，禁止只提交一部分或把改动留在工作区。
- 提交后立即推送；直连 GitHub 失败时走本机 Clash 代理（`http://127.0.0.1:7897`）推送。
- 提交前确认 `git status --short` 为空、本机 `HEAD` 与 `origin/main` 一致。
