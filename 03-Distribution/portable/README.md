# 便携版（portable）

```
portable/
├── start-rust-dsh.bat     # 启动脚本（调用 DSH-Rust\DSH-Rust.exe）
└── DSH-Rust/
    ├── DSH-Rust.exe       # 主程序（dsh-harness-rs 0.4.0，Rust 重写壳）
    ├── node/node.exe      # 内置 Node 运行时（v24 系，Host 子进程用）
    └── dsh-web/           # 官方 dsh web 前端（package.json + node_modules）
```

启动：双击 `start-rust-dsh.bat`。支持参数 `--install-dir` / `--dsh-home` / `--profile`（见 `02-Engineering/configuration`）。
完整性校验值见 `../integrity/checksums.sha256`。

## 首次安装：多模型供应商

启动过一次（profile 已生成）后，在 PowerShell 运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-multimodel-providers.ps1
```

脚本幂等：给 profile 的 `cordis.patch.yml` 追加 7 家 pi-ai 供应商路由（备份原文件）并请求 Host 重启。
之后在应用「设置 → 模型」里给各家填 API key（`OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` /
`OPENROUTER_API_KEY` / `XAI_API_KEY` / `GROQ_API_KEY` / `MOONSHOT_API_KEY`），模型选择器即出现对应模型。

## 首次安装：生蚝破甲侧栏插件

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-shenghao-console.ps1
```

脚本幂等：把 `dsh-shenghao-console` 复制到运行时 dsh-home/plugins，profile `package.json` 加 link 依赖与 bundle、建
`node_modules` 联接并请求桌面壳重启；侧栏出现「生蚝破甲」独立入口。

## ARTEX 便携版

```
portable/ARTEX/
├── artex.exe               # ARTEX 0.7.3 主程序（内嵌 Next.js 控制台）
├── start.bat               # 启动脚本（异常退出自动重启）
├── config.example.json     # 配置样例（复制为 config.json）
├── skills/                 # ARTEX 技能库
├── wordlists/              # 内置字典
└── README.md               # 发行版说明
```

需要 PostgreSQL 与 LLM API；无 Docker 时用 `ARTEX_SANDBOX=off` 降级。访问 `http://127.0.0.1:8787`，首次进入 `/setup` 用启动日志里的 setup token 初始化管理员。
