# 凭证管理（credential-management）

- 位置：`%USERPROFILE%\.dsh\.credentials.yaml`（游离在工程目录之外），以及项目 `harness2/.env`
- 仓库忽略规则已覆盖：`.env`、`.env.*`、`**/secrets*`、`**/.credentials*`、`**/*apikey*`、`**/*api-key*`、`*.key`、`*.pem`
- 程序行为（见仓库 README）：全程不读取、不写入 `.credentials.yaml`；日志对 `dsh-desktop-session=` 与 `sk-*` 脱敏
- 基线快照 `original/` 已做脱敏处理（见 `original/manifest.json`）
- 规则：任何文档、提交、截图中不得出现明文密钥；分享日志前先检查脱敏
- 如需轮换：直接编辑该 yaml 或通过官方 DSH 设置界面更新；不要复制到 023 工程目录

## ARTEX 凭证

- ARTEX 管理员密码：由首次 `/setup` 设置，保存在 ARTEX 的 PostgreSQL 库内；不在 023 文档/仓库出现
- `ARTEX_TOKEN`（操作员 JWT）：只写入运行时 profile 的 `cordis.patch.yml` 的 `mcp-server-artex` 行，不提交
- LLM API key：在 ARTEX 的 `System → LLM` 里配置，或经环境变量（`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` 等）注入
- 数据库密码：`config.json` 或 `ARTEX_PG_*` 环境变量，`.gitignore` 已忽略 `config.json`/`.env*`
- `keys/secret.key`：ARTEX 实例级加密密钥，单独保管，不进备份公共包
