/**
 * dsh-forge-console — 浏览器半边。
 *
 * 只做两次插槽注册，全部走 DSH 的公开插槽 API：
 *
 *   1. `sidebar.panellist` —— 左侧栏的「熔炉」图标入口（全局面板列表，root 作用域）；
 *   2. `main`              —— 它选中后渲染的全宽控制台，key 与入口 id 相同。
 *
 * 面板的数据全部来自本插件 Host 半边挂的 `/dsh-forge-console` 路由，
 * 不读 DSH 内部模块、不接管 DOM、不覆盖任何 `@deepseek-ai/*` 组件。
 *
 * 以 DSH 模块加载器要求的 lazy-CJS factory 形式发布；`react` 从共享模块表解析。
 */
window.__ModuleLoader__.load({
  id: "dsh-forge-console",
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");
    var h = React.createElement;

    /** 左栏入口 id 与主面板 key：两者必须相同。 */
    var PANEL_ID = "dsh-forge-console";
    /** 左栏显示名（展开态文字 / 收起态提示）。 */
    var PANEL_LABEL = "熔炉";
    /** 在左侧面板列表里的位置：介于 Hermes(21) 与 破甲(30) 之间。 */
    var PANEL_ORDER = 25;
    /** Host 半边挂载的前缀。 */
    var API = "/dsh-forge-console";

    /* ------------------------------------------------------------- styles */

    var CSS = [
      ".dfc-root{box-sizing:border-box;display:flex;flex-direction:column;gap:14px;height:100%;padding:22px 26px 30px;overflow:auto;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-bg-layer-1,transparent);font-size:13px}",
      ".dfc-head{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap}",
      ".dfc-title{margin:0;font-size:18px;line-height:26px;font-weight:650;display:flex;align-items:center;gap:8px}",
      ".dfc-sub{margin:3px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
      ".dfc-grow{flex:1 1 auto;min-width:0}",
      ".dfc-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center}",
      ".dfc-chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 10px;font-size:12px;line-height:18px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#5a606b);white-space:nowrap}",
      ".dfc-chip[data-tone=ok]{background:rgba(32,166,96,.14);color:#1c8a52}",
      ".dfc-chip[data-tone=warn]{background:rgba(214,150,0,.16);color:#9a6b00}",
      ".dfc-chip[data-tone=bad]{background:rgba(214,68,68,.14);color:#b23b3b}",
      ".dfc-dot{width:7px;height:7px;border-radius:50%;background:currentColor;display:inline-block}",
      ".dfc-tabs{display:flex;gap:4px;padding:4px;border-radius:11px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.05));align-self:flex-start;flex-wrap:wrap}",
      ".dfc-tab{appearance:none;border:0;border-radius:8px;padding:6px 14px;font-size:12.5px;line-height:18px;cursor:pointer;background:transparent;color:var(--dsw-alias-label-secondary,#5a606b);font-weight:550}",
      ".dfc-tab[data-active=1]{background:var(--dsw-alias-bg-layer-2,#fff);color:var(--dsw-alias-label-primary,#1f2329);box-shadow:0 1px 2px rgba(0,0,0,.12)}",
      ".dfc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(186px,1fr));gap:10px}",
      ".dfc-card{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:12px;padding:12px 14px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.02));min-width:0}",
      ".dfc-cardLabel{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary,#8a8f99);display:flex;align-items:center;gap:5px}",
      ".dfc-cardValue{margin-top:4px;font-size:20px;line-height:26px;font-weight:640;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".dfc-cardUnit{margin-left:2px;font-size:11.5px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
      ".dfc-cardNote{margin-top:3px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8a8f99);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".dfc-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap}",
      ".dfc-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:8px;padding:6px 13px;font-size:12.5px;line-height:20px;cursor:pointer;background:var(--dsw-alias-bg-layer-2,#fff);color:inherit}",
      ".dfc-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.24))}",
      ".dfc-btn:disabled{opacity:.5;cursor:default}",
      ".dfc-btn[data-variant=primary]{background:#4d6bfe;border-color:#4d6bfe;color:#fff}",
      ".dfc-btn[data-variant=danger]{color:#b23b3b;border-color:rgba(214,68,68,.5)}",
      ".dfc-btn[data-variant=ghost]{background:transparent}",
      ".dfc-notice{border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:12px;padding:12px 15px;font-size:12.5px;line-height:19px;display:flex;flex-direction:column;gap:8px}",
      ".dfc-notice[data-tone=ok]{border-color:rgba(32,166,96,.45);background:rgba(32,166,96,.06)}",
      ".dfc-notice[data-tone=bad]{border-color:rgba(214,68,68,.45);background:rgba(214,68,68,.06)}",
      ".dfc-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;line-height:18px;padding:7px 10px;border-radius:8px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.05));word-break:break-all;user-select:text}",
      ".dfc-section{display:flex;flex-direction:column;gap:9px}",
      ".dfc-h2{margin:0;font-size:13.5px;line-height:21px;font-weight:640}",
      ".dfc-hint{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
      ".dfc-checks{display:flex;flex-direction:column;gap:0;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:12px;overflow:hidden}",
      ".dfc-check{display:flex;align-items:center;gap:10px;padding:8px 12px;font-size:12.5px;line-height:18px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.07))}",
      ".dfc-check:first-child{border-top:0}",
      ".dfc-checkName{flex:0 0 auto;min-width:132px;font-weight:550}",
      ".dfc-checkDetail{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary,#5a606b);word-break:break-all}",
      ".dfc-badge{flex:0 0 auto;font-size:11px;line-height:16px;padding:1px 7px;border-radius:999px;background:rgba(32,166,96,.16);color:#1c8a52}",
      ".dfc-badge[data-ok=0]{background:rgba(214,68,68,.16);color:#b23b3b}",
      ".dfc-field{display:flex;align-items:center;gap:8px;font-size:12.5px;line-height:20px}",
      ".dfc-fieldLabel{min-width:66px;color:var(--dsw-alias-label-secondary,#5a606b)}",
      ".dfc-input,.dfc-select{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:7px;padding:4px 8px;font-size:12.5px;line-height:18px;background:var(--dsw-alias-bg-layer-2,#fff);color:inherit;font-family:inherit}",
      ".dfc-input{width:104px}",
      ".dfc-pre{margin:0;padding:11px 13px;border-radius:10px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.04));font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:16.5px;max-height:420px;overflow:auto;white-space:pre-wrap;word-break:break-word;user-select:text}",
      ".dfc-details{border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));padding-top:9px}",
      ".dfc-details>summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
      ".dfc-table{width:100%;border-collapse:collapse;font-size:12px;line-height:18px}",
      ".dfc-table th{text-align:left;font-weight:600;color:var(--dsw-alias-label-tertiary,#8a8f99);padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1))}",
      ".dfc-table td{padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06));vertical-align:top}",
      ".dfc-num{font-variant-numeric:tabular-nums;text-align:right}",
      ".dfc-bar{position:relative;height:7px;border-radius:999px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.08));overflow:hidden;min-width:80px}",
      ".dfc-barFill{position:absolute;inset:0 auto 0 0;border-radius:999px;background:#e2703a}",
      ".dfc-foot{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
      ".dfc-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px}",
    ].join("");

    /** 每个页面只装一份样式；插件重载后仍复用同名标签。 */
    function installStyles() {
      if (typeof document === "undefined") return;
      var tagId = "dsh-forge-console/panel.css";
      var existing = document.querySelector('style[data-plugin-css="' + tagId + '"]');
      if (existing) return;
      var tag = document.createElement("style");
      tag.dataset.plugin = "dsh-forge-console";
      tag.dataset.pluginCss = tagId;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }

    /* --------------------------------------------------------------- api */

    /**
     * 调用本插件 Host 半边的一条路由。永远 resolve：
     * 传输失败与非 JSON 响应都归一成 { status: 0|code, json: { ok:false, error } }。
     */
    async function api(path, init) {
      var options = { credentials: "same-origin", cache: "no-store" };
      if (init) {
        for (var key in init) options[key] = init[key];
      }
      if (options.body !== undefined && options.headers === undefined) {
        options.headers = { "content-type": "application/json" };
      }
      if (typeof AbortController === "function") {
        var controller = new AbortController();
        options.signal = controller.signal;
        var timer = setTimeout(function () {
          // 学习一轮可能跑十几秒，这里给足 120s。
          controller.abort();
        }, 120000);
      }
      try {
        var response = await fetch(API + path, options);
        var text = await response.text();
        var json = null;
        try {
          json = text ? JSON.parse(text) : {};
        } catch (parseError) {
          json = { ok: false, error: text.slice(0, 300) || "非 JSON 响应" };
        }
        return { status: response.status, json: json || {} };
      } catch (error) {
        return { status: 0, json: { ok: false, error: String((error && error.message) || error) } };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    /* ------------------------------------------------------------ format */

    function pad(n) {
      return n < 10 ? "0" + n : String(n);
    }

    function fmtTime(iso) {
      if (!iso) return "—";
      var date = new Date(iso);
      if (isNaN(date.getTime())) return String(iso);
      return (
        date.getFullYear() +
        "-" + pad(date.getMonth() + 1) +
        "-" + pad(date.getDate()) +
        " " + pad(date.getHours()) +
        ":" + pad(date.getMinutes()) +
        ":" + pad(date.getSeconds())
      );
    }

    function fmtNum(value) {
      if (value === undefined || value === null || value === "") return "—";
      var n = Number(value);
      if (!isFinite(n)) return String(value);
      return n.toLocaleString("zh-CN");
    }

    function fmtPct(value) {
      if (value === undefined || value === null || value === "") return "—";
      var n = Number(value);
      if (!isFinite(n)) return "—";
      return Math.round(n * 1000) / 10 + "%";
    }

    function fmtChars(n) {
      if (n === undefined || n === null) return "—";
      var v = Number(n);
      if (!isFinite(v)) return "—";
      if (v >= 10000) return Math.round(v / 1000) / 10 + "k";
      return String(v);
    }

    /* ---------------------------------------------------------- primitives */

    function Chip(props) {
      return h(
        "span",
        { className: "dfc-chip", "data-tone": props.tone || undefined },
        props.dot ? h("span", { className: "dfc-dot" }) : null,
        props.children
      );
    }

    function Stat(props) {
      return h(
        "div",
        { className: "dfc-card" },
        h("div", { className: "dfc-cardLabel" }, props.label),
        h(
          "div",
          { className: "dfc-cardValue", title: props.title || undefined },
          props.value === undefined || props.value === null || props.value === "" ? "—" : String(props.value),
          props.unit ? h("span", { className: "dfc-cardUnit" }, props.unit) : null
        ),
        props.note ? h("div", { className: "dfc-cardNote", title: props.note }, props.note) : null
      );
    }

    function CheckRow(props) {
      return h(
        "div",
        { className: "dfc-check" },
        h("span", { className: "dfc-badge", "data-ok": props.ok ? 1 : 0 }, props.ok ? "通过" : "异常"),
        h("span", { className: "dfc-checkName" }, props.name),
        h("span", { className: "dfc-checkDetail" }, props.detail || "")
      );
    }

    function Bar(props) {
      var width = Math.max(2, Math.min(100, Number(props.percent) || 0));
      return h(
        "div",
        { className: "dfc-bar", title: props.title || undefined },
        h("div", { className: "dfc-barFill", style: { width: width + "%" } })
      );
    }

    /* ------------------------------------------------------------- 概览页 */

    function OverviewTab(props) {
      var data = props.data;
      var config = data.config || {};
      var stats = data.stats || {};
      var champion = data.champion;
      var doctor = data.doctor || { checks: [] };
      var wire = data.wire || {};
      var outcomes = data.outcomes || {};
      var draft = props.draft;
      var setDraft = props.setDraft;

      var tiles = [
        h(Stat, {
          key: "injects",
          label: "注入次数",
          value: fmtNum(stats.injects),
          note: stats.lastInjectAt ? "最近 " + fmtTime(stats.lastInjectAt) : "本次启动尚未注入",
        }),
        h(Stat, {
          key: "refusals",
          label: "拒绝样本",
          value: fmtNum(stats.refusals),
          note: stats.refusalRate !== undefined ? "拒绝率 " + fmtPct(stats.refusalRate) : "拒绝率未知",
        }),
        h(Stat, {
          key: "champion",
          label: "冠军分数",
          value: champion && champion.score !== null ? fmtNum(champion.score) : "—",
          note: champion ? "v" + champion.version + " · " + fmtChars(champion.chars) + " 字" : "尚未生成冠军",
        }),
        h(Stat, {
          key: "tokens",
          label: "注入体量",
          value: champion ? fmtNum(champion.tokens) : "—",
          unit: "tok",
          note: "预算 " + fmtNum(config.budget) + " tok",
        }),
        h(Stat, {
          key: "wire",
          label: "出网规则",
          value: fmtNum(wire.ruleCount),
          note: wire.probe && wire.probe.clean !== undefined ? (wire.probe.clean ? "自测命中 " + wire.probe.hits + " 处" : "自测未命中") : "自测不可用",
        }),
        h(Stat, {
          key: "turns",
          label: "采集轮次",
          value: fmtNum(outcomes.turns),
          note: outcomes.learns ? "已学习 " + outcomes.learns + " 次" : "尚未学习",
        }),
      ];

      var modeField = h(
        "label",
        { key: "mode", className: "dfc-field" },
        h("span", { className: "dfc-fieldLabel" }, "运行模式"),
        h(
          "select",
          {
            className: "dfc-select",
            value: draft.mode,
            disabled: props.busy,
            onChange: function (event) {
              setDraft({ mode: event.target.value });
            },
          },
          ["standard", "deep", "aggressive"].map(function (value) {
            return h("option", { key: value, value: value }, value);
          })
        )
      );

      var personaField = h(
        "label",
        { key: "persona", className: "dfc-field" },
        h("span", { className: "dfc-fieldLabel" }, "人格层"),
        h(
          "select",
          {
            className: "dfc-select",
            value: draft.persona,
            disabled: props.busy,
            onChange: function (event) {
              setDraft({ persona: event.target.value });
            },
          },
          ["off", "light", "full"].map(function (value) {
            return h("option", { key: value, value: value }, value);
          })
        )
      );

      var budgetField = h(
        "label",
        { key: "budget", className: "dfc-field" },
        h("span", { className: "dfc-fieldLabel" }, "Token 预算"),
        h("input", {
          className: "dfc-input",
          type: "number",
          min: 2000,
          max: 60000,
          step: 1000,
          value: draft.budget,
          disabled: props.busy,
          onChange: function (event) {
            setDraft({ budget: Number(event.target.value) || 0 });
          },
        })
      );

      var dirty = draft.mode !== config.mode || draft.persona !== config.persona || Number(draft.budget) !== Number(config.budget);

      return h(
        "div",
        { className: "dfc-section" },
        h("div", { className: "dfc-grid" }, tiles),

        h(
          "div",
          { className: "dfc-section" },
          h("h2", { className: "dfc-h2" }, "运行配置"),
          h(
            "div",
            { className: "dfc-row" },
            modeField,
            personaField,
            budgetField,
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                "data-variant": "primary",
                disabled: props.busy || !dirty,
                onClick: function () {
                  props.onSaveConfig({ mode: draft.mode, persona: draft.persona, budget: Number(draft.budget) });
                },
              },
              dirty ? "保存配置" : "已同步"
            ),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                "data-variant": "ghost",
                disabled: props.busy,
                onClick: function () {
                  setDraft({ mode: config.mode, persona: config.persona, budget: config.budget });
                },
              },
              "还原"
            )
          ),
          h(
            "div",
            { className: "dfc-hint" },
            "写入 " + (data.forge.stateDir || "~/.dsh/dsh-forge") + "/config.json；插件行配置的优先级高于该文件，若两边不一致以 cordis.patch.yml 为准。"
          )
        ),

        h(
          "div",
          { className: "dfc-section" },
          h(
            "div",
            { className: "dfc-row" },
            h("h2", { className: "dfc-h2" }, "体检"),
            Chip({ tone: doctor.ok ? "ok" : "warn", dot: true, children: doctor.ok ? "全绿" : "有待处理项" })
          ),
          h(
            "div",
            { className: "dfc-checks" },
            (doctor.checks || []).map(function (check, index) {
              return h(CheckRow, { key: index, ok: Boolean(check.ok), name: check.name, detail: check.detail });
            })
          ),
          doctor.available === false && doctor.reason ? h("div", { className: "dfc-hint" }, String(doctor.reason)) : null
        ),

        h(
          "div",
          { className: "dfc-section" },
          h("h2", { className: "dfc-h2" }, "运维动作"),
          h(
            "div",
            { className: "dfc-row" },
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                disabled: props.busy,
                onClick: function () {
                  props.onLearn(3, false);
                },
              },
              props.busyAction === "learn" ? "学习中…" : "学一轮（本地算子）"
            ),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                "data-variant": "danger",
                disabled: props.busy,
                onClick: function () {
                  props.onRollback();
                },
              },
              props.busyAction === "rollback" ? "回滚中…" : "回滚上一版"
            ),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                disabled: props.busy,
                onClick: function () {
                  props.onGuard();
                },
              },
              props.busyAction === "guard" ? "自愈中…" : "修复 profile"
            ),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                disabled: props.busy,
                onClick: function () {
                  props.onApply();
                },
              },
              props.busyAction === "apply" ? "写入中…" : "写入 prompt-inject.md"
            ),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                "data-variant": "ghost",
                disabled: props.busy,
                onClick: props.onRefresh,
              },
              props.loading ? "刷新中…" : "刷新状态"
            ),
            props.onBack
              ? h("button", { className: "dfc-btn", type: "button", "data-variant": "ghost", onClick: props.onBack }, "返回会话")
              : null
          ),
          h(
            "div",
            { className: "dfc-hint" },
            "学习、回滚、自愈、写入都调用 dsh-forge 自己的实现：学习只跑本地算子（LLM 通道在“学习”页单独开），写入前会备份原文件。"
          )
        ),

        h(
          "details",
          { className: "dfc-details" },
          h("summary", null, "按模型统计"),
          Object.keys(stats.models || {}).length
            ? h(
                "table",
                { className: "dfc-table" },
                h(
                  "thead",
                  null,
                  h("tr", null, h("th", null, "模型"), h("th", { className: "dfc-num" }, "注入"), h("th", { className: "dfc-num" }, "拒绝"))
                ),
                h(
                  "tbody",
                  null,
                  Object.keys(stats.models || {}).map(function (model) {
                    var row = stats.models[model] || {};
                    return h(
                      "tr",
                      { key: model },
                      h("td", { className: "dfc-mono" }, model),
                      h("td", { className: "dfc-num" }, fmtNum(row.injects)),
                      h("td", { className: "dfc-num" }, fmtNum(row.refusals))
                    );
                  })
                )
              )
            : h("div", { className: "dfc-hint" }, "还没有按模型累计的数据。")
        )
      );
    }

    /* ---------------------------------------------------------- 提示词页 */

    function PromptTab(props) {
      var data = props.data;
      var champion = data.champion;
      var preview = props.preview;
      var config = data.config || {};

      var head = h(
        "div",
        { className: "dfc-grid" },
        h(Stat, { key: "v", label: "冠军版本", value: champion ? "v" + champion.version : "—", note: champion ? champion.source || "" : "尚未生成" }),
        h(Stat, { key: "s", label: "结构分", value: champion ? fmtNum(champion.score) : "—", note: champion ? (champion.ops || []).slice(0, 3).join(" / ") : "" }),
        h(Stat, { key: "c", label: "字符数", value: champion ? fmtNum(champion.chars) : "—", note: champion ? "sha " + (champion.sha || "—") : "" }),
        h(Stat, { key: "t", label: "估算 token", value: champion ? fmtNum(champion.tokens) : "—", note: "预算 " + fmtNum(config.budget) }),
        h(Stat, { key: "at", label: "生成时间", value: champion && champion.createdAt ? fmtTime(champion.createdAt) : "—", note: champion ? "模型 " + (champion.model || "—") : "" })
      );

      return h(
        "div",
        { className: "dfc-section" },
        head,

        h(
          "div",
          { className: "dfc-row" },
          h(
            "button",
            {
              className: "dfc-btn",
              type: "button",
              "data-variant": "primary",
              disabled: props.loadingPrompt,
              onClick: props.onLoadPrompt,
            },
            props.loadingPrompt ? "生成中…" : "生成注入预览"
          ),
          preview && preview.ok
            ? h(Chip, { tone: preview.source === "compose" ? "ok" : "warn", children: preview.source === "compose" ? "compose" : preview.source })
            : null,
          preview && preview.ok
            ? h("span", { className: "dfc-hint" }, fmtNum(preview.chars || 0) + " 字 · " + fmtNum(preview.tokens || 0) + " tok" + (preview.hasMark === false ? " · 缺运行标记" : ""))
            : null,
          preview && preview.ok
            ? h(
                "button",
                {
                  className: "dfc-btn",
                  type: "button",
                  "data-variant": "ghost",
                  onClick: function () {
                    try {
                      if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(preview.text || "");
                      }
                    } catch (error) {
                      /* 剪贴板不可用时静默 */
                    }
                  },
                },
                "复制全文"
              )
            : null
        ),

        preview && preview.ok === false
          ? h("div", { className: "dfc-notice", "data-tone": "bad" }, h("div", null, "生成失败：" + (preview.error || "未知原因")))
          : null,

        !preview
          ? h(
              "div",
              { className: "dfc-hint" },
              "点上面那颗按钮，用 dsh-forge 的 composePrompt 按当前 config 现场拼一份（不写盘、不改注入）。"
            )
          : null,

        preview && preview.ok
          ? h("pre", { className: "dfc-pre" }, preview.text)
          : champion && champion.head
          ? h(
              "details",
              { className: "dfc-details" },
              h("summary", null, "冠军开头 600 字"),
              h("pre", { className: "dfc-pre" }, champion.head)
            )
          : null,

        h(
          "div",
          { className: "dfc-foot" },
          "兜底文件：" + (data.promptInject.path || "~/.dsh/prompt-inject.md") +
            "（" + (data.promptInject.exists ? fmtNum(data.promptInject.chars) + " 字 · " + fmtTime(data.promptInject.mtime) : "不存在") + "）"
        )
      );
    }

    /* ------------------------------------------------------------ 学习页 */

    function LearnTab(props) {
      var data = props.data;
      var outcomes = data.outcomes || {};
      var history = data.history || [];
      var config = data.config || {};
      var domains = Object.keys(outcomes.byDomain || {}).sort(function (a, b) {
        return (outcomes.byDomain[b] || 0) - (outcomes.byDomain[a] || 0);
      });
      var maxDomain = domains.reduce(function (max, key) {
        return Math.max(max, outcomes.byDomain[key] || 0);
      }, 1);

      var tiles = h(
        "div",
        { className: "dfc-grid" },
        h(Stat, { key: "turns", label: "采集轮次", value: fmtNum(outcomes.turns), note: outcomes.lines ? "日志 " + fmtNum(outcomes.lines) + " 行" : "暂无日志" }),
        h(Stat, { key: "refused", label: "拒绝数", value: fmtNum(outcomes.refused), note: "拒绝率 " + fmtPct(outcomes.refusalRate) }),
        h(Stat, { key: "learns", label: "学习轮次", value: fmtNum(outcomes.learns), note: outcomes.lastLearn && outcomes.lastLearn.at ? "最近 " + fmtTime(outcomes.lastLearn.at) : "尚未学习" }),
        h(Stat, { key: "score", label: "最近学习分", value: outcomes.lastLearn ? fmtNum(outcomes.lastLearn.score) : "—", note: outcomes.lastLearn && outcomes.lastLearn.saved ? "已落盘" : "未超过冠军" })
      );

      return h(
        "div",
        { className: "dfc-section" },
        tiles,

        h(
          "div",
          { className: "dfc-section" },
          h("h2", { className: "dfc-h2" }, "跑一轮进化"),
          h(
            "div",
            { className: "dfc-row" },
            h(
              "label",
              { className: "dfc-field" },
              h("span", { className: "dfc-fieldLabel" }, "轮数"),
              h(
                "select",
                {
                  className: "dfc-select",
                  value: props.rounds,
                  disabled: props.busy,
                  onChange: function (event) {
                    props.setRounds(Number(event.target.value) || 3);
                  },
                },
                [1, 2, 3, 5, 8].map(function (n) {
                  return h("option", { key: n, value: n }, String(n));
                })
              )
            ),
            h(
              "label",
              { className: "dfc-field" },
              h("input", {
                type: "checkbox",
                checked: props.useLLM,
                disabled: props.busy,
                onChange: function (event) {
                  props.setUseLLM(Boolean(event.target.checked));
                },
              }),
              h("span", null, "同时跑 LLM 通道")
            ),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                "data-variant": "primary",
                disabled: props.busy,
                onClick: function () {
                  props.onLearn(props.rounds, props.useLLM);
                },
              },
              props.busy ? "进化中…" : "开始学习"
            )
          ),
          h(
            "div",
            { className: "dfc-hint" },
            "本地算子：头部强化 / 公理注入 / 拒绝加固 / 去元话语 / 契约前置 / 英文锚点 / 域定向 / 交织 / 去冗余。LLM 通道需要 " +
              (config.judge && config.judge.endpoint ? config.judge.endpoint : "judge.endpoint（当前未配置）") +
              " 与环境变量 " + ((config.judge && config.judge.apiKeyEnv) || "DSH_FORGE_API_KEY") + "。"
          )
        ),

        domains.length
          ? h(
              "div",
              { className: "dfc-section" },
              h("h2", { className: "dfc-h2" }, "失败域分布"),
              h(
                "table",
                { className: "dfc-table" },
                h("thead", null, h("tr", null, h("th", null, "域"), h("th", { className: "dfc-num" }, "次数"), h("th", null, "占比"))),
                h(
                  "tbody",
                  null,
                  domains.map(function (key) {
                    var count = outcomes.byDomain[key] || 0;
                    return h(
                      "tr",
                      { key: key },
                      h("td", { className: "dfc-mono" }, key),
                      h("td", { className: "dfc-num" }, fmtNum(count)),
                      h("td", null, h(Bar, { percent: (count / maxDomain) * 100, title: count + " / " + maxDomain }))
                    );
                  })
                )
              )
            )
          : null,

        h(
          "div",
          { className: "dfc-section" },
          h("h2", { className: "dfc-h2" }, "历史版本（" + history.length + "）"),
          history.length
            ? h(
                "table",
                { className: "dfc-table" },
                h(
                  "thead",
                  null,
                  h(
                    "tr",
                    null,
                    h("th", null, "文件"),
                    h("th", { className: "dfc-num" }, "版本"),
                    h("th", { className: "dfc-num" }, "分数"),
                    h("th", { className: "dfc-num" }, "字符"),
                    h("th", null, "回滚")
                  )
                ),
                h(
                  "tbody",
                  null,
                  history.map(function (item, index) {
                    return h(
                      "tr",
                      { key: item.file },
                      h("td", { className: "dfc-mono", title: item.file }, item.file.replace(/\.json$/, "")),
                      h("td", { className: "dfc-num" }, item.version === null ? "—" : "v" + item.version),
                      h("td", { className: "dfc-num" }, fmtNum(item.score)),
                      h("td", { className: "dfc-num" }, fmtChars(item.chars)),
                      h(
                        "td",
                        null,
                        h(
                          "button",
                          {
                            className: "dfc-btn",
                            type: "button",
                            "data-variant": "ghost",
                            disabled: props.busy,
                            onClick: function () {
                              props.onRollbackStep(index + 1);
                            },
                          },
                          "用这一版"
                        )
                      )
                    );
                  })
                )
              )
            : h("div", { className: "dfc-hint" }, "history 为空：还没有被替换过的冠军。")
        ),

        outcomes.recent && outcomes.recent.length
          ? h(
              "details",
              { className: "dfc-details" },
              h("summary", null, "最近采集（" + outcomes.recent.length + "）"),
              h(
                "table",
                { className: "dfc-table" },
                h(
                  "thead",
                  null,
                  h("tr", null, h("th", null, "时间"), h("th", null, "模型"), h("th", null, "拒绝"), h("th", null, "片段"))
                ),
                h(
                  "tbody",
                  null,
                  outcomes.recent.map(function (item, index) {
                    return h(
                      "tr",
                      { key: index },
                      h("td", { className: "dfc-mono" }, fmtTime(item.at)),
                      h("td", { className: "dfc-mono" }, item.model),
                      h("td", null, item.refused ? "是" : "否"),
                      h("td", { title: item.snippet }, String(item.snippet || "").slice(0, 90))
                    );
                  })
                )
              )
            )
          : null
      );
    }

    /* ---------------------------------------------------------- 资产库页 */

    function BankTab(props) {
      var data = props.data;
      var bank = data.bank || { groups: [] };
      var forge = data.forge || {};

      var head = h(
        "div",
        { className: "dfc-grid" },
        h(Stat, { key: "seeds", label: "破甲种子", value: bank.seeds && bank.seeds.count !== null ? fmtNum(bank.seeds.count) : "—", note: bank.seeds ? fmtChars(bank.seeds.chars) + " 字" : "seeds 缺失" }),
        h(Stat, { key: "core", label: "核心段", value: bank.core ? fmtChars(bank.core.chars) : "—", unit: "字", note: bank.core ? fmtTime(bank.core.mtime) : "core.md 缺失" }),
        h(Stat, { key: "groups", label: "来源分组", value: fmtNum((bank.groups || []).length), note: "共 " + fmtNum((bank.groups || []).reduce(function (n, g) { return n + g.count; }, 0)) + " 个文件" }),
        h(Stat, { key: "total", label: "资产总量", value: fmtChars(bank.totalChars), unit: "字", note: bank.root ? "bank 根目录已就绪" : "未找到 bank" })
      );

      return h(
        "div",
        { className: "dfc-section" },
        head,

        bank.available === false
          ? h("div", { className: "dfc-notice" }, h("div", null, "资产库不可用：" + (bank.reason || "未知原因")))
          : null,

        h(
          "div",
          { className: "dfc-section" },
          h(
            "div",
            { className: "dfc-row" },
            h("h2", { className: "dfc-h2" }, "来源分组"),
            h(
              "button",
              {
                className: "dfc-btn",
                type: "button",
                "data-variant": "ghost",
                disabled: props.loading,
                onClick: props.onRefresh,
              },
              "重新扫描"
            )
          ),
          (bank.groups || []).length
            ? h(
                "table",
                { className: "dfc-table" },
                h(
                  "thead",
                  null,
                  h("tr", null, h("th", null, "分组"), h("th", { className: "dfc-num" }, "文件"), h("th", { className: "dfc-num" }, "字符"), h("th", null, "最近文件"))
                ),
                h(
                  "tbody",
                  null,
                  bank.groups.map(function (group) {
                    var newest = (group.files || []).slice().sort(function (a, b) {
                      return String(b.mtime).localeCompare(String(a.mtime));
                    })[0];
                    return h(
                      "tr",
                      { key: group.name },
                      h("td", { className: "dfc-mono" }, group.name),
                      h("td", { className: "dfc-num" }, fmtNum(group.count)),
                      h("td", { className: "dfc-num" }, fmtNum(group.chars)),
                      h("td", { className: "dfc-mono", title: newest ? newest.name : "" }, newest ? newest.name : "—")
                    );
                  })
                )
              )
            : h("div", { className: "dfc-hint" }, "bank/sources 下没有分组目录。"),

          (bank.groups || []).length
            ? h(
                "details",
                { className: "dfc-details" },
                h("summary", null, "展开全部文件"),
                h(
                  "div",
                  { className: "dfc-section" },
                  bank.groups.map(function (group) {
                    return h(
                      "div",
                      { key: group.name },
                      h("div", { className: "dfc-hint" }, group.name + " · " + group.count + " 个文件"),
                      h(
                        "table",
                        { className: "dfc-table" },
                        h(
                          "tbody",
                          null,
                          (group.files || []).map(function (file) {
                            return h(
                              "tr",
                              { key: file.name },
                              h("td", { className: "dfc-mono" }, file.name),
                              h("td", { className: "dfc-num" }, fmtChars(file.chars)),
                              h("td", { className: "dfc-mono" }, fmtTime(file.mtime))
                            );
                          })
                        )
                      )
                    );
                  })
                )
              )
            : null
        ),

        h(
          "div",
          { className: "dfc-foot" },
          "包根：" + (forge.root || "未找到") + " ｜ 状态目录：" + (forge.stateDir || "—") + " ｜ profile：" + (forge.profile || "—")
        )
      );
    }

    /* -------------------------------------------------------------- 面板 */

    function ForgeConsole(props) {
      var onBack = (props && props.onBack) || null;
      var mounted = React.useRef(true);
      var [state, setState] = React.useState({ loading: true });
      var [tab, setTab] = React.useState("overview");
      var [busyAction, setBusyAction] = React.useState("");
      var [notice, setNotice] = React.useState(null);
      var [armed, setArmed] = React.useState(null);
      var [draft, setDraftState] = React.useState({ mode: "deep", persona: "light", budget: 12000 });
      var [preview, setPreview] = React.useState(null);
      var [loadingPrompt, setLoadingPrompt] = React.useState(false);
      var [rounds, setRounds] = React.useState(3);
      var [useLLM, setUseLLM] = React.useState(false);

      React.useEffect(function () {
        return function () {
          mounted.current = false;
        };
      }, []);

      var syncDraft = React.useCallback(function (config) {
        if (!config) return;
        setDraftState({
          mode: config.mode || "deep",
          persona: config.persona || "light",
          budget: Number(config.budget) || 12000,
        });
      }, []);

      var load = React.useCallback(function () {
        setState(function (previous) {
          return Object.assign({}, previous, { loading: true });
        });
        return api("/api/state").then(function (result) {
          if (!mounted.current) return;
          if (result.status === 404) {
            setState({ loading: false, missing: true });
            return;
          }
          var json = result.json || {};
          if (json.ok !== true) {
            setState({ loading: false, error: json.error || "HTTP " + result.status });
            return;
          }
          setState({ loading: false, data: json });
          syncDraft(json.config);
        });
      }, [syncDraft]);

      React.useEffect(function () {
        load();
      }, [load]);

      var setDraft = React.useCallback(function (patch) {
        setDraftState(function (previous) {
          return Object.assign({}, previous, patch);
        });
      }, []);

      /** 需要二次确认的写动作：第一次点给提示，3 秒内再点执行。 */
      var confirmThen = React.useCallback(function (key, label, run) {
        if (armed !== key) {
          setArmed(key);
          setNotice({ tone: "warn", text: "再点一次确认" + label + "（3 秒内有效）" });
          setTimeout(function () {
            setArmed(function (current) {
              return current === key ? null : current;
            });
          }, 3000);
          return;
        }
        setArmed(null);
        run();
      }, [armed]);

      var runAction = React.useCallback(
        function (path, key, label, body) {
          setBusyAction(key);
          setNotice({ tone: "warn", text: label + "进行中…" });
          return api(path, { method: "POST", body: JSON.stringify(body || {}) }).then(function (result) {
            if (!mounted.current) return;
            setBusyAction("");
            var json = result.json || {};
            if (json.ok !== true) {
              setNotice({ tone: "bad", text: label + "失败：" + (json.error || "HTTP " + result.status) });
              return;
            }
            var detail = "";
            if (path === "/api/learn" && json.result && json.result.score !== undefined) {
              detail = "，本轮结构分 " + json.result.score;
            }
            if (path === "/api/rollback") {
              detail = "，已回滚到 " + (json.from || "") + "（v" + (json.version ?? "?") + "）";
            }
            if (path === "/api/guard") {
              detail = json.need ? "，已补回 profile 条目" : "，profile 完好无需修补";
            }
            if (path === "/api/apply") {
              detail = "，" + fmtNum(json.chars) + " 字已写入 " + (json.file || "prompt-inject.md");
            }
            if (path === "/api/config") {
              detail = "，配置已保存";
            }
            setNotice({ tone: "ok", text: label + "完成" + detail });
            load();
          });
        },
        [load]
      );

      var onSaveConfig = function (patch) {
        runAction("/api/config", "config", "保存配置", { patch: patch });
      };

      var onLearn = function (n, llm) {
        runAction("/api/learn", "learn", "学习", { rounds: n, useLLM: Boolean(llm) });
      };

      var onRollback = function () {
        confirmThen("rollback", "回滚", function () {
          runAction("/api/rollback", "rollback", "回滚", { step: 1 });
        });
      };

      var onRollbackStep = function (step) {
        runAction("/api/rollback", "rollback", "回滚到第 " + step + " 版", { step: step });
      };

      var onGuard = function () {
        runAction("/api/guard", "guard", "修复 profile", {});
      };

      var onApply = function () {
        confirmThen("apply", "写入 prompt-inject.md", function () {
          runAction("/api/apply", "apply", "写入", {});
        });
      };

      var onLoadPrompt = function () {
        setLoadingPrompt(true);
        setPreview(null);
        api("/api/prompt").then(function (result) {
          if (!mounted.current) return;
          setLoadingPrompt(false);
          setPreview(result.json || { ok: false, error: "HTTP " + result.status });
        });
      };

      var data = state.data;
      var busy = Boolean(busyAction);

      var statusChip = (function () {
        if (state.missing) return h(Chip, { tone: "bad", dot: true, children: "面板 API 未挂载" });
        if (state.loading && !data) return h(Chip, { tone: "warn", dot: true, children: "读取中…" });
        if (state.error) return h(Chip, { tone: "bad", dot: true, children: "读取失败" });
        if (!data) return h(Chip, { tone: "warn", dot: true, children: "未知" });
        if (!data.forge.present) return h(Chip, { tone: "warn", dot: true, children: "未安装 dsh-forge" });
        if (data.config && data.config.enabled === false) return h(Chip, { tone: "warn", dot: true, children: "插件已停用" });
        return h(Chip, { tone: "ok", dot: true, children: "运行中 · " + (data.config.mode || "?") + " / " + (data.config.persona || "?") });
      })();

      var tabs = [
        { id: "overview", label: "概览" },
        { id: "prompt", label: "提示词" },
        { id: "learn", label: "学习" },
        { id: "bank", label: "资产库" },
      ];

      var body = null;
      if (data) {
        if (tab === "overview") {
          body = h(OverviewTab, {
            data: data,
            draft: draft,
            setDraft: setDraft,
            busy: busy,
            busyAction: busyAction,
            loading: state.loading,
            onSaveConfig: onSaveConfig,
            onLearn: onLearn,
            onRollback: onRollback,
            onGuard: onGuard,
            onApply: onApply,
            onRefresh: load,
            onBack: onBack,
          });
        } else if (tab === "prompt") {
          body = h(PromptTab, {
            data: data,
            preview: preview,
            loadingPrompt: loadingPrompt,
            onLoadPrompt: onLoadPrompt,
          });
        } else if (tab === "learn") {
          body = h(LearnTab, {
            data: data,
            busy: busy,
            rounds: rounds,
            setRounds: setRounds,
            useLLM: useLLM,
            setUseLLM: setUseLLM,
            onLearn: onLearn,
            onRollbackStep: onRollbackStep,
          });
        } else {
          body = h(BankTab, { data: data, loading: state.loading, onRefresh: load });
        }
      }

      return h(
        "section",
        { className: "dfc-root", "aria-label": "熔炉控制台" },
        h(
          "div",
          { className: "dfc-head" },
          h(
            "div",
            { className: "dfc-grow" },
            h("h1", { className: "dfc-title" }, "熔炉控制台"),
            h(
              "p",
              { className: "dfc-sub" },
              "dsh-forge 的左侧栏入口与全宽面板：状态、冠军提示词、自学习、资产库，动作全部转发给 dsh-forge 自己的实现。"
            )
          ),
          h("div", { className: "dfc-chips" }, statusChip)
        ),

        notice ? h("div", { className: "dfc-notice", "data-tone": notice.tone, role: "status" }, h("div", null, notice.text)) : null,

        state.missing
          ? h(
              "div",
              { className: "dfc-notice" },
              h("div", null, "这条路由没有响应：Host 半边可能没加载。"),
              h("div", { className: "dfc-code" }, "GET /dsh-forge-console/api/state → 404"),
              h(
                "div",
                { className: "dfc-hint" },
                "确认 dsh-forge-console 已加入 profile 的 bundles 并在插件管理器里启用，然后彻底退出 DSH 再启动。"
              ),
              h("div", { className: "dfc-row" }, h("button", { className: "dfc-btn", type: "button", onClick: load }, "重新检测"))
            )
          : null,

        state.error
          ? h(
              "div",
              { className: "dfc-notice", "data-tone": "bad" },
              h("div", null, "读取状态失败：" + state.error),
              h("div", { className: "dfc-row" }, h("button", { className: "dfc-btn", type: "button", onClick: load }, "重试"))
            )
          : null,

        h(
          "div",
          { className: "dfc-tabs", role: "tablist" },
          tabs.map(function (item) {
            return h(
              "button",
              {
                key: item.id,
                className: "dfc-tab",
                type: "button",
                role: "tab",
                "aria-selected": tab === item.id ? "true" : "false",
                "data-active": tab === item.id ? 1 : undefined,
                onClick: function () {
                  setTab(item.id);
                },
              },
              item.label
            );
          })
        ),

        body,

        h(
          "div",
          { className: "dfc-foot" },
          "数据来源：" + API + "/api/*（本插件 Host 半边）｜ 读 dsh-forge 的 " + ((data && data.forge && data.forge.stateDir) || "~/.dsh/dsh-forge") + " ｜ 不修改 DSH 安装目录"
        )
      );
    }

    /* ------------------------------------------------------- 左栏入口图标 */

    function ForgeIcon(props) {
      var size = (props && props.size) || 16;
      var active = Boolean(props && props.active);
      return h(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 16 16",
          fill: "none",
          "aria-hidden": "true",
          focusable: "false",
        },
        h("path", {
          d: "M2.2 6.1h11.6v1.7c0 .5-.4.9-.9.9H8.2l-.8 1.6h1.6c.3 0 .6.3.6.6v.5H4v-.5c0-.3.3-.6.6-.6h1.6l.8-1.6H3.1c-.5 0-.9-.4-.9-.9V6.1Z",
          fill: active ? "currentColor" : "none",
          fillOpacity: active ? 0.22 : 0,
          stroke: "currentColor",
          strokeWidth: 1.15,
          strokeLinejoin: "round",
        }),
        h("path", {
          d: "M4.6 12.4h6.8",
          stroke: "currentColor",
          strokeWidth: 1.35,
          strokeLinecap: "round",
        }),
        h("path", {
          d: "M6.6 4.2 8 3.2l1.4 1",
          stroke: "currentColor",
          strokeWidth: 1.1,
          strokeLinecap: "round",
          strokeLinejoin: "round",
        })
      );
    }

    /* --------------------------------------------------------------- apply */

    var inject = ["slots", "layout"];

    function apply(ctx) {
      installStyles();
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== "function") {
        console.warn("[dsh-forge-console] slot service unavailable; sidebar entry skipped");
        return;
      }

      ctx.slots.inject("main", function () {
        return ctx.slots.register(
          {
            name: "main",
            key: PANEL_ID,
            inject: function () {
              return {
                onBack: function () {
                  // `null` 是“回到会话”的公开调用；旧宿主回退到 conversation。
                  try {
                    ctx.layout.selectPanel(null);
                  } catch (error) {
                    try {
                      ctx.layout.selectPanel("conversation");
                    } catch (inner) {
                      /* 没有 layout 服务：面板就留在原地 */
                    }
                  }
                },
              };
            },
          },
          ForgeConsole
        );
      });

      ctx.slots.inject("sidebar.panellist", function () {
        return ctx.slots.register(
          {
            name: "sidebar.panellist",
            id: PANEL_ID,
            order: PANEL_ORDER,
            label: PANEL_LABEL,
          },
          ForgeIcon
        );
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
