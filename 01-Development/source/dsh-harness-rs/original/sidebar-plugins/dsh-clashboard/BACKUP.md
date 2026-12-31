# dsh-clashboard 备份

- 备份时间：2026/10/28 03:13:41
- 插件版本：0.1.1
- 文件数：27，合计 520 KB
- 源目录：`C:\Users\11\WorkBuddy\2026-10-28-01-56-52\dsh-clashboard`

## 这是什么

DeepSeek Harness 的「Clash 控制台」插件：左栏一个入口，自带 mihomo 内核、自带订阅库、
自带系统代理开关，把节点、规则、连接、流量、日志都放进 DSH 里。详细说明见 `README.md`。

## 怎么还原

```bash
# 1. 把整个文件夹复制到任意位置（路径随意，别放在 DSH 安装目录里）
#    例如：C:\Users\<你>\dsh-clashboard

# 2. 注册进 profile（会写 package.json、建 node_modules 联接、复制内核到 runtime/）
node install.mjs

# 3. 重启 DeepSeek Harness，左栏出现「Clash 控制台」
```

打开面板后：订阅页粘订阅链接（或点「从 Clash Verge 复制当前订阅」）→ 概览页点「▶ 启动内核」。

## 没备份的两样，以及为什么

| 目录 | 内容 | 为什么不带 |
| --- | --- | --- |
| `runtime/` | 58 MB 的 `mihomo.exe` | 二进制，`install.mjs` 会从本机 Clash Verge 目录重新复制；没有 Clash Verge 时把任意 mihomo 放进去即可 |
| `run/` | 订阅原文、`external-controller` 的 secret、内核日志、系统代理原值快照 | 运行期数据 + 凭据，跟着源码一起备份容易被误传 |

需要「连数据一起搬」时，单独复制 `run/profiles.json` 与 `run/profiles/` 到新机器的同一位置即可，
不要复制 `run/sysproxy.json`（那是本机注册表快照）。

## 自检

```bash
node diagnose.mjs                                   # 环境检查
node test/engine.test.mjs                           # 内核全链路（临时目录，不碰现有订阅）
NODE_PATH=<react/jsdom 所在目录> node test/render.mjs   # 界面渲染与点击
```
`test/render.mjs` 需要 react、react-dom、jsdom；没有就先跳过，前两个足够验证功能。

## 文件清单

```
文件                                        大小       sha256(前16位)
backup.mjs                                5.9 KB   bbb5103b2af2d871
client.js                                 98.6 KB  002836a7be18002c
cordis.patch.yml                          0.1 KB   3a25decd4aebca09
diagnose.mjs                              6.6 KB   f36df7bfc088fd39
icon.svg                                  0.5 KB   ece5dc3075ead566
index.js                                  11.6 KB  760eff1a16b8f400
install.mjs                               5.0 KB   d8d9269d9e8abe4e
lib/controller.js                         14.8 KB  b8b25e4c2d5fe81d
lib/engine.js                             11.8 KB  a2a10fef006b8f91
lib/profiles.js                           7.2 KB   298d06707c0a703b
lib/sysproxy.ps1                          3.9 KB   5cca840f3474d038
lib/system.js                             3.3 KB   e82eff65d51f1ac0
lib/verge.js                              8.2 KB   a3f6ee1b768fd81a
lib/yaml.js                               8.3 KB   85029d99b4ba15f8
locale/en.json                            0.2 KB   34c0bfa68c6209e6
locale/zh.json                            0.2 KB   4e8144b0f0a3c3f3
package.json                              0.9 KB   e35ca35ae58d3e1e
preview.html                              256.7 KB f368e09bc8cfd41f
README.md                                 13.9 KB  903028308d623862
test/build-preview.mjs                    5.1 KB   7fc1b181d0b3cf94
test/dump-fixture.mjs                     5.4 KB   8865c8ec6bb72b30
test/engine.test.mjs                      9.4 KB   78e8f8d69b7267bf
test/fixture-view.mjs                     1.5 KB   307bf58bbf189bf5
test/fixture.json                         14.8 KB  8e8143346cfa35d0
test/probe.mjs                            9.9 KB   a0fc80098ae0cad0
test/render.mjs                           15.4 KB  1dcf3caa75e2b3ee
test/yaml.real.test.mjs                   0.9 KB   339598c1bc83e7d3
```
