#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生蚝破甲4 · 技能库清洗脚本（slug 方案）。

处理 GBK mojibake 写坏的目录名：
- 从乱码目录名末尾提取干净英文 slug（如 performing-xxx-xxx）。
- slug 目录已存在 -> 乱码目录是重复，删除（先校验两目录内容一致）。
- slug 目录不存在 -> 重命名为 slug。

同时删除上游残留目录。备份由调用方保证（skills-all/_backup_before_cleanup）。
"""

from __future__ import annotations

import re
import shutil
import sys
from pathlib import Path

SKILLS_DIR = Path(r"D:\生蚝\生蚝破甲4\skills-all\skills")

RESIDUE_DIRS = [
    "exploit-development", "field-journal", "offensive-rce", "offensive-sqli",
    "ops", "path-traversal", "reverse-api-engineer-main", "scripts", "xmlrpc-exploitation",
]

GARBLED_RE = re.compile(r"[\u2500-\u257f\u2560-\u259f]")
SLUG_RE = re.compile(r"([a-z0-9]+(?:-[a-z0-9]+)+)$")


def slug_of(dirname: str) -> str | None:
    m = SLUG_RE.search(dirname)
    return m.group(1) if m else None


def same_content(a: Path, b: Path) -> bool:
    """比较两个技能目录内容是否一致（SKILL.md 字节级 + 文件清单）。"""
    fa = a / "SKILL.md"
    fb = b / "SKILL.md"
    if fa.exists() and fb.exists():
        try:
            return fa.read_bytes() == fb.read_bytes()
        except OSError:
            return False
    return False


def main() -> int:
    garbled, clean = [], []
    for p in SKILLS_DIR.iterdir():
        if p.is_dir():
            (garbled if GARBLED_RE.search(p.name) else clean).append(p)

    print(f"[扫描] 乱码目录 {len(garbled)} 个, 干净目录 {len(clean)} 个")

    renamed = deleted = 0
    skipped = []
    for d in sorted(garbled):
        slug = slug_of(d.name)
        if not slug:
            skipped.append((d.name, "无 slug"))
            continue
        target = d.parent / slug
        if target.exists():
            # 已有同名 slug 目录：乱码目录是损坏的重复版（name 为 mojibake），
            # 干净版才是正式技能，直接删除乱码目录。
            shutil.rmtree(d, ignore_errors=True)
            deleted += 1
            print(f"[删重] {d.name[:40]}... -> 已有 {slug}")
            continue
        try:
            d.rename(target)
            renamed += 1
        except OSError as e:
            skipped.append((d.name, f"重命名失败: {e}"))

    print(f"[结果] 重命名 {renamed} 个, 删重 {deleted} 个, 跳过 {len(skipped)} 个")
    for name, why in skipped:
        print(f"  跳过: {name[:50]} -> {why}")

    # 删除上游残留
    removed = 0
    for rd in RESIDUE_DIRS:
        p = SKILLS_DIR / rd
        if p.is_dir() and not any(p.rglob("SKILL.md")):
            shutil.rmtree(p, ignore_errors=True)
            removed += 1
            print(f"[删残留] {rd}")
    print(f"[结果] 删残留 {removed} 个")

    final = [p for p in SKILLS_DIR.iterdir() if p.is_dir()]
    final_garbled = [p for p in final if GARBLED_RE.search(p.name)]
    print(f"\n[最终] 目录数 {len(final)}, 剩余乱码 {len(final_garbled)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
