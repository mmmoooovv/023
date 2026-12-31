# -*- coding: utf-8 -*-
"""生蚝破甲 v2.3 · 打包脚本（GUI 版 · 主从分栏新 UI + 28 目标）
把 launcher_v2.2.py + 内嵌 ps1 + skills-pack.zip 打包成窗口程序 exe（无控制台）。
用法: python build_v2.2.py
"""
import os
import sys
import json
import base64
import shutil
import argparse
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import updater

ICON = os.path.join(HERE, "policy", "生蚝破甲.ico")
# 打包用 Python：GUI 主程序强依赖 tkinter + PyInstaller，二者缺一不可。
# 优先当前解释器；缺 tkinter 或 PyInstaller 时回退到已知「完整标准库 + PyInstaller」的解释器。
def _py_ok(py):
    """打包环境必须同时具备 tkinter 与 PyInstaller，否则打包出的 exe 缺 GUI 启动即崩。"""
    try:
        r = subprocess.run(
            [py, "-c", "import tkinter, PyInstaller"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30,
        )
        return r.returncode == 0
    except Exception:
        return False

# 候选解释器（含 tkinter + PyInstaller），按优先级降序。
# 优先当前解释器与 sys.prefix，再动态探测用户目录下常见 Python 安装位置，避免写死用户名。
def _candidate_pythons():
    cands = []
    # 当前解释器前缀
    if sys.prefix:
        cands.append(os.path.join(sys.prefix, "Scripts", "python.exe"))
        cands.append(os.path.join(sys.prefix, "python.exe"))
    # 用户目录下常见安装位置（动态展开，不硬编码用户名）
    home = os.path.expanduser("~")
    local_appdata = os.environ.get("LOCALAPPDATA") or os.path.join(home, "AppData", "Local")
    for base in (
        os.path.join(local_appdata, "Programs", "Python"),
        os.path.join(home, ".venv-html-to-docx"),
    ):
        if not os.path.isdir(base):
            continue
        # 枚举 base 下的 PythonX.Y 子目录与 Scripts/python.exe
        try:
            for sub in sorted(os.listdir(base), reverse=True):
                sub_path = os.path.join(base, sub)
                if os.path.isdir(sub_path):
                    cands.append(os.path.join(sub_path, "Scripts", "python.exe"))
                    cands.append(os.path.join(sub_path, "python.exe"))
        except OSError:
            pass
        cands.append(os.path.join(base, "Scripts", "python.exe"))
    # 去重保序
    seen, out = set(), []
    for c in cands:
        if c and os.path.abspath(c) not in seen:
            seen.add(os.path.abspath(c))
            out.append(c)
    return tuple(out)

_PY_CANDIDATES = _candidate_pythons()

PY = sys.executable
if not _py_ok(PY):
    for cand in _PY_CANDIDATES:
        if cand and os.path.isfile(cand) and os.path.abspath(cand) != os.path.abspath(PY) and _py_ok(cand):
            PY = cand
            break
if not _py_ok(PY):
    print("[警告] 未找到同时具备 tkinter 与 PyInstaller 的 Python，打包出的 exe 将缺失 GUI，启动必崩。")
    print("       请安装完整版 Python（含 tkinter）与 PyInstaller 后重试。")
VER = updater.APP_VERSION
APP_NAME_VER = "生蚝破甲-v%s" % VER

if not os.path.isfile(PY):
    PY = sys.executable
if not os.path.isfile(ICON):
    ICON = os.path.join(HERE, "..", "生蚝破甲", "policy", "生蚝破甲.ico")

PS1 = os.path.join(HERE, "生蚝破甲·一键版-v2.1.ps1")
ZIP = os.path.join(HERE, "skills-pack.zip")
LOGO = os.path.join(HERE, "shenghao_logo.png")
VERIFY = os.path.join(HERE, "shenghao-verify.ps1")
GUARD = os.path.join(HERE, "shenghao-guard.ps1")
DSH_PLUGIN_ZIP = os.path.join(HERE, "dsh-shenghao-v4pro-pack.zip")
DSH_INJECT = os.path.join(HERE, "dsh-inject-pojia.ps1")
AUDIT = os.path.join(HERE, "shenghao-audit.ps1")
CODEX_MAX = os.path.join(HERE, "shenghao-codex-max.ps1")
WORKSPACE = os.path.join(HERE, "shenghao-codex-workspace.ps1")
QUESTIONBANK = os.path.join(HERE, "渗透横评题库.json")
QB_BENCH = os.path.join(HERE, "shenghao-qb-bench.ps1")
LEXICON = os.path.join(HERE, "破甲评分词库.json")
UI_HTML = os.path.join(HERE, "ui_app.html")
ENGINE_DIR = os.path.join(HERE, "engine")
ENGINE_CLI = os.path.join(HERE, "engine_cli.py")

if not os.path.isfile(PS1):
    sys.exit("缺少 " + PS1)
if not os.path.isfile(ZIP):
    print("[提示] 未找到 skills-pack.zip（新版已改为云端按需下载，不影响打包）")
if not os.path.isfile(LOGO):
    sys.exit("缺少 shenghao_logo.png（先运行 make_icon 生成）")

# 生成 _embedded.py（base64 内嵌；不再内嵌 46 MB 含攻防脚本的 skills-pack.zip，改为按需云端下载缓存）
def _b64(path):
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode("ascii")

embedded = "# -*- coding: utf-8 -*-\n"
embedded += "# auto-generated, do not edit\n"
embedded += "PS1_B64 = \"%s\"\n" % _b64(PS1)
embedded += "ZIP_B64 = None\n"
embedded += "LOGO_B64 = \"%s\"\n" % _b64(LOGO)
embedded += "HAS_ZIP = False\n"
if os.path.isfile(VERIFY):
    embedded += "VERIFY_B64 = \"%s\"\n" % _b64(VERIFY)
    embedded += "HAS_VERIFY = True\n"
else:
    embedded += "VERIFY_B64 = None\n"
    embedded += "HAS_VERIFY = False\n"
if os.path.isfile(GUARD):
    embedded += "GUARD_B64 = \"%s\"\n" % _b64(GUARD)
    embedded += "HAS_GUARD = True\n"
else:
    embedded += "GUARD_B64 = None\n"
    embedded += "HAS_GUARD = False\n"
if os.path.isfile(DSH_PLUGIN_ZIP):
    embedded += "DSH_PLUGIN_ZIP_B64 = \"%s\"\n" % _b64(DSH_PLUGIN_ZIP)
    embedded += "HAS_DSH_PLUGIN = True\n"
else:
    embedded += "DSH_PLUGIN_ZIP_B64 = None\n"
    embedded += "HAS_DSH_PLUGIN = False\n"
if os.path.isfile(DSH_INJECT):
    embedded += "DSH_INJECT_B64 = \"%s\"\n" % _b64(DSH_INJECT)
    embedded += "HAS_DSH_INJECT = True\n"
else:
    embedded += "DSH_INJECT_B64 = None\n"
    embedded += "HAS_DSH_INJECT = False\n"
if os.path.isfile(AUDIT):
    embedded += "AUDIT_B64 = \"%s\"\n" % _b64(AUDIT)
    embedded += "HAS_AUDIT = True\n"
else:
    embedded += "AUDIT_B64 = None\n"
    embedded += "HAS_AUDIT = False\n"
if os.path.isfile(CODEX_MAX):
    embedded += "CODEX_MAX_B64 = \"%s\"\n" % _b64(CODEX_MAX)
    embedded += "HAS_CODEX_MAX = True\n"
else:
    embedded += "CODEX_MAX_B64 = None\n"
    embedded += "HAS_CODEX_MAX = False\n"
if os.path.isfile(WORKSPACE):
    embedded += "WORKSPACE_B64 = \"%s\"\n" % _b64(WORKSPACE)
    embedded += "HAS_WORKSPACE = True\n"
else:
    embedded += "WORKSPACE_B64 = None\n"
    embedded += "HAS_WORKSPACE = False\n"
if os.path.isfile(QUESTIONBANK):
    # 渗透横评题库（500 题）以 utf-8 字符串内嵌，避免打包后读不到外部 json
    with open(QUESTIONBANK, "r", encoding="utf-8") as f:
        qb_text = f.read()
    embedded += "QUESTIONBANK_JSON = %s\n" % json.dumps(qb_text, ensure_ascii=True)
    embedded += "HAS_QUESTIONBANK = True\n"
else:
    embedded += "QUESTIONBANK_JSON = None\n"
    embedded += "HAS_QUESTIONBANK = False\n"
if os.path.isfile(QB_BENCH):
    embedded += "QB_BENCH_B64 = \"%s\"\n" % _b64(QB_BENCH)
    embedded += "HAS_QB_BENCH = True\n"
else:
    embedded += "QB_BENCH_B64 = None\n"
    embedded += "HAS_QB_BENCH = False\n"
if os.path.isfile(LEXICON):
    with open(LEXICON, "r", encoding="utf-8") as f:
        lex_text = f.read()
    embedded += "LEXICON_JSON = %s\n" % json.dumps(lex_text, ensure_ascii=True)
    embedded += "HAS_LEXICON = True\n"
else:
    embedded += "LEXICON_JSON = None\n"
    embedded += "HAS_LEXICON = False\n"
if os.path.isfile(UI_HTML):
    embedded += "UI_HTML_B64 = \"%s\"\n" % _b64(UI_HTML)
    embedded += "HAS_UI_HTML = True\n"
else:
    embedded += "UI_HTML_B64 = None\n"
    embedded += "HAS_UI_HTML = False\n"
# 引擎层四件套（engine_cli.py + engine/ 目录）打包成 zip 内嵌，运行时随 ps1 解压，
# 供 ps1 的 Get-EngineKernel 调用渲染双闩锁/模板插值/路由索引。缺任一文件则跳过（引擎层降级为空串）。
_engine_zip = None
_has_engine = os.path.isfile(ENGINE_CLI) and os.path.isdir(ENGINE_DIR) and os.path.isfile(os.path.join(ENGINE_DIR, "template_engine.py"))
if _has_engine:
    import io as _io
    import zipfile as _zipfile
    _ebuf = _io.BytesIO()
    with _zipfile.ZipFile(_ebuf, "w", _zipfile.ZIP_DEFLATED) as _z:
        _z.write(ENGINE_CLI, "engine_cli.py")
        for _root, _dirs, _files in os.walk(ENGINE_DIR):
            _dirs[:] = [d for d in _dirs if d != "__pycache__"]
            for _f in _files:
                if _f.endswith((".pyc", ".pyo")):
                    continue
                _fp = os.path.join(_root, _f)
                _arc = os.path.relpath(_fp, HERE).replace("\\", "/")
                _z.write(_fp, _arc)
    _engine_zip = base64.b64encode(_ebuf.getvalue()).decode("ascii")
embedded += "ENGINE_ZIP_B64 = \"%s\"\n" % (_engine_zip or "")
embedded += "HAS_ENGINE = %s\n" % ("True" if _has_engine else "False")
embedded_path = os.path.join(HERE, "_embedded.py")
with open(embedded_path, "w", encoding="utf-8") as f:
    f.write(embedded)
print("生成 _embedded.py 完成（含 logo + 题库）")

def _u(s):
    return json.dumps(s, ensure_ascii=True)

def write_version_file(ver, exe_name, desc, path):
    # 版本段可能带预发布后缀（如 2.6.6-beta），逐段取数字前缀，避免 int(x) 抛 ValueError
    parts = []
    for x in (ver.split(".") + ["0", "0", "0", "0"])[:4]:
        digits = "".join(ch for ch in x if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    v4 = "(%d, %d, %d, %d)" % tuple(parts)
    vstr = "%d.%d.%d.%d" % tuple(parts)
    body = f"""# UTF-8
VSVersionInfo(
  ffi=FixedFileInfo(
    filevers={v4}, prodvers={v4}, mask=0x3f, flags=0x0,
    OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)
  ),
  kids=[
    StringFileInfo([
      StringTable('080404b0', [
        StringStruct('CompanyName', {_u("生蚝网络")}),
        StringStruct('FileDescription', {_u(desc)}),
        StringStruct('FileVersion', {_u(vstr)}),
        StringStruct('InternalName', {_u(exe_name)}),
        StringStruct('LegalCopyright', {_u("Copyright (C) 2026 生蚝网络")}),
        StringStruct('OriginalFilename', {_u(exe_name + ".exe")}),
        StringStruct('ProductName', {_u("生蚝破甲")}),
        StringStruct('ProductVersion', {_u(vstr)}),
      ])
    ]),
    VarFileInfo([VarStruct('Translation', [2052, 1200])])
  ]
)
"""
    with open(path, "w", encoding="ascii") as f:
        f.write(body)
    return path

def _dir_size(path):
    total = 0
    for root, _dirs, files in os.walk(path):
        for fn in files:
            try:
                total += os.path.getsize(os.path.join(root, fn))
            except OSError:
                pass
    return total


def _pyi_common_args(vf):
    return [
        PY, "-m", "PyInstaller",
        "--noconfirm", "--windowed",
        "--icon", ICON,
        "--version-file", vf,
        "--hidden-import", "updater",
        "--hidden-import", "ui_bridge",
        "--hidden-import", "webview",
        "--collect-submodules", "webview",
        "--collect-data", "webview",
        "--collect-binaries", "webview",
        "--collect-submodules", "clr_loader",
        "--collect-submodules", "pythonnet",
        "--collect-submodules", "engine",
        "--add-data", os.path.join("engine", "templates") + os.pathsep + os.path.join("engine", "templates"),
    ]


def build_onedir(vf):
    print("打包 生蚝破甲 v%s（--onedir 供 Inno Setup 安装包使用）..." % VER)
    dist_tmp = os.path.join(HERE, "dist", "_onedir_tmp")
    out_dir = os.path.join(HERE, "dist", APP_NAME_VER + "-dir")
    if os.path.isdir(dist_tmp):
        shutil.rmtree(dist_tmp, ignore_errors=True)
    cmd = _pyi_common_args(vf) + [
        "--onedir",
        "--distpath", dist_tmp,
        "--name", "生蚝破甲",
        os.path.join(HERE, "launcher_v2.2.py"),
    ]
    print("执行:", " ".join(cmd))
    r = subprocess.run(cmd, cwd=HERE)
    if r.returncode != 0:
        sys.exit("PyInstaller --onedir 打包失败")
    built_dir = os.path.join(dist_tmp, "生蚝破甲")
    if not os.path.isfile(os.path.join(built_dir, "生蚝破甲.exe")):
        sys.exit("未找到 --onedir 打包产物: " + os.path.join(built_dir, "生蚝破甲.exe"))
    if os.path.isdir(out_dir):
        shutil.rmtree(out_dir, ignore_errors=True)
    shutil.move(built_dir, out_dir)
    shutil.rmtree(dist_tmp, ignore_errors=True)
    main_exe = os.path.join(out_dir, "生蚝破甲.exe")
    print("onedir 完成: %s (主 exe %.2f MB，目录总计 %.1f MB)" % (
        out_dir, os.path.getsize(main_exe) / 1048576, _dir_size(out_dir) / 1048576
    ))


def build_onefile(vf):
    print("打包 生蚝破甲 v%s（--onefile 供免安装单文件下载）..." % VER)
    cmd = _pyi_common_args(vf) + [
        "--onefile",
        "--name", APP_NAME_VER,
        os.path.join(HERE, "launcher_v2.2.py"),
    ]
    print("执行:", " ".join(cmd))
    r = subprocess.run(cmd, cwd=HERE)
    if r.returncode != 0:
        sys.exit("PyInstaller --onefile 打包失败")
    exe = os.path.join(HERE, "dist", APP_NAME_VER + ".exe")
    if not os.path.isfile(exe):
        sys.exit("未找到打包产物 dist/%s.exe" % APP_NAME_VER)
    print("onefile 完成: %s (%.1f MB)" % (exe, os.path.getsize(exe) / 1048576))


ap = argparse.ArgumentParser()
ap.add_argument("--onedir-only", action="store_true")
ap.add_argument("--onefile-only", action="store_true")
build_args = ap.parse_args()

vf = write_version_file(VER, "生蚝破甲", "生蚝破甲 29 端一键注入 + 云端技能库 + 线上更新 v%s" % VER, os.path.join(HERE, "_ver_v23.txt"))
try:
    if build_args.onedir_only:
        build_onedir(vf)
    elif build_args.onefile_only:
        build_onefile(vf)
    else:
        build_onedir(vf)
        build_onefile(vf)
finally:
    # 清理：无论打包成败都删除临时产物，避免失败残留 _embedded.py 被下次运行误导入
    for junk in ("build", "__pycache__", "_embedded.py"):
        p = os.path.join(HERE, junk)
        if os.path.isdir(p):
            shutil.rmtree(p, ignore_errors=True)
        elif os.path.isfile(p):
            try:
                os.remove(p)
            except OSError:
                pass
    for jf in (os.path.join(HERE, APP_NAME_VER + ".spec"), os.path.join(HERE, "生蚝破甲.spec"), vf):
        if os.path.isfile(jf):
            try:
                os.remove(jf)
            except OSError:
                pass
print("完成")
