# 数据管理（data-management）

应用运行时数据位于 `%USERPROFILE%\.dsh`（本机 `C:\Users\h2\.dsh`），**不在工程目录内**：

| 路径 | 内容 |
|---|---|
| `profiles/` | 各 profile（`desktop`、`web`）配置与安装的插件清单 |
| `sessions/`、`storages/` | 会话记录与存储数据 |
| `plugins/`、`managed-prompts/`、`dsh-forge/`、`dsh-market/`、`dsh-purge/`、`redteam/` | 插件数据与受管提示词 |
| `AGENTS.md`、`prompt-inject.md` | 系统级 AGENTS 与提示词注入（由 FORGE/selfevolve 管理） |
| `logs/` | 运行日志（见 `../logging`） |
| `cache/` | 缓存（可清理） |
| `.credentials.yaml` | 凭证（见 `../credential-management`，勿外传） |

可用 `--dsh-home <dir>` 将数据目录迁到任意位置。

## ARTEX 数据

| 路径 | 内容 |
|---|---|
| PostgreSQL 数据库 | ARTEX 业务数据（公司、任务、双图、发现、证据）；建议独立库 `artex`，DSN 在 `03-Distribution/portable/ARTEX/config.json` 或 `ARTEX_PG_*` 环境变量 |
| `03-Distribution/portable/ARTEX/keys/` | ARTEX 首次启动生成的 `secret.key`（数据库内加密密钥），丢失将无法解密已存 secret，务必单独保管 |
| `03-Distribution/portable/ARTEX/data/` | ARTEX 运行期上传与归档数据（视配置） |
| `config.json` | ARTEX 运行配置；含数据库密码，已被 `.gitignore` 的密钥规则覆盖，不入库 |
