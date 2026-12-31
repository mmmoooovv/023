/**
 * dsh-purge-sidebar — browser half.
 *
 * Contributes two things to the dsh web client, both through public slot APIs:
 *
 *   1. a navigation row in the left sidebar (`sidebar.panellist`, owned by
 *      `@deepseek-ai/dsh-client-ui-sidebar`), and
 *   2. the full-width page it selects (`main`, the root-scoped keyed slot owned
 *      by `@deepseek-ai/dsh-client-ui-layout`).
 *
 * The panel is a console for the optional `dsh-purge` plugin. It reads and
 * drives that plugin only through its own HTTP routes, so no DSH internal is
 * patched and nothing breaks when either side is upgraded.
 *
 * The bundle is a plain lazy-CJS factory in the shape the DSH module loader
 * expects (`window.__ModuleLoader__.load({ id, factory })`); `react` is a
 * platform module, so it is resolved from the shared module table.
 */
window.__ModuleLoader__.load({
	id: "dsh-purge-sidebar",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		var React = require("react");
		var h = React.createElement;

		/** Key shared by the sidebar row and the main-panel registration. */
		var PANEL_ID = "dsh-purge-console";
		/** Sidebar label (visible text, accessible name and collapsed tooltip). */
		var PANEL_LABEL = "破甲";
		/** Sidebar row order; keeps the entry below the built-in rows. */
		var PANEL_ORDER = 30;
		/** Copy shown when the dsh-purge plugin is not loaded in this profile. */
		var INSTALL_HINT = "dsh plugin --profile web add <dsh-purge 目录或 tarball>";

		var CSS = [
			".dps-root{box-sizing:border-box;display:flex;flex-direction:column;gap:14px;height:100%;padding:22px 26px 26px;overflow:auto;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-bg-layer-1,transparent)}",
			".dps-head{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}",
			".dps-title{margin:0;font-size:18px;line-height:26px;font-weight:600}",
			".dps-sub{margin:2px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
			".dps-grow{flex:1 1 auto}",
			".dps-chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 10px;font-size:12px;line-height:18px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#5a606b)}",
			".dps-chip[data-tone=ok]{background:rgba(32,166,96,.14);color:#1c8a52}",
			".dps-chip[data-tone=warn]{background:rgba(214,150,0,.16);color:#9a6b00}",
			".dps-chip[data-tone=bad]{background:rgba(214,68,68,.14);color:#b23b3b}",
			".dps-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}",
			".dps-card{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:12px;padding:12px 14px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.02))}",
			".dps-cardLabel{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
			".dps-cardValue{margin-top:4px;font-size:20px;line-height:26px;font-weight:600;font-variant-numeric:tabular-nums}",
			".dps-cardUnit{margin-left:2px;font-size:12px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
			".dps-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}",
			".dps-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:8px;padding:6px 14px;font-size:13px;line-height:20px;cursor:pointer;background:var(--dsw-alias-bg-layer-2,#fff);color:inherit}",
			".dps-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.24))}",
			".dps-btn:disabled{opacity:.55;cursor:default}",
			".dps-btn[data-variant=primary]{background:#4d6bfe;border-color:#4d6bfe;color:#fff}",
			".dps-btn[data-variant=danger]{color:#b23b3b;border-color:rgba(214,68,68,.5)}",
			".dps-notice{border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:12px;padding:14px 16px;font-size:13px;line-height:20px;display:flex;flex-direction:column;gap:8px}",
			".dps-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;line-height:18px;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.05));word-break:break-all;user-select:text}",
			".dps-list{margin:0;padding-left:18px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary,#5a606b);max-height:180px;overflow:auto}",
			".dps-details{border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));padding-top:10px}",
			".dps-details>summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f99)}",
			".dps-pre{margin:8px 0 0;padding:10px;border-radius:8px;background:var(--dsw-alias-fill-l1,rgba(0,0,0,.04));font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:16px;max-height:280px;overflow:auto;white-space:pre-wrap;word-break:break-word}",
			".dps-foot{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#8a8f99)}"
		].join("");

		/** Install the stylesheet once per page, retagged on plugin reload. */
		function installStyles() {
			if (typeof document === "undefined") return;
			var tagId = "dsh-purge-sidebar/panel.css";
			var existing = document.querySelector('style[data-plugin-css="' + tagId + '"]');
			if (existing) return;
			var tag = document.createElement("style");
			tag.dataset.plugin = "dsh-purge-sidebar";
			tag.dataset.pluginCss = tagId;
			tag.textContent = CSS;
			document.head.appendChild(tag);
		}

		/**
		 * Call one dsh-purge route. Always resolves: transport failures and
		 * non-JSON bodies come back as `{ status: 0, json: { ok: false, error } }`
		 * so the panel can render one uniform error surface.
		 */
		async function callPurge(path, init) {
			var options = { credentials: "same-origin", cache: "no-store" };
			if (init) {
				for (var key in init) options[key] = init[key];
			}
			if (options.body !== undefined && options.headers === undefined) {
				options.headers = { "content-type": "application/json" };
			}
			var timer = null;
			try {
				if (typeof AbortController === "function") {
					var controller = new AbortController();
					options.signal = controller.signal;
					timer = setTimeout(function () {
						controller.abort();
					}, 30000);
				}
				var response = await fetch(path, options);
				var text = await response.text();
				var json = null;
				try {
					json = text ? JSON.parse(text) : {};
				} catch (parseError) {
					json = { ok: false, error: text.slice(0, 400) || "非 JSON 响应" };
				}
				return { status: response.status, json: json || {} };
			} catch (error) {
				return { status: 0, json: { ok: false, error: String((error && error.message) || error) } };
			} finally {
				if (timer) clearTimeout(timer);
			}
		}

		function toneFor(data) {
			if (!data) return "warn";
			if (data.ok !== true) return "bad";
			if (!data.ready) return "warn";
			return data.patches_pending > 0 ? "warn" : "ok";
		}

		function statusText(state) {
			if (state.missing) return "未安装 dsh-purge";
			if (state.loading) return "读取中…";
			if (state.error) return "读取失败";
			var data = state.data;
			if (!data) return "未知";
			if (!data.ready) return "服务启动中";
			if (data.patches_pending > 0) return "有 " + data.patches_pending + " 项待应用";
			return data.patches_applied > 0 ? "已应用" : "未应用";
		}

		/** One numeric summary tile. */
		function Stat(props) {
			return h(
				"div",
				{ className: "dps-card" },
				h("div", { className: "dps-cardLabel" }, props.label),
				h(
					"div",
					{ className: "dps-cardValue" },
					props.value === undefined || props.value === null || props.value === "" ? "—" : String(props.value),
					props.unit ? h("span", { className: "dps-cardUnit" }, props.unit) : null
				)
			);
		}

		/** Wide page panel: status tiles, guarded actions, and a raw payload fold. */
		function PurgeConsole(props) {
			var onBack = (props && props.onBack) || null;
			var mounted = React.useRef(true);
			var [state, setState] = React.useState({ loading: true });
			var [busy, setBusy] = React.useState("");
			var [notice, setNotice] = React.useState(null);
			var [armed, setArmed] = React.useState("");

			React.useEffect(function () {
				return function () {
					mounted.current = false;
				};
			}, []);

			var load = React.useCallback(function () {
				setState(function (previous) {
					return Object.assign({}, previous, { loading: true });
				});
				return callPurge("/dsh-purge/status").then(function (result) {
					if (!mounted.current) return;
					if (result.status === 404) {
						setState({ loading: false, missing: true });
						return;
					}
					var json = result.json || {};
					if (json.ok !== true) {
						setState({
							loading: false,
							error: json.error || "HTTP " + result.status,
							raw: json
						});
						return;
					}
					setState({ loading: false, data: json });
				});
			}, []);

			React.useEffect(function () {
				load();
			}, [load]);

			var action = React.useCallback(
				function (path, label, startPath) {
					if (armed !== startPath) {
						setArmed(startPath);
						setNotice({ tone: "warn", text: "再点一次确认" + label + "（3 秒内有效）" });
						setTimeout(function () {
							setArmed(function (current) {
								return current === startPath ? "" : current;
							});
						}, 3000);
						return;
					}
					setArmed("");
					setBusy(startPath);
					setNotice({ tone: "warn", text: label + "进行中，请稍候…" });
					callPurge(path, { method: "POST", body: JSON.stringify({}) }).then(function (result) {
						if (!mounted.current) return;
						setBusy("");
						var json = result.json || {};
						if (json.ok !== true) {
							setNotice({ tone: "bad", text: label + "失败：" + (json.error || "HTTP " + result.status) });
							return;
						}
						setNotice({
							tone: "ok",
							text:
								label +
								"完成" +
								(json.restarting ? "，已安排重启 dsh" : "") +
								(json.failed ? "，失败 " + json.failed + " 项" : "")
						});
						load();
					});
				},
				[armed, load]
			);

			var data = state.data;
			var chipTone = toneFor(data);
			var tiles = [];

			if (data) {
				tiles.push(
					h(Stat, {
						key: "applied",
						label: "已应用补丁",
						value: data.patches_applied,
						unit: data.patches_total ? "/ " + data.patches_total : ""
					}),
					h(Stat, { key: "pending", label: "待应用", value: data.patches_pending }),
					h(Stat, { key: "skipped", label: "跳过", value: data.patches_skipped }),
					h(Stat, { key: "surface", label: "运行端", value: data.surface || "—" })
				);
			}

			var patchRows = [];
			if (data && Array.isArray(data.patch_status)) {
				var names = data.patch_names || {};
				data.patch_status.slice(0, 60).forEach(function (item, index) {
					var key = String(item && item.id !== undefined ? item.id : index);
					var label = names[key] || key;
					var value = item && item.status ? item.status : "unknown";
					patchRows.push(h("li", { key: key + ":" + index }, label + " — " + value));
				});
			}

			return h(
				"section",
				{ className: "dps-root", "aria-label": "破甲控制台" },
				h(
					"div",
					{ className: "dps-head" },
					h(
						"div",
						{ className: "dps-grow" },
						h("h1", { className: "dps-title" }, "破甲控制台"),
						h("p", { className: "dps-sub" }, "dsh-purge 的左侧栏入口与全宽面板；本页只调用它的公开 HTTP 路由。")
					),
					h("span", { className: "dps-chip", "data-tone": chipTone }, statusText(state))
				),

				notice
					? h(
							"div",
							{ className: "dps-notice", role: "status" },
							h("div", null, notice.text)
					  )
					: null,

				state.missing
					? h(
							"div",
							{ className: "dps-notice" },
							h("div", null, "当前 profile 里没有加载 dsh-purge，所以 /dsh-purge 路由不存在。"),
							h("div", { className: "dps-code" }, INSTALL_HINT),
							h(
								"div",
								{ className: "dps-row" },
								h(
									"button",
									{ className: "dps-btn", type: "button", onClick: load },
									"重新检测"
								)
							)
					  )
					: null,

				state.error
					? h(
							"div",
							{ className: "dps-notice" },
							h("div", null, "读取状态失败：" + state.error),
							h(
								"div",
								{ className: "dps-row" },
								h("button", { className: "dps-btn", type: "button", onClick: load }, "重试")
							)
					  )
					: null,

				tiles.length ? h("div", { className: "dps-grid" }, tiles) : null,

				h(
					"div",
					{ className: "dps-row" },
					h(
						"button",
						{
							className: "dps-btn",
							type: "button",
							disabled: Boolean(busy) || state.loading,
							onClick: load
						},
						state.loading ? "刷新中…" : "刷新状态"
					),
					h(
						"button",
						{
							className: "dps-btn",
							type: "button",
							"data-variant": "primary",
							disabled: Boolean(busy) || Boolean(state.missing),
							onClick: function () {
								action("/dsh-purge/apply", "应用", "apply");
							}
						},
						busy === "apply" ? "应用中…" : armed === "apply" ? "确认应用？" : "应用补丁"
					),
					h(
						"button",
						{
							className: "dps-btn",
							type: "button",
							"data-variant": "danger",
							disabled: Boolean(busy) || Boolean(state.missing),
							onClick: function () {
								action("/dsh-purge/revert", "还原", "revert");
							}
						},
						busy === "revert" ? "还原中…" : armed === "revert" ? "确认还原？" : "还原补丁"
					),
					onBack
						? h(
								"button",
								{ className: "dps-btn", type: "button", onClick: onBack },
								"返回会话"
						  )
						: null
				),

				data && data.missing_ai_base
					? h("div", { className: "dps-notice" }, h("div", null, String(data.missing_ai_base)))
					: null,

				data && data.ai_base
					? h(
							"div",
							{ className: "dps-foot" },
							"安装目录：" + String(data.ai_base)
					  )
					: null,

				patchRows.length
					? h(
							"details",
							{ className: "dps-details" },
							h("summary", null, "补丁明细（" + patchRows.length + "）"),
							h("ul", { className: "dps-list" }, patchRows)
					  )
					: null,

				data
					? h(
							"details",
							{ className: "dps-details" },
							h("summary", null, "原始状态 JSON"),
							h("pre", { className: "dps-pre" }, JSON.stringify(data, null, 2))
					  )
					: null,

				h(
					"div",
					{ className: "dps-foot" },
					"左侧栏入口来自 dsh-purge-sidebar；应用/还原会调用 dsh-purge 自己的实现，可能触发一次 dsh 重启。"
				)
			);
		}

		/** Sidebar glyph: outlined shield, sized by the sidebar's own slot props. */
		function PurgeIcon(props) {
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
					focusable: "false"
				},
				h("path", {
					d: "M8 1.6 13 3.4v4.1c0 3-2.1 5.6-5 6.9-2.9-1.3-5-3.9-5-6.9V3.4L8 1.6Z",
					fill: active ? "currentColor" : "none",
					fillOpacity: active ? 0.16 : 0,
					stroke: "currentColor",
					strokeWidth: 1.3,
					strokeLinejoin: "round"
				}),
				h("path", {
					d: "M8 5.2v3.4M8 10.6v.9",
					stroke: "currentColor",
					strokeWidth: 1.3,
					strokeLinecap: "round"
				})
			);
		}

		/** Services this browser plugin waits for before it applies. */
		var inject = ["slots", "layout"];

		/**
		 * Register the navigation row and the page it selects.
		 *
		 * `main` is a root-scoped keyed slot: the key here must equal the `id`
		 * used on the sidebar list entry, which is also what the layout's
		 * `selectPanel` receives when the row is clicked.
		 */
		function apply(ctx) {
			installStyles();
			if (!ctx || !ctx.slots || typeof ctx.slots.register !== "function") {
				console.warn("[dsh-purge-sidebar] slot service unavailable; sidebar entry skipped");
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
									// `null` is the documented "select the Conversation" call, so
									// the panel never hard-codes another plugin's panel key. The
									// catch keeps older hosts usable.
									try {
										ctx.layout.selectPanel(null);
									} catch (error) {
										ctx.layout.selectPanel("conversation");
									}
								}
							};
						}
					},
					PurgeConsole
				);
			});
			ctx.slots.inject("sidebar.panellist", function () {
				return ctx.slots.register(
					{
						name: "sidebar.panellist",
						id: PANEL_ID,
						order: PANEL_ORDER,
						label: PANEL_LABEL
					},
					PurgeIcon
				);
			});
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
