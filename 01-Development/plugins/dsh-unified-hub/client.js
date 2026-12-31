/**
 * dsh-unified-hub — Browser half (pure JS, no build step).
 *
 * Fusion strategy:
 * 1. Registers ONE entry in `sidebar.panellist` (id `dsh-unified-hub`, label `统一中枢`)
 *    and ONE keyed entry in `main` (key `dsh-unified-hub`).
 * 2. Wraps the shared `ctx.slots.register` method (service singleton) so every other
 *    sidebar plugin that registers its own `sidebar.panellist` row and keyed `main` page
 *    has those two registrations intercepted:
 *      - `sidebar.panellist` rows of merged plugins are suppressed (only 1 icon remains).
 *      - keyed `main` components are captured into the hub registry (and removed from root).
 *    Other slots (`plugins.tab`, `settings.section`, `shell.overlay`, `conversation.*`) pass through.
 * 3. Sweeps any pre-existing slot entries for merged ids via SlotCore's own entry-removal
 *    sequence (markDirty + releaseEntry), so load order cannot produce duplicate sidebar icons.
 * 4. Renders captured components inside a tabbed workspace, keeping visited tabs mounted
 *    (CSS visibility toggle) to preserve scroll, filters and live data subscriptions.
 */
window.__ModuleLoader__.load({
  id: "dsh-unified-hub",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");
    var h = React.createElement;

    var HUB_ID = "dsh-unified-hub";
    var API = "/dsh-unified-hub";

    var MODULE_DEFS = [
      { id: "dsh-purge-console", label: "破甲", sub: "清洗 · 策略 · 红队", color: "#6366f1", icon: "🛡" },
      { id: "dsh-forge-console", label: "熔炉", sub: "提示词 · 自学习 · 资产库", color: "#f59e0b", icon: "🔥" },
      { id: "dsh-hermes-hub", label: "模块中枢", sub: "Hermes · Codex", color: "#10b981", icon: "🧩" },
      { id: "dsh-clashboard", label: "Clash 控制台", sub: "节点 · 规则 · 连接", color: "#3b82f6", icon: "🌐" },
      { id: "archive-viewer", label: "归档", sub: "归档会话 · 恢复", color: "#64748b", icon: "🗂" },
      { id: "dsh-market", label: "市场", sub: "插件市场 · 管理", color: "#ec4899", icon: "🛒" },
    ];

    var MERGED_IDS = {};
    MODULE_DEFS.forEach(function (m) { MERGED_IDS[m.id] = true; });

    /* ------------------------------------------------ shared hub registry */

    var registry = {
      version: 0,
      mainPanels: Object.create(null),
      sidebarIcons: Object.create(null),
      sidebarMeta: Object.create(null),
      listeners: [],
      subscribe: function (fn) {
        this.listeners.push(fn);
        var self = this;
        return function () {
          self.listeners = self.listeners.filter(function (f) { return f !== fn; });
        };
      },
      emit: function () {
        this.version++;
        this.listeners.slice().forEach(function (fn) {
          try { fn(); } catch (_) {}
        });
      },
    };

    /*
     * Cordis wraps every service instance (`SlotRegistry`) in a traceable Proxy on
     * each access (`ctx.slots`). A `slots.register = fn` assignment lands on a
     * per-use shadow object, NOT on the real SlotRegistry instance, so other
     * plugins keep calling the prototype method. The stable target is reachable
     * through `Symbol.for("cordis.original")`, which Cordis returns from its proxy
     * get trap. We also fall back to the raw object for plain (non-Cordis) tests.
     */
    var CORDIS_ORIGINAL = (typeof Symbol !== "undefined" && typeof Symbol.for === "function")
      ? Symbol.for("cordis.original")
      : null;

    function unwrapService(service) {
      if (service && CORDIS_ORIGINAL && service[CORDIS_ORIGINAL]) return service[CORDIS_ORIGINAL];
      return service;
    }

    function installSlotInterceptor(slotsService) {
      var target = unwrapService(slotsService);
      if (!target || typeof target.register !== "function") return false;
      if (target.register.__dshUnifiedHubWrapped) return true;

      var original = target.register;
      target.__dshUnifiedHubOriginalRegister = original;

      var wrapped = function (options, component) {
        if (!options || typeof options !== "object") {
          return original.apply(this, arguments);
        }
        try {
          if (options.name === "sidebar.panellist" && options.id && MERGED_IDS[options.id] && options.id !== HUB_ID) {
            registry.sidebarIcons[options.id] = component;
            registry.sidebarMeta[options.id] = options;
            registry.emit();
            return function () {
              if (registry.sidebarIcons[options.id] === component) {
                delete registry.sidebarIcons[options.id];
                registry.emit();
              }
            };
          }
          if (options.name === "main" && options.key && MERGED_IDS[options.key] && options.key !== HUB_ID) {
            var captured = { component: component, inject: options.inject, options: options };
            registry.mainPanels[options.key] = captured;
            registry.emit();
            return function () {
              if (registry.mainPanels[options.key] === captured) {
                delete registry.mainPanels[options.key];
                registry.emit();
              }
            };
          }
        } catch (_) {
          /* never block native slot registration on unexpected metadata */
        }
        return original.apply(this, arguments);
      };
      wrapped.__dshUnifiedHubWrapped = true;
      target.register = wrapped;
      return true;
    }

    function removeCoreEntry(core, slotName, entry) {
      var rec = core.records.get(slotName);
      if (!rec || !rec.entries || rec.entries.indexOf(entry) < 0) return;
      rec.entries = rec.entries.filter(function (e) { return e !== entry; });
      core.markDirty(slotName, rec);
      core.releaseEntry(entry);
    }

    function sweepExisting(slotsService) {
      var target = unwrapService(slotsService);
      var core = target && target._core;
      if (!core) return;
      try {
        var sbEntries = (core.entries("sidebar.panellist") || []).slice();
        sbEntries.forEach(function (entry) {
          var id = entry && entry.options && entry.options.id;
          if (id && MERGED_IDS[id] && entry.registrant !== HUB_ID) {
            if (entry.component) registry.sidebarIcons[id] = entry.component;
            registry.sidebarMeta[id] = entry.options;
            removeCoreEntry(core, "sidebar.panellist", entry);
            registry.emit();
          }
        });
        var mainEntries = (core.entries("main") || []).slice();
        mainEntries.forEach(function (entry) {
          var key = entry && entry.options && entry.options.key;
          if (key && MERGED_IDS[key] && entry.registrant !== HUB_ID) {
            registry.mainPanels[key] = {
              component: entry.component,
              inject: entry.inject,
              options: entry.options,
            };
            removeCoreEntry(core, "main", entry);
            registry.emit();
          }
        });
      } catch (err) {
        try { console.warn("[dsh-unified-hub] slot sweep skipped:", err); } catch (_) {}
      }
    }

    /* ------------------------------------------------ styles */

    var STYLE_ID = "dsh-unified-hub-styles";
    var CSS = [
      ".duh-root{box-sizing:border-box;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-text-primary,#1f2328);font-family:var(--dsw-font-sans,'Segoe UI','Microsoft YaHei',system-ui,sans-serif)}",
      ".duh-top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 22px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.16));flex-shrink:0}",
      ".duh-title{display:flex;align-items:center;gap:10px;font-size:17px;font-weight:650;letter-spacing:.2px}",
      ".duh-pill{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:500;padding:3px 9px;border-radius:999px;background:rgba(99,102,241,.12);color:#6366f1}",
      ".duh-dot{width:7px;height:7px;border-radius:50%;display:inline-block}",
      ".duh-btn{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-alias-bg-elevated,transparent);color:inherit;border-radius:7px;padding:5px 12px;font-size:12px;cursor:pointer;transition:background .15s}",
      ".duh-btn:hover{filter:brightness(1.06)}",
      ".duh-btn-primary{background:#4f46e5;border-color:#4f46e5;color:#fff}",
      ".duh-btn-danger{color:#dc2626;border-color:rgba(220,38,38,.3)}",
      ".duh-btn:disabled{opacity:.5;cursor:not-allowed}",
      ".duh-tabs{display:flex;align-items:center;gap:4px;padding:8px 20px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.14));overflow-x:auto;flex-shrink:0;scrollbar-width:thin}",
      ".duh-tab{display:flex;align-items:center;gap:7px;padding:9px 14px;border:none;background:transparent;color:inherit;font-size:13px;cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap;opacity:.78}",
      ".duh-tab:hover{opacity:1}",
      ".duh-tab-active{opacity:1;border-bottom-color:#4f46e5;font-weight:600;color:var(--dsw-alias-text-primary,inherit)}",
      ".duh-tab-badge{font-size:10px;padding:1px 6px;border-radius:6px;background:rgba(127,127,127,.14)}",
      ".duh-body{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}",
      ".duh-page{flex:1;min-height:0;height:100%;overflow:auto;padding:18px 22px}",
      ".duh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin-top:12px}",
      ".duh-card{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2));border-radius:12px;padding:15px 16px;background:var(--dsw-alias-bg-elevated,rgba(127,127,127,.03));cursor:pointer;transition:transform .12s,box-shadow .12s}",
      ".duh-card:hover{box-shadow:0 4px 18px rgba(0,0,0,.06);transform:translateY(-1px)}",
      ".duh-muted{color:var(--dsw-alias-text-secondary,#6b7280);font-size:12px}",
      ".duh-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-bottom:1px solid rgba(127,127,127,.1)}",
      ".duh-banner{padding:10px 14px;border-radius:9px;font-size:13px;margin-bottom:12px;background:rgba(239,68,68,.1);color:#dc2626}",
      ".duh-input{box-sizing:border-box;padding:7px 11px;border-radius:8px;border:1px solid rgba(127,127,127,.3);background:transparent;color:inherit;font-size:13px}",
    ].join("\n");

    function installStyles() {
      if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
      var el = document.createElement("style");
      el.id = STYLE_ID;
      el.textContent = CSS;
      document.head.appendChild(el);
    }

    /* ------------------------------------------------ ErrorBoundary */

    var BoundaryImpl = class extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }
      static getDerivedStateFromError(err) {
        return { error: err };
      }
      componentDidCatch(err) {
        try { console.error("[dsh-unified-hub] panel render error", err); } catch (_) {}
      }
      render() {
        if (this.state.error) {
          return h("div", { className: "duh-page" },
            h("div", { className: "duh-banner" }, "子模块面板渲染异常：" + String(this.state.error && this.state.error.message || this.state.error)),
            h("button", { className: "duh-btn", onClick: this.reset.bind(this) }, "重试加载此模块"),
          );
        }
        return this.props.children;
      }
      reset() {
        this.setState({ error: null });
        if (typeof this.props.onReset === "function") this.props.onReset();
      }
    };
    function PanelBoundary(props) { return h(BoundaryImpl, props); }

    /* ------------------------------------------------ Overview Tab */

    function OverviewTab(props) {
      var _st = React.useState(null), data = _st[0], setData = _st[1];
      var _busy = React.useState(false), busy = _busy[0], setBusy = _busy[1];
      var _err = React.useState(null), err = _err[0], setErr = _err[1];

      var load = React.useCallback(function () {
        setBusy(true);
        setErr(null);
        fetch(API + "/api/overview", { cache: "no-store" })
          .then(function (r) { return r.json(); })
          .then(function (j) { setData(j); })
          .catch(function (e) { setErr(String(e && e.message || e)); })
          .then(function () { setBusy(false); });
      }, []);

      React.useEffect(function () {
        load();
        var timer = setInterval(load, 20000);
        return function () { clearInterval(timer); };
      }, [load]);

      var okCount = data && data.summary ? data.summary.okCount : null;
      return h("div", { className: "duh-page" },
        h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 } },
          h("div", null,
            h("div", { style: { fontSize: 16, fontWeight: 600 } }, "左栏插件融合总览"),
            h("div", { className: "duh-muted", style: { marginTop: 4 } },
              "原左栏 6 个独立入口已合并为当前 1 个「统一中枢」；点击卡片直接进入对应模块，状态保持不丢失。"),
          ),
          h("div", { style: { display: "flex", gap: 8, alignItems: "center" } },
            data && data.summary ? h("span", { className: "duh-pill" }, okCount + " / " + data.summary.total + " 后端在线") : null,
            h("button", { className: "duh-btn", disabled: busy, onClick: load }, busy ? "检测中…" : "重新检测"),
          ),
        ),
        err ? h("div", { className: "duh-banner", style: { marginTop: 12 } }, "总览接口暂不可用：" + err + "（各子模块独立页仍可正常使用）") : null,
        h("div", { className: "duh-grid" },
          MODULE_DEFS.map(function (m) {
            var probe = data && data.modules ? data.modules[({ "dsh-purge-console": "purge", "dsh-forge-console": "forge", "dsh-hermes-hub": "hermes", "dsh-clashboard": "clash", "archive-viewer": "archive", "dsh-market": "market" })[m.id]] : null;
            var captured = Boolean(registry.mainPanels[m.id]);
            var statusText = !data ? "待检测" : (probe && probe.ok ? probe.latencyMs + " ms" : (probe && probe.status ? "后端离线 (HTTP " + probe.status + ")" : "后端离线"));
            var dotColor = !data ? "#9ca3af" : (probe && probe.ok ? "#16a34a" : "#dc2626");
            var panelText = captured ? "✓ 已融合" : "※ 该模块后端未在本 profile 启用";
            return h("div", { key: m.id, className: "duh-card", onClick: function () { props.onSelect(m.id); } },
              h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between" } },
                h("div", { style: { display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 14 } },
                  h("span", { style: { fontSize: 18 } }, m.icon), m.label),
                h("span", { className: "duh-muted", style: { display: "inline-flex", alignItems: "center", gap: 5 } },
                  h("span", { className: "duh-dot", style: { background: dotColor } }),
                  statusText),
              ),
              h("div", { className: "duh-muted", style: { marginTop: 8 } }, m.sub),
              h("div", { className: "duh-muted", style: { marginTop: 10, fontSize: 11, display: "flex", justifyContent: "space-between" } },
                h("span", null, panelText),
                h("span", null, "进入 →"),
              ),
            );
          }),
        ),
        h("div", { className: "duh-muted", style: { marginTop: 18, fontSize: 12, lineHeight: 1.7 } },
          "内置额外页签：「会话管理」整合 session-cleaner 能力（列表 + 删除），「联动工具」直达输入框提示词增强与工作流视图。",
        ),
      );
    }

    /* ------------------------------------------------ Sessions Tab */

    function normalizeSessionItems(body) {
      var items = (body && body.result && body.result.value && body.result.value.items) ||
        (body && body.value && body.value.items) || [];
      var out = [];
      items.forEach(function (it) {
        if (!it || it.blank || it.origin === "subagent") return;
        var title = it.projections && it.projections.values && it.projections.values.title;
        out.push({
          id: String(it.sessionId || ""),
          title: typeof title === "string" && title ? title : String(it.sessionId || "未命名会话").slice(0, 12) + "…",
          running: it.running === true,
        });
      });
      return out.filter(function (s) { return s.id; });
    }

    function SessionsTab() {
      var _list = React.useState(null), list = _list[0], setList = _list[1];
      var _busy = React.useState(false), busy = _busy[0], setBusy = _busy[1];
      var _err = React.useState(null), err = _err[0], setErr = _err[1];
      var _q = React.useState(""), q = _q[0], setQ = _q[1];

      var load = React.useCallback(function () {
        setBusy(true);
        setErr(null);
        fetch(API + "/api/sessions/list", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
          .then(function (r) { return r.json(); })
          .then(function (body) {
            if (body && body.error && !body.result && !body.value) throw new Error(body.error.message || JSON.stringify(body.error));
            setList(normalizeSessionItems(body));
          })
          .catch(function (e) { setErr(String(e && e.message || e)); })
          .then(function () { setBusy(false); });
      }, []);

      React.useEffect(function () { load(); }, [load]);

      function del(item) {
        if (!window.confirm('确定删除会话「' + item.title + '」吗？\n将从运行库与磁盘移除该会话（与 session-cleaner 相同）。')) return;
        setBusy(true);
        fetch(API + "/api/sessions/delete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId: item.id }),
        })
          .then(function (r) { return r.json(); })
          .then(function (body) {
            if (!body || body.ok === false) throw new Error((body && body.error && body.error.message) || "删除失败");
            setList(function (prev) { return (prev || []).filter(function (x) { return x.id !== item.id; }); });
          })
          .catch(function (e) { setErr(String(e && e.message || e)); })
          .then(function () { setBusy(false); });
      }

      var shown = (list || []).filter(function (it) { return !q || it.title.toLowerCase().indexOf(q.toLowerCase()) >= 0; });

      return h("div", { className: "duh-page" },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, gap: 10, flexWrap: "wrap" } },
          h("div", null,
            h("div", { style: { fontWeight: 600, fontSize: 16 } }, "会话清理（内置整合 session-cleaner）"),
            h("div", { className: "duh-muted" }, list ? "共 " + list.length + " 个可见会话，显示 " + shown.length + " 个" : "通过 Host 官方 session.list 读取，不触碰任何凭据文件"),
          ),
          h("div", { style: { display: "flex", gap: 8 } },
            h("input", { className: "duh-input", placeholder: "搜索会话标题…", value: q, onChange: function (e) { setQ(e.target.value); } }),
            h("button", { className: "duh-btn", disabled: busy, onClick: load }, busy ? "处理中…" : "刷新"),
          ),
        ),
        err ? h("div", { className: "duh-banner" }, err) : null,
        h("div", { style: { border: "1px solid rgba(127,127,127,.2)", borderRadius: 10, overflow: "hidden" } },
          list === null ? h("div", { style: { padding: 20 }, className: "duh-muted" }, "正在加载会话列表…") :
          shown.length === 0 ? h("div", { style: { padding: 20 }, className: "duh-muted" }, "没有匹配的会话") :
          shown.map(function (it) {
            return h("div", { className: "duh-row", key: it.id },
              h("div", { style: { minWidth: 0, flex: 1 } },
                h("div", { style: { fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, it.title),
                h("div", { className: "duh-muted", style: { fontSize: 11, marginTop: 2 } }, it.id + (it.running ? " · 运行中" : "")),
              ),
              h("button", { className: "duh-btn duh-btn-danger", disabled: busy || it.running, title: it.running ? "会话运行中不可删除" : "删除此会话", onClick: function () { del(it); } }, "删除"),
            );
          }),
        ),
      );
    }

    /* ------------------------------------------------ Tools Tab */

    function ToolsTab(props) {
      var _rust = React.useState(false), isRustShell = _rust[0], setIsRustShell = _rust[1];
      React.useEffect(function () {
        fetch("/__desktop/status", { cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) { if (j && j.shell === "rust") setIsRustShell(true); })
          .catch(function () {});
      }, []);

      function backToChat() { props.goConversation(); }

      return h("div", { className: "duh-page" },
        h("div", { style: { fontSize: 16, fontWeight: 600, marginBottom: 6 } }, "联动工具与非侧栏插件"),
        h("div", { className: "duh-muted", style: { marginBottom: 14 } }, "以下能力原本就不在左栏占独立图标，已集中到此处快速直达："),
        h("div", { style: { display: "grid", gap: 10 } },
          [
            { title: "提示词增强（dsh-plugin-prompt-enhance）", desc: "输入框右侧「提示词增强」按钮一键改写草稿、支持撤销。点击下方返回对话输入框使用。" },
            { title: "工作流视图（dsh-workflow-lite / dsh-jailbreak-workflow）", desc: "对话视图内的可视化工作流编排（React Flow）。进入会话后在对话视图切换标签使用。" },
            { title: "WorkBuddy 模型渠道接入", desc: "dsh-workbuddy-connect-fixed 为后台模型渠道插件，无左栏 UI，持续在 Host 后台生效。" },
          ].map(function (card, idx) {
            return h("div", { key: idx, style: { border: "1px solid rgba(127,127,127,.2)", borderRadius: 10, padding: "13px 15px" } },
              h("div", { style: { fontWeight: 600, fontSize: 13 } }, card.title),
              h("div", { className: "duh-muted", style: { margin: "6px 0 10px" } }, card.desc),
              h("button", { className: "duh-btn", onClick: backToChat }, "返回对话使用 →"),
            );
          }),
        ),
        isRustShell ? h("div", { style: { marginTop: 18 } },
          h("a", { href: "/__desktop/shell", target: "_blank", rel: "noreferrer", className: "duh-btn", style: { display: "inline-block", textDecoration: "none" } }, "打开 Rust 桌面壳原生控制台 ↗"),
        ) : null,
      );
    }

    /* ------------------------------------------------ Hub Root */

    function HubIcon(props) {
      var size = (props && props.size) || 18;
      return h("svg", { width: size, height: size, viewBox: "0 0 20 20", fill: "none", "aria-hidden": "true" },
        h("rect", { x: 2.5, y: 2.5, width: 15, height: 15, rx: 4.2, stroke: "currentColor", strokeWidth: 1.4, fill: props && props.active ? "currentColor" : "none", fillOpacity: 0.12 }),
        h("rect", { x: 5.6, y: 5.6, width: 3.6, height: 3.6, rx: 1, fill: "currentColor" }),
        h("rect", { x: 10.8, y: 5.6, width: 3.6, height: 3.6, rx: 1, fill: "currentColor", opacity: 0.65 }),
        h("rect", { x: 5.6, y: 10.8, width: 3.6, height: 3.6, rx: 1, fill: "currentColor", opacity: 0.65 }),
        h("rect", { x: 10.8, y: 10.8, width: 3.6, height: 3.6, rx: 1, fill: "currentColor" }),
      );
    }

    function UnifiedHubRoot(props) {
      var _tick = React.useState(0), forceTick = _tick[1];
      var _active = React.useState("overview"), active = _active[0], setActive = _active[1];
      var _visited = React.useState({ overview: true }), visited = _visited[0], setVisited = _visited[1];

      React.useEffect(function () {
        return registry.subscribe(function () { forceTick(function (n) { return n + 1; }); });
      }, []);

      function selectTab(id) {
        setActive(id);
        setVisited(function (prev) {
          if (prev[id]) return prev;
          var next = Object.assign({}, prev);
          next[id] = true;
          return next;
        });
      }

      function goConversation(layoutCtx) {
        try { layoutCtx.selectPanel(null); } catch (e) {
          try { layoutCtx.selectPanel("conversation"); } catch (_) {}
        }
      }

      function renderCapturedPanel(panel) {
        if (!panel || typeof panel.component !== "function") return null;
        var injected = {};
        try { injected = typeof panel.inject === "function" ? (panel.inject() || {}) : {}; } catch (_) {}
        var panelProps = Object.assign({}, injected, { onBack: function () { selectTab("overview"); } });
        try { panelProps.layout = props.layout; } catch (_) {}
        return h(PanelBoundary, { onReset: function () {} }, h(panel.component, panelProps));
      }

      var capturedCount = MODULE_DEFS.filter(function (m) { return Boolean(registry.mainPanels[m.id]); }).length;

      return h("div", { className: "duh-root", "data-unified-hub": "1" },
        h("div", { className: "duh-top" },
          h("div", { className: "duh-title" },
            h(HubIcon, { size: 22, active: true }),
            h("span", null, "统一中枢"),
            h("span", { className: "duh-pill" }, MODULE_DEFS.length + " → 1 融合"),
            h("span", { className: "duh-muted", style: { fontSize: 12, fontWeight: 400 } }, capturedCount + "/" + MODULE_DEFS.length + " 面板已挂载"),
          ),
          h("div", { style: { display: "flex", gap: 8, alignItems: "center" } },
            active !== "overview" ? h("button", { className: "duh-btn", onClick: function () { selectTab("overview"); } }, "返回总览") : null,
            h("button", { className: "duh-btn duh-btn-primary", onClick: function () { goConversation(props.layout); } }, "返回对话"),
          ),
        ),
        h("div", { className: "duh-tabs", role: "tablist" },
          h("button", { className: "duh-tab" + (active === "overview" ? " duh-tab-active" : ""), onClick: function () { selectTab("overview"); } }, "📊 总览"),
          MODULE_DEFS.map(function (m) {
            var isActive = active === m.id;
            var ready = Boolean(registry.mainPanels[m.id]);
            return h("button", {
              key: m.id,
              className: "duh-tab" + (isActive ? " duh-tab-active" : ""),
              onClick: function () { selectTab(m.id); },
              style: isActive ? { borderBottomColor: m.color } : undefined,
            },
              h("span", null, m.icon + " " + m.label),
              h("span", { className: "duh-dot", style: { background: ready ? "#16a34a" : "#f59e0b", width: 6, height: 6 } }),
            );
          }),
          h("button", { className: "duh-tab" + (active === "sessions" ? " duh-tab-active" : ""), onClick: function () { selectTab("sessions"); } }, "🧹 会话管理"),
          h("button", { className: "duh-tab" + (active === "tools" ? " duh-tab-active" : ""), onClick: function () { selectTab("tools"); } }, "🧰 联动工具"),
        ),
        h("div", { className: "duh-body" },
          h("div", { style: { display: active === "overview" ? "flex" : "none", flexDirection: "column", flex: 1, minHeight: 0 } },
            active === "overview" ? h(OverviewTab, { onSelect: selectTab }) : null),
          MODULE_DEFS.map(function (m) {
            if (!visited[m.id]) return null;
            var panel = registry.mainPanels[m.id];
            var visible = active === m.id;
            return h("div", {
              key: m.id,
              style: { display: visible ? "flex" : "none", flexDirection: "column", flex: 1, minHeight: 0, height: "100%", overflow: "auto" },
            },
              panel && typeof panel.component === "function"
                ? renderCapturedPanel(panel)
                : h("div", { className: "duh-page" },
                    h("div", { style: { fontWeight: 600, marginBottom: 6 } }, m.icon + " " + m.label + " 模块加载中…"),
                    h("div", { className: "duh-muted", style: { lineHeight: 1.7 } },
                      "该模块后端未在本 profile 中启用（bundle 未包含或与当前 dsh 版本不兼容），或浏览器模块尚未完成注册。若为启用状态请稍候，面板会自动出现。",
                    ),
                  ),
            );
          }),
          h("div", { style: { display: active === "sessions" ? "flex" : "none", flexDirection: "column", flex: 1, minHeight: 0 } },
            active === "sessions" ? h(SessionsTab, null) : null),
          h("div", { style: { display: active === "tools" ? "flex" : "none", flexDirection: "column", flex: 1, minHeight: 0 } },
            active === "tools" ? h(ToolsTab, { goConversation: function () { goConversation(props.layout); } }) : null),
        ),
      );
    }

    /* ------------------------------------------------ apply */

    var inject = ["slots", "layout"];

    function apply(ctx) {
      installStyles();
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== "function") {
        console.warn("[dsh-unified-hub] slots service unavailable");
        return;
      }

      // 1. Intercept child sidebar/main registrations BEFORE registering our own (our ids pass through).
      var slotsService = ctx.slots;
      installSlotInterceptor(slotsService);
      sweepExisting(slotsService);

      // Periodic sweep handles late-registered plugins without relying on bundle order.
      var sweeps = 0;
      var timer = setInterval(function () {
        sweeps++;
        try { installSlotInterceptor(slotsService); sweepExisting(slotsService); } catch (_) {}
        if (sweeps >= 20) clearInterval(timer);
      }, 750);

      // 2. Register the single unified `main` page and single `sidebar.panellist` row.
      ctx.slots.inject("main", function () {
        return slotsService.register(
          {
            name: "main",
            key: HUB_ID,
            inject: function () {
              return {
                layout: ctx.layout,
                onBack: function () {
                  try { ctx.layout.selectPanel(null); } catch (e) {
                    try { ctx.layout.selectPanel("conversation"); } catch (_) {}
                  }
                },
              };
            },
          },
          UnifiedHubRoot,
        );
      });

      ctx.slots.inject("sidebar.panellist", function () {
        return slotsService.register(
          {
            name: "sidebar.panellist",
            id: HUB_ID,
            order: 10,
            label: "统一中枢",
          },
          HubIcon,
        );
      });

      ctx.effect(function () {
        return function () { clearInterval(timer); };
      });

      console.info("[dsh-unified-hub] active — sidebar merged into one entry:", MODULE_DEFS.map(function (m) { return m.id; }).join(", "));
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.MODULE_DEFS = MODULE_DEFS;
    return module.exports;
  },
});
