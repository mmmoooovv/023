/**
 * dsh-shenghao-console — browser half (pure JS, no build step).
 *
 * Adds one independent sidebar entry (`生蚝破甲`) and a main panel that embeds
 * the original desktop console UI served by the host half at /dsh-shenghao-console/.
 */
window.__ModuleLoader__.load({
  id: "dsh-shenghao-console",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    var React = require("react");
    var h = React.createElement;

    var ID = "dsh-shenghao-console";
    var API = "/dsh-shenghao-console";

    function ShxIcon(props) {
      var size = (props && props.size) || 18;
      var active = props && props.active;
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 20 20", fill: "none", "aria-hidden": "true" },
        h("path", {
          d: "M10 2.2 16.4 4.6v5.1c0 3.7-2.5 6.5-6.4 8.1-3.9-1.6-6.4-4.4-6.4-8.1V4.6L10 2.2Z",
          stroke: "currentColor",
          strokeWidth: 1.35,
          fill: active ? "currentColor" : "none",
          fillOpacity: active ? 0.18 : 0,
        }),
        h("path", {
          d: "M10 6.3v4.2M10 12.9v.6",
          stroke: "currentColor",
          strokeWidth: 1.5,
          strokeLinecap: "round",
        }),
      );
    }

    function ShxRoot() {
      return h(
        "div",
        {
          style: {
            height: "100%",
            width: "100%",
            display: "flex",
            flexDirection: "column",
            background: "#F5F5F7",
          },
        },
        h("iframe", {
          src: API + "/app/",
          title: "生蚝破甲",
          style: { flex: 1, width: "100%", height: "100%", border: "none", background: "#F5F5F7" },
        }),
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
                  try {
                    ctx.layout.selectPanel(null);
                  } catch (e) {
                    try {
                      ctx.layout.selectPanel("conversation");
                    } catch (_) {}
                  }
                },
              };
            },
          },
          ShxRoot,
        );
      });

      ctx.slots.inject("sidebar.panellist", function () {
        return ctx.slots.register({ name: "sidebar.panellist", id: ID, order: 24, label: "生蚝破甲" }, ShxIcon);
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
