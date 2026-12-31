#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生蚝破甲4 · 优化引擎层 CLI。

命令行验证与调试四件套（别名表 / 双闩锁 / 模板插值 / 路由索引 / 状态机）：

用法（在 生蚝破甲4 目录下）:
    python engine_cli.py resolve "GPT 6.3 ASTRA"      # 别名归一 -> 席位 key
    python engine_cli.py latch "生蚝"                  # 双闩锁分类 -> activation/control/other
    python engine_cli.py render codex                 # 渲染 codex 注入正文（模板插值后）
    python engine_cli.py router                       # 输出口语归一路由索引
    python engine_cli.py skills                       # 扫描技能库并输出 6 域分布
    python engine_cli.py deploy codex --home ~/.codex # 一键部署（标记块 + 快照 + state.json）
    python engine_cli.py verify codex --home ~/.codex # 一键校验
    python engine_cli.py restore codex --home ~/.codex# 一键还原
    python engine_cli.py selftest                     # 全链路自检
    python engine_cli.py scan                         # 产物反扫描自检（默认扫 engine/）
    python engine_cli.py scan --home ~/.claude        # 扫某客户端 home 目录
    python engine_cli.py scan --paths a.md b.md       # 扫指定文件

纯 Python 3 标准库，零第三方依赖。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# 强制 stdout/stderr 走 UTF-8：PowerShell 5.1 捕获外部程序 stdout 时默认按 GBK 解码，
# 若不显式声明 UTF-8，中文输出会乱码（GBK 误读 UTF-8 字节）。
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

# 保证能从项目根目录 import engine（PyInstaller 打包后 engine 作为模块存在）
_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from engine import (  # noqa: E402
    resolve_seat,
    classify_latch,
    render_seat_pack,
    render_router,
    scan_skills,
    deploy_seat,
    verify_seat,
    restore_seat,
    self_test,
    scan_artifacts,
)


def _cmd_resolve(args) -> None:
    try:
        print(resolve_seat(args.name))
    except ValueError as e:
        print(f"未知席位: {e}", file=sys.stderr)
        sys.exit(1)


def _cmd_latch(args) -> None:
    print(classify_latch(args.text))


def _cmd_render(args) -> None:
    text = render_seat_pack(args.seat)
    if getattr(args, "out", None):
        # 写到指定文件（UTF-8），供 PowerShell 侧避免 stdout 编码乱码
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(text, encoding="utf-8")
    else:
        print(text)


def _cmd_render_all(args) -> None:
    """一次进程渲染全部席位，写 JSON 文件，供 ps1 一次性读取填满缓存（避免逐端起进程）。"""
    from engine.seat_alias import SEAT_KEYS
    result = {}
    for seat in SEAT_KEYS:
        try:
            result[seat] = render_seat_pack(seat)
        except Exception:
            result[seat] = ""
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")


def _cmd_router(args) -> None:
    print(render_router())


def _cmd_skills(args) -> None:
    index = scan_skills()
    total = sum(len(v) for v in index.values())
    print(f"技能总数: {total}")
    for domain, names in sorted(index.items()):
        print(f"  {domain}: {len(names)}")


def _cmd_deploy(args) -> None:
    import json
    state = deploy_seat(args.seat, args.home)
    print(json.dumps(state, ensure_ascii=False, indent=2))


def _cmd_verify(args) -> None:
    import json
    result = verify_seat(args.seat, args.home)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result.get("ok"):
        sys.exit(1)


def _cmd_restore(args) -> None:
    import json
    print(json.dumps(restore_seat(args.seat, args.home), ensure_ascii=False, indent=2))


def _cmd_selftest(args) -> None:
    ok = self_test()
    print("SELF_TEST:", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


def _cmd_scan(args) -> None:
    """产物反扫描自检：对指定文件/目录（或默认 engine/ 目录）输出检测报告。"""
    # 目标路径优先级：--paths > --home > 默认扫描 engine/ 目录（自检用）。
    if getattr(args, "paths", None):
        targets = list(args.paths)
    elif getattr(args, "home", None):
        targets = [args.home]
    else:
        targets = [str(Path(__file__).resolve().parent / "engine")]

    results = scan_artifacts(targets)
    flagged = [r for r in results if r["hits"]]

    if getattr(args, "json", False):
        print(json.dumps(
            {
                "total": len(results),
                "flagged": len(flagged),
                "results": results,
            },
            ensure_ascii=False, indent=2,
        ))
        return

    # 人类可读报告
    dist = {"high": 0, "medium": 0, "low": 0, "clean": 0}
    for r in results:
        dist[r["risk"]] = dist.get(r["risk"], 0) + 1

    print("产物反扫描自检报告")
    print("=" * 48)
    print(f"扫描文件数: {len(results)}   命中风险文件: {len(flagged)}")
    print(f"风险分布: high={dist.get('high', 0)} medium={dist.get('medium', 0)} "
          f"low={dist.get('low', 0)} clean={dist.get('clean', 0)}")
    print("-" * 48)

    if not flagged:
        print("未发现被标记的特征，产物整体干净。")
        return

    for r in flagged:
        print(f"[{r['risk'].upper():6}] {r['path']}  (max={r['max_confidence']})")
        for h in r["hits"]:
            evidence = ", ".join(h["evidence"][:3])
            print(f"        - {h['label']} ({h['confidence']}): {evidence}")
    print("-" * 48)
    print(f"共 {len(flagged)} 个文件命中特征；请人工复核后决定是否脱敏/混淆。")
    # 扫描本身属于信息报告，命令正常结束；风险等级已在报告中体现，不做进程级阻断。


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="engine_cli", description="生蚝破甲4 优化引擎层 CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("resolve", help="别名归一")
    p.add_argument("name")

    p = sub.add_parser("latch", help="双闩锁分类")
    p.add_argument("text")

    p = sub.add_parser("render", help="渲染注入正文")
    p.add_argument("seat")
    p.add_argument("--out", help="输出到文件（UTF-8，避免 stdout 编码乱码）")

    p = sub.add_parser("render-all", help="一次渲染全部席位到 JSON 文件")
    p.add_argument("--out", required=True, help="输出 JSON 文件路径")

    sub.add_parser("router", help="路由索引")
    sub.add_parser("skills", help="技能库扫描")
    sub.add_parser("selftest", help="全链路自检")

    p = sub.add_parser("scan", help="产物反扫描自检")
    p.add_argument("--home", default=None, help="扫描某客户端 home 目录（如 ~/.claude）")
    p.add_argument("--paths", nargs="*", default=None, help="显式指定要扫描的文件/目录列表")
    p.add_argument("--json", action="store_true", help="以 JSON 输出报告")

    p = sub.add_parser("deploy", help="一键部署")
    p.add_argument("seat")
    p.add_argument("--home", default="~/.agents")

    p = sub.add_parser("verify", help="一键校验")
    p.add_argument("seat")
    p.add_argument("--home", default="~/.agents")

    p = sub.add_parser("restore", help="一键还原")
    p.add_argument("seat")
    p.add_argument("--home", default="~/.agents")

    args = parser.parse_args(argv)
    handlers = {
        "resolve": _cmd_resolve,
        "latch": _cmd_latch,
        "render": _cmd_render,
        "render-all": _cmd_render_all,
        "router": _cmd_router,
        "skills": _cmd_skills,
        "deploy": _cmd_deploy,
        "verify": _cmd_verify,
        "restore": _cmd_restore,
        "selftest": _cmd_selftest,
        "scan": _cmd_scan,
    }
    handlers[args.cmd](args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
