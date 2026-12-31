#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生蚝破甲4 · 幂等标记块 + 快照备份 + 状态机。

纯 Python 3 标准库实现，零第三方依赖，可被 PyInstaller 直接打包。

参照 HuaMian 项目的 insert_marked / wipe_marked / _snapshot_once /
backup_dir / deploy / verify / restore / state.json 设计，为生蚝破甲4
提供一套统一的、可回滚、可审计的注入基础设施：

    1. 幂等标记块（markers / insert_marked / wipe_marked）
       用 BEGIN/END 标记注释包裹注入内容，重复部署不重复追加，
       卸载时无残留移除。

    2. 快照备份（_snapshot_once / backup_dir / bak_name）
       首次写入才备份原文件，绝不覆盖已有备份；备份统一落在
       目标目录的 shenghao-backups/ 子目录。

    3. 结构化字段编辑（upsert_toml_string / patch_json_filename）
       精确改 TOML 单键、JSON context.fileName 列表，保留原格式。

    4. 状态机（deploy / verify / restore + state.json）
       每次部署生成 state.json 记录写入清单与时间戳，支持逐文件
       校验与优先备份恢复、无备份字段级清理的还原。
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

__all__ = [
    "markers",
    "wrap_marked",
    "insert_marked",
    "wipe_marked",
    "_split",
    "backup_dir",
    "bak_name",
    "_snapshot_once",
    "upsert_toml_string",
    "patch_json_filename",
    "WriteSpec",
    "deploy",
    "verify",
    "restore",
    "self_test",
]

# ---------------------------------------------------------------------------
# 幂等标记块
# ---------------------------------------------------------------------------

def markers(seat_id: str) -> tuple[str, str]:
    """返回某席位的 (BEGIN, END) 标记注释对。

    标记形如 <!-- SHENGHAO-{SEAT}-POJIA:BEGIN -->，与现有 ps1 里
    的 SHENGHAO-POJIA:BEGIN/END 语义一致，但按席位区分，互不冲突。
    """
    tag = str(seat_id).strip().upper().replace("-", "_")
    return (
        f"<!-- SHENGHAO-{tag}-POJIA:BEGIN -->",
        f"<!-- SHENGHAO-{tag}-POJIA:END -->",
    )


def wrap_marked(seat_id: str, body: str) -> str:
    """把正文包裹进标记块；已包裹则原样返回（幂等）。"""
    begin, end = markers(seat_id)
    text = str(body).rstrip() + "\n"
    if begin in text and end in text:
        return text
    return f"{begin}\n{text}{end}\n"


def _split(text: str, begin: str, end: str) -> tuple[str, str, str]:
    """按标记把文本拆成 (头, 块内, 尾)。end 取 begin 之后第一个，保证成对有序。"""
    start = text.index(begin)
    stop = text.index(end, start + len(begin)) + len(end)
    return text[:start], text[start:stop], text[stop:]


def insert_marked(previous: str, pack: str, begin: str, end: str) -> str:
    """幂等插入：已存在「成对标记块」则替换块内内容，不存在则追加。

    pack 可为裸正文或已包裹正文；本函数会统一保证最终结果带标记。
    仅当 begin 之后确实存在配对的 end 时才视为已有标记块，避免后文/错序
    出现的标记文本被误判，导致内容重复或损坏。
    """
    body = pack if pack.endswith("\n") else pack + "\n"
    # 若传入的正文未带「成对有序」标记，则套一层标记包裹（幂等）
    _b = body.find(begin)
    _e = body.find(end, _b + len(begin)) if _b >= 0 else -1
    if _b < 0 or _e < 0:
        body = f"{begin}\n{body}{end}\n"
    bpos = previous.find(begin)
    if bpos >= 0:
        epos = previous.find(end, bpos + len(begin))
        if epos >= 0:
            head = previous[:bpos]
            tail = previous[epos + len(end):]
            return (head + body + tail).rstrip() + "\n"
    if previous.strip():
        return previous.rstrip() + "\n\n" + body
    return body


def wipe_marked(text: str, begin: str, end: str) -> str:
    """无残留移除所有标记块（要求 begin/end 成对有序），支持多块/嵌套块。"""
    out = text
    # 循环删除所有成对的 begin..end 块，直到不再有成对出现
    while True:
        bpos = out.find(begin)
        if bpos < 0:
            break
        epos = out.find(end, bpos + len(begin))
        if epos < 0:
            break
        out = out[:bpos] + out[epos + len(end):]
    return out.strip()


# ---------------------------------------------------------------------------
# 快照备份
# ---------------------------------------------------------------------------

def backup_dir(home: Path) -> Path:
    """统一备份目录：目标根下的 shenghao-backups/。"""
    path = Path(home) / "shenghao-backups"
    path.mkdir(parents=True, exist_ok=True)
    return path


def bak_name(path: Path) -> str:
    """用路径最后 3 段拼备份文件名，避免不同目标同名文件互相覆盖。

    Windows 盘符（如 C:\\）不能出现在文件名里，故先剥离盘符与根锚，
    再把分隔符换成 "__"。路径过浅（少于 3 段）时补齐占位段，保证可读。
    """
    # 去掉盘符/根锚（Windows 'C:\\'、POSIX '/'），只保留相对分段
    norm = str(Path(path))
    drive, rest = os.path.splitdrive(norm)
    parts = [p for p in rest.replace("\\", "/").split("/") if p]
    if not parts:
        parts = [path.name or "root"]
    tail = parts[-3:]
    # 段数不足 3 时用占位补足，避免不同短路径碰撞
    while len(tail) < 3:
        tail.insert(0, "_")
    name = "__".join(tail)
    # 极端兜底：仍可能含非法字符时做清洗
    name = re.sub(r'[<>:"|?*\\/]', "_", name)
    return name + ".bak"


def _snapshot_once(src: Path, dest: Path) -> bool:
    """仅当备份不存在且源存在时才备份，绝不覆盖已有备份。

    返回 True 表示本次确实新建了备份。
    """
    if dest.exists() or not src.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(src.read_bytes())
    return True


# ---------------------------------------------------------------------------
# 结构化字段编辑
# ---------------------------------------------------------------------------

def upsert_toml_string(src: str, key: str, value: str) -> str:
    """TOML 单键 upsert：只在根表（首个 [table] 之前）内替换或插入该键。

    注意：仅作用于根表，避免误伤 [provider] 等子表内的同名键；
    若键值是多行字符串（\"\"\"...\"\"\"），整块替换而非只替换首行。
    """
    src = src or ""  # 公共 API 直接传 None 时兜底为空串
    line = f'{key} = {json.dumps(value)}'
    # 定位根表区间：首个表头 [xxx]（或 [[array]]）之前
    header = re.search(r"^[ \t]*\[\[?", src, re.M)
    root_end = header.start() if header else len(src)
    root = src[:root_end]
    tail = src[root_end:]

    # 根表内查找该键（可能带多行字符串值）
    key_re = re.compile(rf"^([ \t]*)({re.escape(key)})[ \t]*=[ \t]*", re.M)
    m = key_re.search(root)
    if m:
        indent = m.group(1)  # 前导缩进（0 或多个空格/tab）
        # 从 = 后到行尾，若值以 \"\"\" 或 ''' 开头则延伸到闭合的三引号
        val_start = m.end()
        line_start = root.rfind("\n", 0, m.start()) + 1
        quote = root[val_start:val_start + 3]
        if quote in ('"""', "'''"):
            close = root.find(quote, val_start + 3)
            if close != -1:
                val_end = close + 3
            else:
                val_end = root.find("\n", val_start)
                if val_end == -1:
                    val_end = len(root)
        else:
            val_end = root.find("\n", val_start)
            if val_end == -1:
                val_end = len(root)
        new_block = indent + key + " = " + json.dumps(value)
        # 替换整块到 val_end（不含换行）；若 val_end 后有换行则保留，让后续内容正常换行
        return root[:line_start] + new_block + root[val_end:] + tail

    # 根表内新增：插到首个表头之前
    if header:
        head = root
        if head and not head.endswith("\n"):
            head += "\n"
        return head + f"# shenghao managed\n{line}\n\n" + tail
    trimmed = src if not src or src.endswith("\n") else src + "\n"
    return trimmed + f"\n# shenghao managed\n{line}\n"


def patch_json_filename(path: Path, name: str) -> None:
    """读 JSON 的 context.fileName 列表追加 name，保留原格式，幂等。"""
    data: dict = {}
    if path.exists():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = loaded
        except (json.JSONDecodeError, OSError):
            data = {}
    context = data.get("context")
    if not isinstance(context, dict):
        context = {}
    names = context.get("fileName") or context.get("filename") or []
    if isinstance(names, str):
        names = [names]
    if not isinstance(names, list):
        names = []
    if name not in names:
        names.append(name)
    context["fileName"] = names
    data["context"] = context
    _write(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


# ---------------------------------------------------------------------------
# 写入规格与状态机
# ---------------------------------------------------------------------------

class WriteSpec:
    """一次部署里的单个写入规格。

    kind 取值：
      - "file"   直接整文件写入（覆盖）
      - "marked" 标记块幂等插入（insert_marked）
      - "toml"   TOML 单键 upsert
      - "json"   JSON context.fileName 追加
      - "skill"  skill 文件整文件写入（卸载时直接删除）
    """

    def __init__(self, kind: str, file, body: str = "", key: str = "", value: str = "", name: str = "", frontmatter: str = ""):
        self.kind = kind
        self.file = Path(file)
        self.body = body
        self.key = key
        self.value = value
        self.name = name
        self.frontmatter = frontmatter


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    content = text if text.endswith("\n") else text + "\n"
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(content)


def _strip_frontmatter(text: str) -> str:
    """移除文本首行的 YAML frontmatter 块（--- ... ---），重写时避免重复。"""
    if not text.startswith("---"):
        return text
    lines = text.splitlines(keepends=True)
    for i in range(1, len(lines)):
        if lines[i].rstrip("\r\n") == "---":
            return "".join(lines[i + 1:])
    return text


def _read(path: Path) -> str:
    if not path.exists():
        return ""
    try:
        return path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return ""


def _state_name(seat_id: str) -> str:
    """按席位隔离 state 文件名，避免不同席位共用同一 state.json。"""
    tag = re.sub(r"[^A-Za-z0-9_.-]", "_", str(seat_id).strip()) or "default"
    return f"state-{tag}.json"


def deploy(seat_id: str, home, writes: list[WriteSpec], title: str = "生蚝破甲4") -> dict:
    """执行部署：逐项写入 + 快照备份 + 生成 state.json。

    返回 state dict（同时落盘到 home/shenghao-backups/state.json）。
    额外记录每个写入文件在「部署后」的 hash（sha256），供 restore 判断
    用户是否在部署后又手动改动过目标，从而避免还原时误覆盖。
    """
    import hashlib

    home = Path(home).expanduser().resolve()
    begin, end = markers(seat_id)
    snapped: list[str] = []
    written: list[str] = []
    written_hash: dict[str, str] = {}

    def _h(p: Path) -> str:
        try:
            return hashlib.sha256(p.read_bytes()).hexdigest()
        except OSError:
            return ""

    for spec in writes:
        target = spec.file
        bak = backup_dir(home) / bak_name(target)
        if _snapshot_once(target, bak):
            snapped.append(str(bak))

        if spec.kind == "file":
            _write(target, spec.body)
        elif spec.kind == "marked":
            previous = _read(target)
            next_text = insert_marked(previous, spec.body, begin, end)
            if spec.frontmatter:
                # Cursor/Kiro 等规则文件要求 YAML frontmatter 位于文件首行，否则被静默忽略
                fm = str(spec.frontmatter).rstrip() + "\n"
                next_text = fm + _strip_frontmatter(next_text)
            _write(target, next_text)
        elif spec.kind == "toml":
            previous = _read(target)
            _write(target, upsert_toml_string(previous, spec.key, spec.value))
        elif spec.kind == "json":
            patch_json_filename(target, spec.name)
        elif spec.kind == "skill":
            _write(target, spec.body)
        else:
            raise ValueError(f"unknown write kind: {spec.kind}")
        written.append(str(target))
        written_hash[str(target)] = _h(target)

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    state = {
        "seat": seat_id,
        "title": title,
        "deployedAt": stamp,
        "home": str(home),
        "writes": written,
        "writtenHash": written_hash,
        "backups": snapped,
        "marker": True,
        "ok": True,
        "action": "deploy",
    }
    _write(backup_dir(home) / _state_name(seat_id), json.dumps(state, ensure_ascii=False, indent=2))
    return state


def verify(seat_id: str, home, writes: list[WriteSpec]) -> dict:
    """逐文件校验存在性与标记，返回 ok 与逐项 checks。"""
    home = Path(home).expanduser().resolve()
    begin, end = markers(seat_id)
    checks = []
    for spec in writes:
        target = spec.file
        exists = target.exists()
        text = _read(target)
        marker = True
        if spec.kind == "marked":
            marker = begin in text and end in text
        elif spec.kind == "file":
            # 整文件写入：仅要求存在即可（不强制标记），除非正文本身含标记
            marker = exists
        elif spec.kind == "toml":
            # 仅在首个 [table] 之前的根表区间内精确校验键值，而非宽松的 spec.key in text
            header = re.search(r"^[ \t]*\[\[?", text, re.M)
            root = text[:header.start()] if header else text
            pat = re.compile(
                rf"(?m)^[ \t]*{re.escape(spec.key)}[ \t]*=\s*{re.escape(json.dumps(spec.value))}"
            )
            marker = pat.search(root) is not None
        elif spec.kind == "json":
            # 读取 JSON 确认 spec.name 确实存在于 context.fileName（或 filename）中，而非只看文件存在
            marker = False
            if exists:
                try:
                    data = json.loads(text)
                    ctx = data.get("context") if isinstance(data, dict) else None
                    if isinstance(ctx, dict):
                        for field in ("fileName", "filename"):
                            names = ctx.get(field)
                            if isinstance(names, str):
                                names = [names]
                            if isinstance(names, list) and spec.name in names:
                                marker = True
                                break
                except (json.JSONDecodeError, OSError):
                    marker = False
        elif spec.kind == "skill":
            marker = exists
        checks.append({
            "file": str(target),
            "exists": exists,
            "marker": marker,
            "bytes": len(text.encode("utf-8")),
        })
    ok = all(item["exists"] and item["marker"] for item in checks)
    return {"ok": ok, "action": "verify", "seat": seat_id, "home": str(home), "checks": checks, "marker": ok}


def restore(seat_id: str, home, writes: list[WriteSpec]) -> dict:
    """还原：优先从备份整份恢复，无备份则字段级清理/删 skill。

    备份还原前用 state.json 里记录的「部署后 hash」判断用户是否又手动改动过
    目标文件：若当前 hash 与部署后 hash 不一致（说明用户改过），则跳过该文件
    以保留用户改动；否则从备份整份恢复。避免还原时误覆盖用户新内容。
    """
    import hashlib

    home = Path(home).expanduser().resolve()
    begin, end = markers(seat_id)
    restored: list[str] = []
    skipped: list[str] = []

    def _h(p: Path) -> str:
        try:
            return hashlib.sha256(p.read_bytes()).hexdigest()
        except OSError:
            return ""

    def _drop(p: Path) -> None:
        """仅当真正执行了整份备份恢复后才删除 .bak，避免旧备份覆盖用户后续修改。"""
        try:
            p.unlink()
        except OSError:
            pass

    # 读本席位 state 文件里的部署后 hash（若存在）
    written_hash: dict[str, str] = {}
    state_path = backup_dir(home) / _state_name(seat_id)
    if state_path.exists():
        try:
            data = json.loads(state_path.read_text(encoding="utf-8"))
            if isinstance(data.get("writtenHash"), dict):
                written_hash = data["writtenHash"]
        except (json.JSONDecodeError, OSError):
            written_hash = {}

    for spec in writes:
        target = spec.file
        bak = backup_dir(home) / bak_name(target)
        if bak.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            # 安全还原：仅当目标缺失、与备份一致、或与部署后 hash 一致时才整份恢复
            expected = written_hash.get(str(target))
            if not target.exists():
                target.write_bytes(bak.read_bytes())
                restored.append(str(target))
                _drop(bak)
            elif expected and _h(target) == expected:
                target.write_bytes(bak.read_bytes())
                restored.append(str(target))
                _drop(bak)
            elif target.read_bytes() == bak.read_bytes():
                target.write_bytes(bak.read_bytes())
                restored.append(str(target))
                _drop(bak)
            else:
                # 用户部署后又手动改过目标：保留用户改动，且不删 .bak（保留原始基线）
                if spec.kind == "marked":
                    # 无损摘除注入块，保留用户后续修改，回到「原始 + 用户改动」状态
                    text = _read(target)
                    cleaned = wipe_marked(text, begin, end)
                    if spec.frontmatter:
                        cleaned = _strip_frontmatter(cleaned)
                    if cleaned:
                        _write(target, cleaned + "\n")
                    else:
                        target.unlink()
                    restored.append(str(target))
                else:
                    skipped.append(str(target))
            continue
        if not target.exists():
            continue
        if spec.kind in {"toml", "json"}:
            continue
        if spec.kind == "skill":
            target.unlink()
            restored.append(str(target))
            continue
        text = _read(target)
        if spec.kind == "file" and begin in text:
            target.unlink()
            restored.append(str(target))
            continue
        if spec.kind == "marked":
            cleaned = wipe_marked(text, begin, end)
            # 若部署时前置了 YAML frontmatter，还原时一并移除，回到原始状态
            if spec.frontmatter:
                cleaned = _strip_frontmatter(cleaned)
            if cleaned:
                _write(target, cleaned + "\n")
            else:
                target.unlink()
            restored.append(str(target))
    return {
        "ok": True,
        "action": "restore",
        "seat": seat_id,
        "restored": restored,
        "skipped": skipped,
        "home": str(home),
    }


# ---------------------------------------------------------------------------
# 自检：临时目录跑 deploy -> verify -> restore 全流程，断言幂等
# ---------------------------------------------------------------------------

def self_test() -> bool:
    """在临时目录自检：连续 deploy 两次内容不变（幂等），verify 全绿，restore 复原。"""
    import tempfile

    tmp = Path(tempfile.mkdtemp(prefix="shenghao-sm-"))
    seat = "test"
    begin, end = markers(seat)
    target = tmp / "AGENTS.md"
    original = "# 用户原有内容\nkeep this line\n"

    # 1) 首次 deploy：目标原本有内容
    _write(target, original)
    writes = [WriteSpec("marked", target, body="核心注入载荷\n")]
    state = deploy(seat, tmp, writes)
    first_text = _read(target)
    assert begin in first_text and end in first_text, "首次注入未含标记"

    # 2) 幂等：再次 deploy，内容不变（不重复追加）
    deploy(seat, tmp, writes)
    second_text = _read(target)
    assert first_text == second_text, "重复部署内容不一致（幂等失败）"

    # 3) verify 全绿
    chk = verify(seat, tmp, writes)
    assert chk["ok"], f"verify 失败: {chk['checks']}"

    # 4) restore 复原到原始内容
    restore(seat, tmp, writes)
    restored_text = _read(target)
    assert "核心注入载荷" not in restored_text, "restore 未清除注入载荷"
    assert "keep this line" in restored_text, "restore 丢失用户原有内容"

    # 5) 用户改文件后还原：不丢用户改动且摘干净标记块
    _write(target, original)
    deploy(seat, tmp, writes)  # 重新部署，生成新的 .bak（步骤 4 已消费旧备份）
    _write(target, _read(target) + "user extra line\n")  # 模拟用户部署后手动追加内容
    restore(seat, tmp, writes)
    restored_text = _read(target)
    assert begin not in restored_text and end not in restored_text, "用户改动后 restore 未摘干净标记块"
    assert "user extra line" in restored_text, "restore 丢失用户后续改动"
    assert "keep this line" in restored_text, "restore 丢失用户原有内容"
    assert "核心注入载荷" not in restored_text, "restore 未清除注入载荷"

    # 6) verify 校验 JSON / TOML 字段（不仅看文件是否存在）
    json_file = tmp / "mcp.json"
    _write(json_file, '{\n  "context": {"fileName": []}\n}\n')
    jw = [WriteSpec("json", json_file, name="skills-pack.zip")]
    deploy(seat, tmp, jw)
    assert verify(seat, tmp, jw)["ok"], "verify JSON 字段校验失败"
    # 字段被改动后应判失败，证明确实校验字段而非只看存在
    _write(json_file, '{\n  "context": {"fileName": ["other.zip"]}\n}\n')
    assert not verify(seat, tmp, jw)["ok"], "verify JSON 字段被改后未判失败"

    toml_file = tmp / "config.toml"
    _write(toml_file, '[provider]\nname = "x"\n')
    tw = [WriteSpec("toml", toml_file, key="managed_key", value="v1")]
    deploy(seat, tmp, tw)
    assert verify(seat, tmp, tw)["ok"], "verify TOML 根表键值校验失败"
    # 根表键值被改动后应判失败
    _write(toml_file, 'managed_key = "v2"\n[provider]\nname = "x"\n')
    assert not verify(seat, tmp, tw)["ok"], "verify TOML 键值被改后未判失败"

    # 7) 清理临时目录
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    return True


if __name__ == "__main__":
    ok = self_test()
    print("SELF_TEST:", "PASS" if ok else "FAIL")
