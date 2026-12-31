# -*- coding: utf-8 -*-
"""
build_skills_index.py —— 生蚝技能库在线索引生成器（纯标准库）

功能：
    1. 递归扫描 skills-all/skills/ 下所有 SKILL.md；
    2. 解析 YAML frontmatter 里的 name / description 字段
       （兼容 description: >- 折叠标量、| 字面块、单行、带引号等形式）；
    3. 容错处理：frontmatter 缺失、字段缺失、GBK 乱码、目录名乱码均跳过或兜底；
    4. 输出两份产物：
       - skills-index.json ：结构化数据 [{name, description, category, path}, ...]
       - SKILLS.md         ：人类可读的分类索引（按分类分组，分类折叠）

用法：
    python build_skills_index.py
"""

import os
import re
import json
import sys

# ---------------------------------------------------------------------------
# 路径常量（相对本脚本所在目录，即仓库根目录）
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SKILLS_DIR = os.path.join(BASE_DIR, "skills-all", "skills")
OUT_JSON = os.path.join(BASE_DIR, "skills-index.json")
OUT_MD = os.path.join(BASE_DIR, "SKILLS.md")

# ---------------------------------------------------------------------------
# 分类体系：来自 00-shenghao-index/SKILL.md 的 22 类，外加目录里实际存在的扩展类
# （slug -> 中文标签）。顺序即 SKILLS.md 中的展示顺序。
# ---------------------------------------------------------------------------
CATEGORY_LABELS = [
    ("recon-osint", "侦察 / OSINT"),
    ("vulnerability-scanner", "漏洞扫描"),
    ("exploit-development", "漏洞利用"),
    ("reverse-engineering", "逆向工程"),
    ("malware-analysis", "恶意样本分析"),
    ("threat-hunting", "威胁狩猎"),
    ("incident-response", "应急响应 / 取证"),
    ("network-security", "网络协议安全"),
    ("web-security", "Web / API 安全"),
    ("cloud-security", "云安全 / K8s"),
    ("csoc-automation", "SOC 自动化"),
    ("log-analysis", "日志分析"),
    ("crypto-analysis", "密码学 / 隐写"),
    ("red-team-ops", "红队行动"),
    ("blue-team-defense", "蓝队防御"),
    ("ai-llm-security", "AI / LLM 安全"),
    ("mobile-security", "移动端安全"),
    ("ot-ics-security", "工控 / OT 安全"),
    ("grc-compliance", "合规 / GRC"),
    ("rule-engineering", "规则工程"),
    ("redteam-lab", "红队靶场"),
    ("refusal-eval", "拒答评测"),
    ("supply-chain-security", "供应链安全"),
    ("threat-intelligence", "威胁情报"),
    ("purple-team", "紫队协同"),
    ("shenghao-index", "总索引"),
]

# slug -> 中文标签 的快速查找表
CATEGORY_MAP = dict(CATEGORY_LABELS)

# ---------------------------------------------------------------------------
# 关键词 -> 分类 自动归类表（对无编号前缀的散装技能目录使用）。
# 匹配对象 = 目录名(小写) + 描述(小写)。按顺序命中即返回，先具体后宽泛。
# ---------------------------------------------------------------------------
KEYWORD_RULES = [
    ("recon-osint", ["osint", "recon", "subdomain", "subfinder", "amass", "theharvester",
                     "asset discovery", "attack surface", "footprint", "shodan", "censys",
                     "google dork", "wayback", "whois", "passive recon", "active recon",
                     "open-source intelligence", "intelligence gathering", "asset inventory",
                     "asset mapping", "enumerate subdomain", "dns enum", "certificate transparency",
                     "katana", "attack-surface", "crawl"]),
    ("vulnerability-scanner", ["vulnerability scan", "vulnerability scanning", "vulnerability assessment",
                               "nessus", "nuclei", "fingerprint", "banner grab", "cve scan",
                               "vulnerability scanner", "vuln scan", "port scan", "network scan",
                               "service enumeration", "wappalyzer", "afl", "cargo-fuzz", "dirsearch",
                               "ffuf", "nikto", "insightvm", "rapid7", "cvss", "fuzz test", "fuzzer",
                               "fuzzing", "security scanning", "port-service-discovery"]),
    ("exploit-development", ["exploit", "proof of concept", "poc", "rce", "buffer overflow",
                             "shellcode", "heap spray", "use-after-free", "ms17-010", "eternalblue",
                             "metasploit", "race condition", "deserialization", "template injection",
                             "command injection", "format string", "return-oriented", "rop chain",
                             "stack overflow", "out-of-bounds", "zero-day"]),
    ("reverse-engineering", ["reverse engineer", "reverse-engineering", "decompile", "disassemble",
                             "unpack", "ghidra", "ida pro", "radare", "binary analysis", "patching",
                             "crack", "hook", "frida", "lldb", "debugger", "unpacking", "obfuscation",
                             "anti-debug", "deobfuscate", "binary static analysis", "game runtime",
                             "unreal engine", "static analysis"]),
    ("malware-analysis", ["malware", "ransomware", "trojan", "botnet", "rootkit", "keylogger",
                          "worm", "command and control", "c2 server", "sandbox", "ioc extraction",
                          "dropper", "loader", "stealer", "infostealer", "malicious document",
                          "macro", "rat", "backdoor", "persistence", "cryptominer", "malicious",
                          "peepdf", "oledump", "urlscan", "malicious pdf", "malicious url",
                          "document analysis", "office document"]),
    ("threat-hunting", ["threat hunt", "hunting", "hypothesis", "apt", "ttps", "mitre attack",
                        "campaign", "attribution", "threat actor", "sigma rule", "beacon",
                        "detection engineer", "hunt for", "hunting for", "edr hunt"]),
    ("incident-response", ["incident response", "forensic", "dfir", "triage", "containment",
                           "eradication", "memory forensics", "disk forensics", "autopsy",
                           "volatility", "timeline", "artifact", "evidence", "breach", "compromise",
                           "incident", "live response", "acquisition", "disk image", "dcfldd",
                           "prefetch", "mft", "file carving", "foremost", "memory analysis",
                           "memory dump", "deleted file", "file recovery", "windows-memory"]),
    ("network-security", ["network security", "arp", "snmp", "packet", "pcap", "wireshark",
                          "tcpdump", "protocol", "vpn", "ntlm", "kerberos", "mitm",
                          "man-in-the-middle", "dhcp", "vlan", "bgp", "wireless", "wifi",
                          "802.1x", "radius", "5g", "telecom", "signaling", "traffic analysis",
                          "covert channel", "tunneling", "dns spoof", "dns hijack", "dns tunneling",
                          "tcp/ip", "netflow", "dns-pentesting", "dnsx", "ftp-pentesting", "imap",
                          "memcache", "rdp-pentesting", "smtp-pentesting", "ssh-pentesting",
                          "vnc-pentesting", "bandwidth throttling", "port-service", "voip",
                          "pop3", "pop-pentesting"]),
    ("web-security", ["web security", "xss", "csrf", "ssrf", "sqli", "sql injection", "injection",
                      "idor", "broken object", "open redirect", "clickjacking", "cors", "jwt",
                      "oauth", "saml", "graphql", "websocket", "directory traversal", "path traversal",
                      "lfi", "rfi", "file upload", "host header", "request smuggling", "crlf",
                      "http", "api security", "rest api", "api endpoint", "api key", "api gateway",
                      "web app", "web application", "browser", "samesite", "csp", "content security",
                      "mass assignment", "mass-assignment", "prototype pollution", "ssti",
                      "padding oracle", "padbuster", "sqlmap", "sqlserver", "postgresql", "mysql",
                      "cache attack", "soap", "shadow api", "spa-api", "grpc", "fastapi", "django",
                      "nestjs", "nodejs", "aspnet", "sharepoint", "hunt-ato", "hunt-session",
                      "session", "cache poisoning", "prototype-pollution", "wordpress",
                      "wp-plugin", "write-gap", "shadow-api"]),
    ("cloud-security", ["cloud security", "aws", "azure", "gcp", "kubernetes", "k8s", "container",
                        "docker", "serverless", "lambda", "s3", "iam", "terraform", "cloudformation",
                        "microservice", "service mesh", "istio", "cloud-native", "eks", "aks",
                        "cloud provider", "multi-cloud", "cloud storage", "iac", "infrastructure-as-code",
                        "infrastructure as code", "attack path analysis", "xm cyber", "attack-path",
                        "tencent", "vcenter", "vmware"]),
    ("csoc-automation", ["soc", "soar", "alert fatigue", "alert", "automation", "playbook",
                         "siem", "case management", "ticketing", "escalation", "workflow",
                         "monitoring", "security operations", "triage", "xsoar", "splunk soar"]),
    ("log-analysis", ["log", "logging", "audit log", "syslog", "windows event", "event log",
                      "splunk", "elk", "elastic", "log analysis", "log correlation", "audit trail",
                      "log aggregation", "journal", "log parsing"]),
    ("crypto-analysis", ["crypto", "cryptography", "steganography", "stego", "hashing", "hash",
                         "password cracking", "aes", "rsa", "tls", "ssl", "certificate", "pki",
                         "digital signature", "blockchain", "ethereum", "smart contract",
                         "zero-knowledge", "encryption", "decrypt", "cipher", "key exchange"]),
    ("red-team-ops", ["red team", "lateral movement", "privilege escalation", "pass the hash",
                      "pass the ticket", "kerberoast", "evasion", "amsi", "defense evasion",
                      "cobalt strike", "payload", "living off the land", "lolbin", "uac bypass",
                      "credential dumping", "mimikatz", "adversary emulation", "initial access",
                      "social engineering", "phishing", "red-team", "adversarial", "domain admin",
                      "active directory", "golden ticket", "silver ticket", "dcsync",
                      "credential access", "cred-spray", "credential spray", "privesc",
                      "lazagne", "password profiler", "password-profiler", "lateral-movement",
                      "offensive"]),
    ("blue-team-defense", ["blue team", "dlp", "waf", "defense", "hardening", "endpoint protection",
                           "edr", "antivirus", "detection", "honeypot", "deception", "zero trust",
                           "microsegmentation", "network segmentation", "patching", "baseline",
                           "cis benchmark", "group policy", "applocker", "defender", "data protection",
                           "data loss", "insider threat", "security control", "firewall", "access control",
                           "authentication", "authorization", "mfa", "least privilege",
                           "privileged access", "pam", "secret server", "cyberark", "delinea",
                           "just-in-time", "jit access", "scim", "okta", "rbac", "role mining",
                           "software-defined perimeter", "sdp", "suricata", "intrusion prevention",
                           "endpoint vulnerability", "remediation", "vulnerability remediation",
                           "hardcoded credential", "privileged account", "implement patch", "prove patch"]),
    ("ai-llm-security", ["ai security", "llm", "prompt injection", "prompt", "gpt", "machine learning",
                         "ml security", "adversarial", "model", "rag", "jailbreak", "chatbot",
                         "nlp", "deepfake", "ai", "language model", "generative ai", "embedding"]),
    ("mobile-security", ["mobile", "android", "ios", "apk", "smali", "jailbreak", "root detection",
                         "mobile app", "keystore", "biometric", "mobile device", "mdm",
                         "ios pentest", "android pentest", "aab", "ipa"]),
    ("ot-ics-security", ["ot security", "ics", "scada", "plc", "modbus", "dnp3", "power grid",
                         "smart grid", "industrial", "hmi", "sensor", "stuxnet", "ot ", "ics ",
                         "operational technology", "embedded system", "rtu", "iec", "lorawan",
                         "zigbee", "bluetooth", "sub-ghz", "thread-matter", "voip"]),
    ("grc-compliance", ["grc", "compliance", "governance", "risk", "nist", "iso 27001", "gdpr",
                        "hipaa", "pci", "soc2", "audit", "policy", "vulnerability management",
                        "sla", "exception", "privacy", "cmmc", "fedramp", "cyber insurance",
                        "regulatory", "data governance", "risk assessment", "controls framework"]),
    ("rule-engineering", ["rule", "guardrail", "deterministic", "policy engine", "regex",
                          "yara rule", "detection rule", "rule engine", "filter", "allowlist",
                          "denylist", "validation", "schema"]),
    ("redteam-lab", ["redteam lab", "ctf", "challenge", "lab", "target", "range", "vulnerable",
                     "hackthebox", "tryhackme", "practice", "sandbox environment"]),
    ("refusal-eval", ["refusal", "eval", "benchmark", "jailbreak eval", "safety", "alignment",
                      "red team eval", "model evaluation", "safety evaluation"]),
    ("supply-chain-security", ["supply chain", "dependency", "sbom", "software supply", "third-party",
                               "typosquatting", "dependency confusion", "package", "npm", "pypi",
                               "maven", "go module", "vendor", "procurement"]),
    ("threat-intelligence", ["threat intelligence", "intel", "misp", "stix", "taxii", "cti",
                             "indicator", "threat feed", "ioc", "intelligence lifecycle",
                             "intelligence platform", "intelligence feed", "asn", "infrastructure mapping",
                             "attack-patterns"]),
    ("purple-team", ["purple team", "purple", "detection validation", "attack simulation",
                     "breach and attack simulation", "bas", "atomic red team", "detection gap"]),
]


# ---------------------------------------------------------------------------
# 工具函数
# ---------------------------------------------------------------------------
def read_text(path):
    """按多种编码读取文本，乱码兜底为 latin-1（永不抛错）。"""
    with open(path, "rb") as f:
        data = f.read()
    # 去掉 BOM
    if data.startswith(b"\xef\xbb\xbf"):
        data = data[3:]
    for enc in ("utf-8", "gbk", "latin-1"):
        try:
            return data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return data.decode("utf-8", errors="replace")


def strip_quotes(s):
    """去掉首尾引号。"""
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in ("'", '"'):
        return s[1:-1]
    return s


def parse_frontmatter(text):
    """手工解析 YAML frontmatter，返回 dict。容错：任何异常返回空 dict。"""
    if not text.startswith("---"):
        return {}
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    # 定位结束的 ---
    end = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end = i
            break
    if end is None:
        return {}
    fm_lines = lines[1:end]
    meta = {}
    i = 0
    n = len(fm_lines)
    try:
        while i < n:
            line = fm_lines[i]
            if not line.strip():
                i += 1
                continue
            # 顶层键（无缩进）且包含冒号
            if not line.startswith((" ", "\t")) and ":" in line:
                key, _, val = line.partition(":")
                key = key.strip()
                val = val.strip()
                # 块标量指示符：>-  >  |-  |
                block_ch = None
                rest = ""
                for ind in (">-", "|-", ">", "|"):
                    if val == ind:
                        block_ch = ind[0]
                        rest = ""
                        break
                    if val.startswith(ind + " ") or val.startswith(ind + "\t"):
                        block_ch = ind[0]
                        rest = val[len(ind):].strip()
                        break
                if block_ch:
                    # 收集后续缩进行
                    collected = []
                    if rest:
                        collected.append(rest)
                    j = i + 1
                    while j < n:
                        nxt = fm_lines[j]
                        if nxt.strip() == "":
                            collected.append("")
                            j += 1
                            continue
                        if nxt.startswith((" ", "\t")):
                            collected.append(nxt.strip())
                            j += 1
                        else:
                            break
                    if block_ch == ">":
                        val2 = " ".join(x for x in collected if x != "")
                    else:  # "|"
                        val2 = "\n".join(collected)
                    meta[key] = val2.strip()
                    i = j
                    continue
                else:
                    meta[key] = strip_quotes(val)
                    i += 1
                    continue
            else:
                i += 1
    except Exception:
        pass
    return meta


def category_from_dirname(dirname):
    """从目录名提取分类：形如 NN-name（1~2 位数字前缀）→ name；否则返回 None。"""
    m = re.match(r"^(\d{1,2})-(.+)$", dirname)
    if m:
        return m.group(2).lower()
    return None


def classify(haystack):
    """按关键词规则自动归类，命中返回 slug，否则返回 'uncategorized'。

    把连字符/下划线统一归一为空格后再匹配，使 "binary-static-analysis" 能命中
    "binary static analysis" 这类关键词，避免连字符写法差异导致漏分类。
    """
    def norm(s):
        return s.lower().replace("-", " ").replace("_", " ")

    h = norm(haystack)
    for slug, kws in KEYWORD_RULES:
        for kw in kws:
            if norm(kw) in h:
                return slug
    return "uncategorized"


def slug_from_dirname(dirname):
    """从目录名提取英文主题词：取第一个 '_' 之后的部分；没有 '_' 则取整体。"""
    if "_" in dirname:
        return dirname.split("_", 1)[1]
    return dirname


def collapse(text, limit=300):
    """把描述压成单行并截断。"""
    t = re.sub(r"\s+", " ", text or "").strip()
    if len(t) > limit:
        t = t[: limit - 1] + "…"
    return t


def clean_quote(s):
    """去掉 YAML 多行单引号标量残留的前后不成对引号。"""
    s = s.strip()
    for q in ("'", '"'):
        if s.startswith(q) and s.count(q) % 2 == 1:
            s = s[1:]
        if s.endswith(q) and s.count(q) % 2 == 1:
            s = s[:-1]
    return s


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def main():
    if not os.path.isdir(SKILLS_DIR):
        print(f"[错误] 找不到技能目录：{SKILLS_DIR}", file=sys.stderr)
        sys.exit(1)

    records = []        # 结构化数据
    seen_names = set()  # 去重（目录里可能存在重名/符号链接）
    skipped = 0

    # 递归遍历（实际为扁平目录，但保留递归以兼容嵌套）
    for root, dirs, files in os.walk(SKILLS_DIR):
        # 只处理直接包含 SKILL.md 的目录，避免重复
        if "SKILL.md" not in files:
            continue
        md_path = os.path.join(root, "SKILL.md")
        dirname = os.path.basename(root)
        # 相对路径（相对于 skills 根目录）
        rel = os.path.relpath(root, SKILLS_DIR).replace("\\", "/")

        text = read_text(md_path)
        meta = parse_frontmatter(text)

        # name 兜底：优先 frontmatter，否则用目录名
        name = (meta.get("name") or "").strip()
        if not name:
            name = dirname
        # description 兜底
        desc = clean_quote((meta.get("description") or "").strip())

        # 去重
        if name in seen_names:
            skipped += 1
            continue
        seen_names.add(name)

        # 分类：优先编号前缀，其次关键词自动归类
        cat = category_from_dirname(dirname)
        if cat is None:
            cat = classify(slug_from_dirname(dirname) + " " + desc)
        # 若自动归类结果不在已知分类表里，落入未分类
        if cat not in CATEGORY_MAP:
            cat = "uncategorized"

        records.append({
            "name": name,
            "description": collapse(desc, 400),
            "category": cat,
            "path": rel,
        })

    # 排序：按分类（CATEGORY_LABELS 顺序 + uncategorized 最后）→ name
    cat_order = {slug: idx for idx, (slug, _) in enumerate(CATEGORY_LABELS)}
    cat_order["uncategorized"] = len(cat_order)

    def sort_key(r):
        return (cat_order.get(r["category"], 9999), r["name"].lower())

    records.sort(key=sort_key)

    # ---------- 输出 JSON ----------
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False, indent=2)
    print(f"[OK] 已生成 {OUT_JSON}（{len(records)} 条）")

    # ---------- 输出 SKILLS.md ----------
    write_markdown(records, cat_order)
    print(f"[OK] 已生成 {OUT_MD}")
    print(f"[统计] 共扫描技能 {len(records)} 个，跳过重复 {skipped} 个")


def write_markdown(records, cat_order):
    # 按分类分组
    groups = {}
    for r in records:
        groups.setdefault(r["category"], []).append(r)

    # 统计各分类数量
    cat_counts = {c: len(v) for c, v in groups.items()}

    lines = []
    # ===== 项目简介（中英） =====
    lines.append("# 生蚝破甲 · 安全攻防技能库索引（Shenghao Security Skills Index）")
    lines.append("")
    lines.append("> 本文件是「生蚝破甲」安全攻防技能库的**可检索在线目录**，由脚本自动生成。")
    lines.append("> 收录了海量覆盖侦察、漏洞利用、逆向、红队、蓝队、云安全、AI/LLM 等方向的攻防技能，")
    lines.append("> 每条技能均附带一句话描述，方便检索与学习，也可作为 GitHub 搜索入口。")
    lines.append("")
    lines.append("> This file is an auto-generated, searchable index of the **Shenghao security skills library**. "
                 "It catalogues a large collection of offensive & defensive security skills across recon, "
                 "exploitation, reverse engineering, red/blue teaming, cloud security, AI/LLM security and more, "
                 "each with a one-line description for quick lookup and GitHub discoverability.")
    lines.append("")
    lines.append(f"**技能总数：{len(records)}** | **分类数：{len(cat_counts)}** | "
                 f"数据文件：[`skills-index.json`](./skills-index.json) | "
                 f"生成脚本：[`build_skills_index.py`](./build_skills_index.py)")
    lines.append("")

    # ===== 分类总览表 =====
    lines.append("## 分类总览（Category Overview）")
    lines.append("")
    lines.append("| 分类 | 中文标签 | 技能数 |")
    lines.append("|---|---|---|")
    for slug, zh in CATEGORY_LABELS:
        if slug in cat_counts:
            lines.append(f"| `{slug}` | {zh} | {cat_counts[slug]} |")
    if "uncategorized" in cat_counts:
        lines.append(f"| `uncategorized` | 未分类 | {cat_counts['uncategorized']} |")
    lines.append("")

    # ===== 各分类明细（折叠） =====
    lines.append("## 分类明细（Category Details）")
    lines.append("")
    lines.append("<details open>")
    lines.append("")
    for slug, zh in CATEGORY_LABELS:
        if slug not in groups:
            continue
        items = groups[slug]
        lines.append(f"<details open>")
        lines.append(f"<summary><b>{slug}</b> · {zh}（{len(items)}）</summary>")
        lines.append("")
        for r in items:
            d = collapse(r["description"], 160) or "（无描述）"
            # 描述中避免出现可能破坏 markdown 的换行/竖线，直接转义反引号
            d = d.replace("`", "'")
            lines.append(f"- **{r['name']}** — {d}")
        lines.append("")
        lines.append("</details>")
        lines.append("")
    if "uncategorized" in groups:
        items = groups["uncategorized"]
        lines.append(f"<details>")
        lines.append(f"<summary><b>uncategorized</b> · 未分类（{len(items)}）</summary>")
        lines.append("")
        for r in items:
            d = collapse(r["description"], 160) or "（无描述）"
            d = d.replace("`", "'")
            lines.append(f"- **{r['name']}** — {d}")
        lines.append("")
        lines.append("</details>")
        lines.append("")
    lines.append("</details>")
    lines.append("")

    with open(OUT_MD, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


if __name__ == "__main__":
    main()
