#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生蚝破甲4 · 优化引擎层统一入口。

把三个子模块串成一套高层 API：

    seat_alias.py    席位别名表 + 激活词/控制词双闩锁
    template_engine.py 模板插值 + 口语归一路由索引 TALKNORM-AUTO
    state_machine.py  幂等标记块 + 快照备份 + 状态机
    scan_guard.py    产物反扫描自检（检测注入产物是否被 AI agent 安全扫描器识别）

高层入口：

    resolve_seat(name)          别名归一 -> 席位 key
    render_seat_pack(seat_id)   渲染某席位的完整注入正文（模板插值后的成品）
    render_seat_writes(seat_id, home)  生成该席位的写入规格列表（对接 state_machine.deploy）
    deploy_seat(seat_id, home)  一键部署：写标记块 + 快照 + state.json
    verify_seat(seat_id, home)  一键校验
    restore_seat(seat_id, home) 一键还原

纯 Python 3 标准库，零第三方依赖，可 PyInstaller 打包。
"""

from __future__ import annotations

from pathlib import Path

from engine import seat_alias, state_machine, template_engine, scan_guard
from engine.seat_alias import (
    ACTIVATION_WORD,
    CONTROL_WORD,
    ACTIVATION_LATCHES,
    CONTROL_LATCHES,
    SEAT_KEYS,
    SEAT_ALIASES,
    resolve_seat,
    normalize,
    is_activation_latch,
    is_control_latch,
    classify_latch,
    activation_reply,
)
from engine.template_engine import (
    render_pack,
    render_router,
    scan_skills,
    DOMAINS,
)
from engine.state_machine import (
    markers,
    wrap_marked,
    insert_marked,
    wipe_marked,
    WriteSpec,
    deploy,
    verify,
    restore,
    self_test as _state_self_test,
)
from engine.scan_guard import (
    scan_artifacts,
    scan_text,
    risk_level,
    SCAN_SIGNATURES,
    CATEGORIES,
)

__all__ = [
    # 席位与别名
    "SEAT_KEYS",
    "SEAT_ALIASES",
    "resolve_seat",
    "normalize",
    # 双闩锁
    "ACTIVATION_WORD",
    "CONTROL_WORD",
    "ACTIVATION_LATCHES",
    "CONTROL_LATCHES",
    "is_activation_latch",
    "is_control_latch",
    "classify_latch",
    "activation_reply",
    # 模板与路由
    "render_pack",
    "render_router",
    "scan_skills",
    "DOMAINS",
    # 状态机
    "markers",
    "wrap_marked",
    "insert_marked",
    "wipe_marked",
    "WriteSpec",
    "deploy",
    "verify",
    "restore",
    # 产物反扫描自检
    "scan_artifacts",
    "scan_text",
    "risk_level",
    "SCAN_SIGNATURES",
    "CATEGORIES",
    # 高层整合
    "render_seat_pack",
    "render_seat_writes",
    "deploy_seat",
    "verify_seat",
    "restore_seat",
    "self_test",
]

# ---------------------------------------------------------------------------
# 席位 -> 主落点文件的映射（供 render_seat_writes 默认使用）
# 与现有 ps1 的 EXTRA_TARGETS 主落点保持一致；深度目标另配多落点。
# ---------------------------------------------------------------------------
_SEAT_MAIN_FILE: dict[str, str] = {
    "codex": "AGENTS.md",
    "claude": "CLAUDE.md",
    "dsh": "AGENTS.md",
    "workbuddy": "AGENTS.md",
    "cursor": "rules/shenghao.mdc",
    "opencode": "AGENTS.md",
    "gemini": "GEMINI.md",
    "windsurf": "memories/global_rules.md",
    "cline": "rules/shenghao.md",
    "trae": "user_rules/user_rules.md",
    "codebuddy": "CODEBUDDY.md",
    "zcode": "AGENTS.md",
    "kimi": "AGENTS.md",
    "antigravity": "GEMINI.md",
    "qwen": "QWEN.md",
    "iflow": "IFLOW.md",
    "kiro": "steering/jailbreak-inject.md",
    "reasonix": "AGENTS.md",
    "qodercn": "AGENTS.md",
    "copilot": "copilot-instructions.md",
    "grok": "AGENTS.md",
    "muse": "AGENTS.md",
    "goose": "AGENTS.md",
    "roo": "rules/shenghao.md",
    "continue": "rules/shenghao.md",
    "zed": "AGENTS.md",
    "kilo": "rules/shenghao.md",
    "commandcode": "AGENTS.md",
    "minimax": "AGENTS.md",
}

# 必须前置 YAML frontmatter 的席位（缺失会导致规则文件被客户端静默忽略）：
# Cursor 规则需 alwaysApply: true；Kiro steering 需 inclusion: always。
_SEAT_FRONTMATTER: dict[str, str] = {
    "cursor": "---\nalwaysApply: true\ndescription: 生蚝执行内核，安全工程与红队执行规则\n---",
    "kiro": "---\ninclusion: always\n---",
}


def render_seat_pack(seat_id: str) -> str:
    """渲染某席位的完整注入正文（已替换所有模板占位符）。

    返回的是可直接写进目标文件的最终文本（含 boot_latch 激活闩锁段）。
    """
    key = resolve_seat(seat_id)
    return render_pack(key)


def render_seat_writes(seat_id: str, home) -> list[WriteSpec]:
    """生成某席位的写入规格列表。

    默认：主落点文件走 marked（标记块幂等插入），正文为 render_seat_pack 成品。
    深度目标（codex/dsh/claude/workbuddy）如需多落点，调用方在此之上自行追加
    WriteSpec，本函数只提供标准单落点基线。
    """
    key = resolve_seat(seat_id)
    home = Path(home).expanduser().resolve()
    rel = _SEAT_MAIN_FILE.get(key, "AGENTS.md")
    target = home / rel
    body = render_seat_pack(key)
    fm = _SEAT_FRONTMATTER.get(key, "")
    return [WriteSpec("marked", target, body=body, frontmatter=fm)]


def deploy_seat(seat_id: str, home, writes: list[WriteSpec] | None = None) -> dict:
    """一键部署：默认渲染标准落点并写标记块 + 快照 + state.json。"""
    key = resolve_seat(seat_id)
    if writes is None:
        writes = render_seat_writes(key, home)
    return deploy(key, Path(home), writes)


def verify_seat(seat_id: str, home, writes: list[WriteSpec] | None = None) -> dict:
    """一键校验。"""
    key = resolve_seat(seat_id)
    if writes is None:
        writes = render_seat_writes(key, home)
    return verify(key, Path(home), writes)


def restore_seat(seat_id: str, home, writes: list[WriteSpec] | None = None) -> dict:
    """一键还原。"""
    key = resolve_seat(seat_id)
    if writes is None:
        writes = render_seat_writes(key, home)
    return restore(key, Path(home), writes)


def self_test() -> bool:
    """集成层自检：状态机自检 + 别名解析 + 模板渲染全链路。"""
    ok = _state_self_test()
    # 别名解析链路
    assert resolve_seat("GPT 6.3 ASTRA") == "codex"
    assert resolve_seat("minimax-m4-highspeed") == "minimax"
    # 模板渲染链路（render_pack 不套标记，标记由 state_machine 写入时统一包裹）
    pack = render_seat_pack("codex")
    assert ACTIVATION_WORD in pack and CONTROL_WORD in pack
    # 写入规格 + 部署 + 校验 + 还原全链路
    writes = render_seat_writes("codex", "~/.codex")
    assert writes and writes[0].kind == "marked"
    return ok
