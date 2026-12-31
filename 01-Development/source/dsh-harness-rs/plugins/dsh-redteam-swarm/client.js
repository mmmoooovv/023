/**
 * dsh-redteam-swarm — browser half (pure JS, no build step).
 *
 * Registers one sidebar entry (`红队蜂群`) and one main page that shows:
 *   - 4 swarm squads with live clone progress
 *   - the 4 existing 023 assets (dsh-forge / jailbreak-workflow / zword / rea)
 *   - the task-assignment playbooks (越狱测试 / 逆向工程 / AI 渗透)
 */
window.__ModuleLoader__.load({
  id: "dsh-redteam-swarm",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");
    var h = React.createElement;

    var ID = "dsh-redteam-swarm";
    var API = "/dsh-redteam-swarm";

    function badge(text, color) {
      return h(
        "span",
        {
          style: {
            fontSize: 11,
            padding: "2px 8px",
            borderRadius: 999,
            border: "1px solid rgba(127,127,127,.35)",
            color: color || "inherit",
            whiteSpace: "nowrap",
          },
        },
        text,
      );
    }

    function SwarmIcon(props) {
      var size = (props && props.size) || 18;
      var active = props && props.active;
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 20 20", fill: "none", "aria-hidden": "true" },
        h("circle", { cx: 10, cy: 5.2, r: 2.3, stroke: "currentColor", strokeWidth: 1.3, fill: active ? "currentColor" : "none" }),
        h("circle", { cx: 4.6, cy: 14.3, r: 2.3, stroke: "currentColor", strokeWidth: 1.3, fill: active ? "currentColor" : "none" }),
        h("circle", { cx: 15.4, cy: 14.3, r: 2.3, stroke: "currentColor", strokeWidth: 1.3, fill: active ? "currentColor" : "none" }),
        h("path", { d: "M8.9 7.3 5.8 12.2M11.1 7.3l3.1 4.9M6.9 14.3h6.2", stroke: "currentColor", strokeWidth: 1.1, opacity: 0.7 }),
      );
    }

    function SwarmRoot(props) {
      var _ov = React.useState(null);
      var overview = _ov[0];
      var setOverview = _ov[1];
      var _mf = React.useState(null);
      var manifest = _mf[0];
      var setManifest = _mf[1];
      var _err = React.useState(null);
      var err = _err[0];
      var setErr = _err[1];
      var _open = React.useState(null);
      var openSquad = _open[0];
      var setOpenSquad = _open[1];

      var load = React.useCallback(function () {
        setErr(null);
        Promise.all([
          fetch(API + "/api/overview").then(function (r) { return r.json(); }),
          fetch(API + "/api/manifest").then(function (r) { return r.json(); }),
        ])
          .then(function (res) {
            if (!res[0] || res[0].ok === false) throw new Error((res[0] && res[0].error) || "overview failed");
            setOverview(res[0]);
            setManifest(res[1]);
          })
          .catch(function (e) {
            setErr(String((e && e.message) || e));
          });
      }, []);

      React.useEffect(function () {
        load();
        var timer = setInterval(load, 30000);
        return function () {
          clearInterval(timer);
        };
      }, [load]);

      if (!overview && !err) {
        return h("div", { style: { padding: 22 } }, "红队蜂群 加载中…");
      }

      var bySquad = {};
      if (manifest && Array.isArray(manifest.squads)) {
        manifest.squads.forEach(function (s) {
          bySquad[s.id] = s;
        });
      }

      return h(
        "div",
        { style: { padding: "18px 22px", overflow: "auto", height: "100%" } },
        h(
          "div",
          { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, gap: 10, flexWrap: "wrap" } },
          h(
            "div",
            null,
            h("div", { style: { fontWeight: 600, fontSize: 16 } }, "红队蜂群 · 越狱测试 × 逆向工程"),
            h("div", { style: { opacity: 0.65, fontSize: 12, marginTop: 2 } }, "4 个蜂群小队 · 21 个开源项目 · 4 个既有资产"),
          ),
          h("button", { onClick: load, style: { padding: "5px 12px", borderRadius: 8, cursor: "pointer" } }, "刷新"),
        ),
        err ? h("div", { style: { padding: "8px 12px", marginBottom: 12, borderRadius: 8, border: "1px solid rgba(220,80,80,.4)" } }, err) : null,
        (overview ? overview.squads : [])
          .slice()
          .sort(function (a, b) { return a.label.localeCompare(b.label); })
          .map(function (sq) {
            var detail = bySquad[sq.id];
            var pct = sq.total ? Math.round((sq.cloned / sq.total) * 100) : 0;
            var open = openSquad === sq.id;
            return h(
              "div",
              { key: sq.id, style: { border: "1px solid rgba(127,127,127,.25)", borderRadius: 10, padding: 12, marginBottom: 10 } },
              h(
                "div",
                { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 } },
                h(
                  "div",
                  null,
                  h("div", { style: { fontWeight: 600 } }, sq.label + " ", h("span", { style: { opacity: 0.6, fontWeight: 400, fontSize: 12 } }, "· " + sq.tag)),
                  h("div", { style: { opacity: 0.7, fontSize: 12, marginTop: 2 } }, sq.mission),
                ),
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: 8 } },
                  badge("已克隆 " + sq.cloned + "/" + sq.total, pct === 100 ? "#22c55e" : undefined),
                  h("button", { onClick: function () { setOpenSquad(open ? null : sq.id); }, style: { padding: "4px 10px", borderRadius: 8, cursor: "pointer" } }, open ? "收起" : "展开"),
                ),
              ),
              open && detail
                ? h(
                    "div",
                    { style: { marginTop: 10, fontSize: 12, lineHeight: 1.7 } },
                    detail.projects.map(function (p) {
                      return h(
                        "div",
                        { key: p.id, style: { display: "flex", justifyContent: "space-between", gap: 8 } },
                        h("span", null, (p.cloned ? "● " : "○ ") + p.id + " — " + p.role),
                        h("span", { style: { opacity: 0.55, whiteSpace: "nowrap" } }, p.repo + (p.stars ? " · " + Math.round(p.stars / 100) / 10 + "k★" : "")),
                      );
                    }),
                  )
                : null,
            );
          }),
        overview
          ? h(
              "div",
              { style: { marginTop: 16 } },
              h("div", { style: { fontWeight: 600, marginBottom: 6 } }, "既有资产"),
              overview.assets.map(function (a) {
                return h(
                  "div",
                  { key: a.id, style: { fontSize: 12, padding: "4px 0", display: "flex", justifyContent: "space-between", gap: 8 } },
                  h("span", null, (a.present ? "● " : "○ ") + a.label + " — " + a.role),
                  h("span", { style: { opacity: 0.55, whiteSpace: "nowrap" } }, a.kind),
                );
              }),
            )
          : null,
      );
    }

    var inject = ["slots", "layout"];

    function apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== "function") return;

      ctx.slots.inject("main", function () {
        return ctx.slots.register(
          {
            name: "main",
            key: ID,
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
          SwarmRoot,
        );
      });

      ctx.slots.inject("sidebar.panellist", function () {
        return ctx.slots.register(
          { name: "sidebar.panellist", id: ID, order: 20, label: "红队蜂群" },
          SwarmIcon,
        );
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
