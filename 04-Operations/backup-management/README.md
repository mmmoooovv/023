# 备份管理（backup-management）

备份对象优先级：

1. `%USERPROFILE%\.dsh\profiles`、`managed-prompts`、`AGENTS.md`、`prompt-inject.md`、插件数据目录（`dsh-forge`、`dsh-market`、`dsh-purge`、`redteam`）—— 配置与成果
2. `%USERPROFILE%\.dsh\sessions` —— 会话记录（体积大，按需）
3. `%USERPROFILE%\.dsh\.credentials.yaml` —— 单独加密保管，不放进普通备份包

示例（PowerShell，先关掉 DSH 进程）：

```powershell
$src = "$env:USERPROFILE\.dsh"; $dst = "D:\backup\dsh-$(Get-Date -Format yyyyMMdd-HHmm)"
robocopy $src $dst /E /XD cache logs node_modules /XF .credentials.yaml
```

恢复：将备份目录内容拷回 `%USERPROFILE%\.dsh`（凭证另行恢复）。
建议每次升级 `DSH-Rust.exe` 前做一次。

ARTEX 备份：`pg_dump` 导出 `artex` 数据库 + 备份 `03-Distribution/portable/ARTEX/keys/secret.key`（与数据库配套，否则加密 secret 无法解密）+ `config.json`（单独保管）；升级 `artex.exe` 前做一次。
