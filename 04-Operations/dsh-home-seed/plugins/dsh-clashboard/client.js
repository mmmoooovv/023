/**
 * @local/dsh-clashboard — browser half.
 *
 * One sidebar row plus the full-width panel it opens. Every number on screen
 * comes from `/dsh-clashboard/api/*`, so nothing here reaches into DSH internals.
 *
 * Styling uses the same `--dsw-alias-*` tokens as the rest of the client, so the
 * panel follows the app theme (light/dark) without its own colour decisions.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-clashboard',
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    var React = require('react');
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var useMemo = React.useMemo;

    var PANEL_ID = 'dsh-clashboard';
    var PANEL_LABEL = 'Clash 控制台';
    var PANEL_ORDER = 30;
    var API = '/dsh-clashboard';

    var VIEWS = [
      { id: 'overview', label: '概览', glyph: '◉' },
      { id: 'proxies', label: '代理', glyph: '⇄' },
      { id: 'subscriptions', label: '订阅', glyph: '☰' },
      { id: 'connections', label: '连接', glyph: '⇅' },
      { id: 'rules', label: '规则', glyph: '⌘' },
      { id: 'logs', label: '日志', glyph: '≡' },
      { id: 'settings', label: '设置', glyph: '⚙' },
    ];

    var CSS = [
      '.cb-root{box-sizing:border-box;display:flex;flex-direction:column;gap:12px;height:100%;padding:20px 24px 28px;overflow:auto;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-bg-base,transparent)}',
      '.cb-top{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}',
      '.cb-title{margin:0;font-size:19px;line-height:26px;font-weight:650;letter-spacing:.2px}',
      '.cb-sub{margin:2px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-grow{flex:1 1 auto;min-width:0}',
      '.cb-chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 10px;font-size:12px;line-height:18px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#5a606b);white-space:nowrap}',
      '.cb-chip[data-tone="ok"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#20a660) 16%,transparent);color:var(--dsw-alias-state-success-primary,#1c8a52)}',
      '.cb-chip[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d69600) 18%,transparent);color:var(--dsw-alias-state-warn-primary,#9a6b00)}',
      '.cb-chip[data-tone="bad"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64444) 16%,transparent);color:var(--dsw-alias-state-error-primary,#b23b3b)}',
      '.cb-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:0 0 auto}',
      '.cb-shell{display:grid;grid-template-columns:1fr;gap:12px;min-width:0}',
      '@media(min-width:940px){.cb-shell{grid-template-columns:172px minmax(0,1fr)}}',
      '.cb-rail{display:flex;flex-direction:row;gap:4px;overflow:auto;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;padding:8px;background:var(--dsw-alias-bg-layer-1,#fff);align-self:start}',
      '@media(min-width:940px){.cb-rail{flex-direction:column;position:sticky;top:0}}',
      '.cb-railBtn{appearance:none;border:0;background:transparent;font:inherit;color:inherit;display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:9px;font-size:13px;line-height:19px;cursor:pointer;white-space:nowrap;text-align:left}',
      '.cb-railBtn:hover{background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05))}',
      '.cb-railBtn[data-active="1"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 13%,transparent);font-weight:650}',
      '.cb-railGlyph{flex:0 0 14px;text-align:center;opacity:.75;font-size:11px}',
      '.cb-railCount{margin-left:auto;font-size:10px;line-height:14px;color:var(--dsw-alias-label-secondary,#5a606b);font-variant-numeric:tabular-nums}',
      '.cb-page{display:flex;flex-direction:column;gap:10px;min-width:0}',
      '.cb-pageHead{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.cb-pageTitle{margin:0;font-size:16px;line-height:24px;font-weight:650}',
      '.cb-cards{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(148px,1fr))}',
      '.cb-card{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;padding:11px 14px;background:var(--dsw-alias-bg-layer-1,#fff);display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.cb-cardLabel{display:flex;align-items:center;gap:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-big{font-size:21px;line-height:27px;font-weight:650;font-variant-numeric:tabular-nums;display:flex;align-items:baseline;gap:3px}',
      '.cb-unit{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-small{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-panel{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;background:var(--dsw-alias-bg-layer-1,#fff);min-width:0;overflow:hidden}',
      '.cb-panelHead{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));font-size:12px;line-height:18px;font-weight:600;flex-wrap:wrap}',
      '.cb-panelBody{padding:12px 14px;display:flex;flex-direction:column;gap:9px;min-width:0}',
      '.cb-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:8px;padding:4px 10px;font-size:11px;line-height:18px;cursor:pointer;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.04));color:inherit;white-space:nowrap}',
      '.cb-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.3))}',
      '.cb-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.cb-btn[data-variant="primary"]{background:var(--dsw-alias-brand-primary,#4d6bfe);border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:#fff}',
      '.cb-btn[data-variant="ghost"]{background:transparent}',
      '.cb-btn[data-size="sm"]{padding:2px 7px;font-size:10px;line-height:16px}',
      '.cb-seg{display:inline-flex;padding:2px;border-radius:9px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));gap:2px}',
      '.cb-segBtn{appearance:none;border:0;background:transparent;font:inherit;color:inherit;font-size:11px;line-height:17px;padding:3px 10px;border-radius:7px;cursor:pointer}',
      '.cb-segBtn[data-active="1"]{background:var(--dsw-alias-bg-layer-1,#fff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
      '.cb-input{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));border-radius:8px;padding:4px 9px;font:inherit;font-size:12px;line-height:18px;background:var(--dsw-alias-bg-base,transparent);color:inherit;min-width:0}',
      '.cb-input:focus{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 30%,transparent);outline-offset:-1px}',
      '.cb-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.cb-facts{display:flex;flex-direction:column}',
      '.cb-fact{display:flex;gap:10px;font-size:12px;line-height:19px;padding:4px 0;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}',
      '.cb-fact:first-child{border-top:0}',
      '.cb-factLabel{flex:0 0 96px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-factValue{flex:1 1 auto;min-width:0;word-break:break-word}',
      '.cb-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:16px;padding:2px 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));word-break:break-all;user-select:text}',
      '.cb-group{border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));padding-top:8px}',
      '.cb-group:first-child{border-top:0;padding-top:0}',
      '.cb-groupHead{display:flex;align-items:center;gap:8px;width:100%;flex-wrap:wrap}',
      '.cb-groupName{font-size:12px;line-height:18px;font-weight:600;display:flex;align-items:center;gap:6px;min-width:0}',
      '.cb-now{font-size:11px;line-height:16px;color:var(--dsw-alias-brand-primary,#4d6bfe);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:26ch}',
      '.cb-nodes{display:grid;gap:2px;margin-top:6px;max-height:300px;overflow:auto}',
      '.cb-node{appearance:none;border:0;background:transparent;font:inherit;color:inherit;width:100%;text-align:left;display:flex;align-items:center;gap:8px;padding:4px 8px;border-radius:7px;font-size:12px;line-height:18px;cursor:pointer}',
      '.cb-node:hover{background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05))}',
      '.cb-node[data-active="1"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 11%,transparent)}',
      '.cb-nodeName{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.cb-delay{flex:0 0 auto;font-size:10px;line-height:15px;padding:1px 6px;border-radius:5px;font-variant-numeric:tabular-nums;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.06));color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-delay[data-tone="ok"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#20a660) 15%,transparent);color:var(--dsw-alias-state-success-primary,#1c8a52)}',
      '.cb-delay[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d69600) 18%,transparent);color:var(--dsw-alias-state-warn-primary,#9a6b00)}',
      '.cb-delay[data-tone="bad"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64444) 15%,transparent);color:var(--dsw-alias-state-error-primary,#b23b3b)}',
      '.cb-table{width:100%;border-collapse:collapse;font-size:11px;line-height:17px}',
      '.cb-table th{text-align:left;font-weight:600;color:var(--dsw-alias-label-secondary,#5a606b);padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));white-space:nowrap;position:sticky;top:0;background:var(--dsw-alias-bg-layer-1,#fff)}',
      '.cb-table td{padding:4px 8px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.07));vertical-align:top;word-break:break-all}',
      '.cb-table tr:hover td{background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.03))}',
      '.cb-num{font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.cb-scroll{max-height:460px;overflow:auto;border-radius:0 0 12px 12px}',
      '.cb-empty{padding:18px;border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.16));border-radius:12px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary,#5a606b);display:flex;flex-direction:column;gap:8px}',
      '.cb-notice{border-radius:10px;padding:8px 12px;font-size:12px;line-height:18px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));display:flex;gap:8px;align-items:flex-start}',
      '.cb-notice[data-tone="ok"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#20a660) 13%,transparent)}',
      '.cb-notice[data-tone="bad"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64444) 12%,transparent)}',
      '.cb-spark{display:block;width:100%;height:30px}',
      '.cb-log{margin:0;padding:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:17px;max-height:440px;overflow:auto;background:transparent}',
      '.cb-logRow{display:flex;gap:8px;padding:1px 0;user-select:text}',
      '.cb-logTime{flex:0 0 58px;color:var(--dsw-alias-label-secondary,#5a606b);opacity:.75}',
      '.cb-logLevel{flex:0 0 52px;text-transform:uppercase;font-size:10px;line-height:17px;opacity:.85}',
      '.cb-logLevel[data-level="warning"]{color:var(--dsw-alias-state-warn-primary,#9a6b00)}',
      '.cb-logLevel[data-level="error"]{color:var(--dsw-alias-state-error-primary,#b23b3b)}',
      '.cb-logLevel[data-level="debug"]{color:var(--dsw-alias-label-tertiary,#8a8f99)}',
      '.cb-logMsg{flex:1 1 auto;min-width:0;word-break:break-word;white-space:pre-wrap}',
      '.cb-bar{position:relative;height:5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.08));overflow:hidden}',
      '.cb-barFill{position:absolute;inset:0 auto 0 0;border-radius:999px;background:var(--dsw-alias-brand-primary,#4d6bfe)}',
      '.cb-foot{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.cb-inline{display:inline-flex;align-items:center;gap:6px}',
      '.cb-kind{flex:0 0 auto;font-size:10px;line-height:15px;padding:1px 6px;border-radius:5px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));color:var(--dsw-alias-label-secondary,#5a606b);white-space:nowrap}',
      '.cb-kind[data-auto="1"]{border-style:dashed}',
      '.cb-chain{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;line-height:19px}',
      '.cb-step{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:7px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05))}',
      '.cb-step[data-final="1"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 12%,transparent);font-weight:600}',
      '.cb-arrow{color:var(--dsw-alias-label-tertiary,#8a8f99);font-size:11px}',
      '.cb-exit{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}',
      '.cb-exitName{font-size:17px;line-height:24px;font-weight:650;word-break:break-word}',
      '.cb-locked{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#5a606b);display:flex;align-items:center;gap:5px}',
      '.cb-entryTag{font-size:10px;line-height:15px;padding:1px 6px;border-radius:5px;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 14%,transparent);color:var(--dsw-alias-brand-primary,#4d6bfe)}',
    ].join('\n');

    /* ------------------------------------------------------------- helpers */

    function installStyles() {
      if (typeof document === 'undefined') return function () {};
      var selector = 'style[data-plugin-css="dsh-clashboard/panel.css"]';
      if (document.querySelector(selector)) return function () {};
      var tag = document.createElement('style');
      tag.dataset.plugin = 'dsh-clashboard';
      tag.dataset.pluginCss = 'dsh-clashboard/panel.css';
      tag.textContent = CSS;
      document.head.appendChild(tag);
      return function () {
        if (tag.parentNode) tag.parentNode.removeChild(tag);
      };
    }

    function requestJson(path, init) {
      var options = { credentials: 'same-origin', cache: 'no-store' };
      if (init) for (var key in init) options[key] = init[key];
      return fetch(path, options)
        .then(function (response) {
          return response.text().then(function (text) {
            var json = null;
            try {
              json = text ? JSON.parse(text) : {};
            } catch (error) {
              json = { ok: false, error: text.slice(0, 200) || '非 JSON 响应' };
            }
            return json || {};
          });
        })
        .catch(function (error) {
          return { ok: false, error: String((error && error.message) || error) };
        });
    }

    function act(action, payload) {
      return requestJson(API + '/api/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: action }, payload || {})),
      });
    }

    function formatBytes(value) {
      var bytes = Number(value) || 0;
      if (bytes < 1024) return Math.round(bytes) + ' B';
      if (bytes < 1048576) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
      if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
      return (bytes / 1073741824).toFixed(2) + ' GB';
    }

    function formatRate(value) {
      var bytes = Number(value) || 0;
      if (bytes < 1024) return Math.round(bytes) + ' B/s';
      if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB/s';
      return (bytes / 1048576).toFixed(1) + ' MB/s';
    }

    function formatTime(ms) {
      if (!ms) return '—';
      var date = new Date(Number(ms));
      if (Number.isNaN(date.getTime())) return '—';
      var pad = function (value) {
        return String(value).padStart(2, '0');
      };
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    function formatClock(ms) {
      var date = new Date(Number(ms) || Date.now());
      var pad = function (value) {
        return String(value).padStart(2, '0');
      };
      return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
    }

    function delayTone(delay) {
      var value = Number(delay);
      if (!Number.isFinite(value) || value < 0) return '';
      if (value === 0) return 'bad';
      if (value < 200) return 'ok';
      if (value < 500) return 'warn';
      return 'bad';
    }

    function delayText(delay) {
      var value = Number(delay);
      if (!Number.isFinite(value) || value < 0) return '未测';
      if (value === 0) return '超时';
      return value + ' ms';
    }

    function copyText(text) {
      var value = String(text == null ? '' : text);
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(value).then(
          function () {
            return true;
          },
          function () {
            return false;
          }
        );
      }
      return Promise.resolve(false);
    }

    /* -------------------------------------------------------- small pieces */

    function Chip(props) {
      return h(
        'span',
        { className: 'cb-chip', 'data-tone': props.tone || '' },
        props.dot ? h('span', { className: 'cb-dot' }) : null,
        props.children
      );
    }

    function Btn(props) {
      return h(
        'button',
        {
          type: 'button',
          className: 'cb-btn',
          'data-variant': props.variant || '',
          'data-size': props.size || '',
          disabled: Boolean(props.disabled),
          onClick: props.onClick,
          title: props.title || '',
        },
        props.children
      );
    }

    function Notice(props) {
      return h('div', { className: 'cb-notice', 'data-tone': props.tone || '' }, props.children);
    }

    function Sparkline(props) {
      var samples = props.samples || [];
      var field = props.field || 'down';
      if (!samples.length) return h('svg', { className: 'cb-spark', viewBox: '0 0 100 30', preserveAspectRatio: 'none' });
      var max = 0;
      for (var index = 0; index < samples.length; index += 1) max = Math.max(max, Number(samples[index][field]) || 0);
      if (!max) max = 1;
      var step = samples.length > 1 ? 100 / (samples.length - 1) : 100;
      var points = samples
        .map(function (sample, at) {
          var value = Number(sample[field]) || 0;
          var y = 28 - (value / max) * 26;
          return (at * step).toFixed(2) + ',' + y.toFixed(2);
        })
        .join(' ');
      var area = '0,30 ' + points + ' 100,30';
      return h(
        'svg',
        { className: 'cb-spark', viewBox: '0 0 100 30', preserveAspectRatio: 'none', role: 'img' },
        h('polygon', { points: area, fill: props.color || 'var(--dsw-alias-brand-primary,#4d6bfe)', 'fill-opacity': '0.14' }),
        h('polyline', {
          points: points,
          fill: 'none',
          stroke: props.color || '#4d6bfe',
          'stroke-width': '1.4',
          'stroke-linejoin': 'round',
          'vector-effect': 'non-scaling-stroke',
        })
      );
    }

    /* ------------------------------------------------------------- overview */

    function formatDuration(ms) {
      var total = Math.floor((Number(ms) || 0) / 1000);
      if (total <= 0) return '—';
      var hours = Math.floor(total / 3600);
      var minutes = Math.floor((total % 3600) / 60);
      var seconds = total % 60;
      if (hours) return hours + ' 小时 ' + minutes + ' 分';
      if (minutes) return minutes + ' 分 ' + seconds + ' 秒';
      return seconds + ' 秒';
    }

    /**
     * The kernel this panel owns. Starting it is the whole point of this build:
     * no other client needs to be installed, running, or configured.
     */
    function EngineCard(props) {
      var panel = props.snap.enginePanel || {};
      var engine = props.snap.engine || {};
      var sys = props.snap.systemProxy || {};
      var source = engine.source || '';
      var sourceLabel =
        source === 'builtin' ? '面板内置内核' : source === 'verge' ? 'Clash Verge' : source === 'env' ? '外部控制器' : '未连接';
      var running = Boolean(panel.running);
      var tone = running ? 'ok' : engine.reachable ? 'warn' : 'bad';
      var stateText = running ? '运行中' : engine.reachable ? '外部内核' : '未启动';

      var actions = [];
      if (running) {
        actions.push(
          h(Btn, { key: 'restart', disabled: Boolean(props.busy), onClick: function () { props.onAction('engineRestart', {}); } }, '重启内核'),
          h(Btn, { key: 'stop', disabled: Boolean(props.busy), onClick: function () { props.onAction('engineStop', {}); } }, '停止内核')
        );
      } else if (panel.hasBinary) {
        actions.push(
          h(
            Btn,
            {
              key: 'start',
              variant: 'primary',
              disabled: Boolean(props.busy) || !panel.hasProfile,
              title: panel.hasProfile ? '' : '先在「订阅」页导入一份配置',
              onClick: function () {
                props.onAction('engineStart', {});
              },
            },
            props.busy === 'engineStart' ? '启动中…' : '▶ 启动内核'
          )
        );
      }
      actions.push(
        h(Btn, { key: 'subs', onClick: function () { props.goTo('subscriptions'); } }, panel.hasProfile ? '管理订阅' : '去导入订阅')
      );

      return h(
        'div',
        { className: 'cb-panel' },
        h(
          'div',
          { className: 'cb-panelHead' },
          '内核',
          h(Chip, { tone: tone, dot: true }, stateText),
          h('span', { className: 'cb-grow' }),
          h('span', { className: 'cb-small' }, '数据源：' + sourceLabel),
          running ? h('span', { className: 'cb-mono' }, String(engine.target || '')) : null
        ),
        h(
          'div',
          { className: 'cb-panelBody' },
          h(
            'div',
            { className: 'cb-row' },
            actions,
            panel.uptimeMs ? h('span', { className: 'cb-small' }, '已运行 ' + formatDuration(panel.uptimeMs)) : null,
            panel.version ? h('span', { className: 'cb-small' }, 'mihomo ' + panel.version) : null
          ),
          h(
            'div',
            { className: 'cb-facts' },
            fact('混合端口', panel.ports ? String(panel.ports.mixed) : '—'),
            fact('控制器', panel.ports ? '127.0.0.1:' + panel.ports.controller : '—'),
            fact('内核二进制', panel.binary ? String(panel.binary) + '（' + String(panel.source) + '）' : '未找到'),
            fact(
              '系统代理',
              h(
                'span',
                { className: 'cb-inline' },
                h(Chip, { tone: sys.enabled ? 'ok' : '' }, sys.enabled ? '指向' + String(sys.server || '') : '未接管'),
                h(
                  Btn,
                  {
                    size: 'sm',
                    disabled: Boolean(props.busy) || !running,
                    title: running ? '' : '先启动内核',
                    onClick: function () {
                      props.onAction('systemProxy', { value: !sys.enabled });
                    },
                  },
                  sys.enabled ? '关闭' : '开启'
                ),
                sys.ours ? h('span', { className: 'cb-small' }, '停内核时自动还原') : null
              )
            )
          ),
          !panel.hasBinary
            ? h(
                'div',
                { className: 'cb-notice', 'data-tone': 'bad' },
                '没找到 mihomo 内核二进制。放一份到插件的 runtime/ 目录，或设置 DSH_CLASHBOARD_CORE 指向它。'
              )
            : null,
          !panel.hasProfile
            ? h(
                'div',
                { className: 'cb-notice' },
                '还没有订阅。到「订阅」页粘贴订阅链接或整份 YAML，导入后即可启动内核。'
              )
            : null,
          panel.error
            ? h('div', { className: 'cb-notice', 'data-tone': 'bad' }, String(panel.error).slice(0, 400))
            : null
        )
      );
    }

    var GROUP_LABELS = {
      selector: '手动选择',
      fallback: '故障转移',
      urltest: '自动测速',
      loadbalance: '负载均衡',
      relay: '链式代理',
    };
    /** Groups you can actually pick from; everything else picks itself. */
    function isManual(type) {
      return String(type || '').toLowerCase() === 'selector';
    }
    function groupLabel(type) {
      var key = String(type || '').toLowerCase();
      return GROUP_LABELS[key] || String(type || '组');
    }

    /**
     * Who actually carries the traffic.
     *
     * A subscription usually nests groups: `药娘云™-美国优先`(selector) points at
     * `故障转移`(fallback), which points at a real node. Showing any single name
     * leaves the user unable to tell which layer they are looking at, so the
     * entry group is derived from the rules that actually point at a group, and
     * the whole chain is resolved for display.
     */
    function topology(snapshot) {
      var proxies = snapshot.proxies || {};
      var groups = proxies.groups || [];
      var nodes = proxies.nodes || {};
      var byName = {};
      for (var index = 0; index < groups.length; index += 1) byName[groups[index].name] = groups[index];

      var tally = {};
      var rows = (snapshot.rules && snapshot.rules.rows) || [];
      for (var row = 0; row < rows.length; row += 1) {
        var target = rows[row].proxy;
        if (target && byName[target]) tally[target] = (tally[target] || 0) + 1;
      }

      var entry = null;
      var best = 0;
      for (var at = 0; at < groups.length; at += 1) {
        var count = tally[groups[at].name] || 0;
        if (count > best && groups[at].name !== 'GLOBAL') {
          best = count;
          entry = groups[at];
        }
      }
      if (!entry) {
        for (var fallback = 0; fallback < groups.length; fallback += 1) {
          if (groups[fallback].name !== 'GLOBAL') {
            entry = groups[fallback];
            break;
          }
        }
      }
      if (!entry) entry = groups[0] || null;

      return { groups, nodes, byName, tally, entry, ruleCount: best };
    }

    /** Follow `now` links until a real node (or a cycle) is reached. */
    function resolveChain(top, startName) {
      var steps = [];
      var seen = {};
      var current = startName;
      while (current && steps.length < 8) {
        var group = top.byName[current];
        steps.push({ name: current, group: group || null, node: group ? null : top.nodes[current] || null });
        if (!group || seen[current]) break;
        seen[current] = true;
        current = group.now;
      }
      return steps;
    }

    /** The manual group whose choice leads into this one, if any. */
    function parentSelector(top, name) {
      for (var index = 0; index < top.groups.length; index += 1) {
        var group = top.groups[index];
        if (isManual(group.type) && group.now === name) return group;
      }
      return null;
    }

    /** Which group to edit when the user asks to switch: nearest manual one. */
    function switchTarget(top) {
      var entry = top.entry;
      if (!entry) return null;
      if (isManual(entry.type)) return entry;
      return parentSelector(top, entry.name) || entry;
    }

    /* ------------------------------------------------------------- overview */

    function formatDuration(ms) {
      var total = Math.floor((Number(ms) || 0) / 1000);
      if (total <= 0) return '—';
      var hours = Math.floor(total / 3600);
      var minutes = Math.floor((total % 3600) / 60);
      var seconds = total % 60;
      if (hours) return hours + ' 小时 ' + minutes + ' 分';
      if (minutes) return minutes + ' 分 ' + seconds + ' 秒';
      return seconds + ' 秒';
    }

    /**
     * The kernel this panel owns. Starting it is the whole point of this build:
     * no other client needs to be installed, running, or configured.
     */
    function EngineCard(props) {
      var panel = props.snap.enginePanel || {};
      var engine = props.snap.engine || {};
      var sys = props.snap.systemProxy || {};
      var source = engine.source || '';
      var sourceLabel =
        source === 'builtin' ? '面板内置内核' : source === 'verge' ? 'Clash Verge' : source === 'env' ? '外部控制器' : '未连接';
      var running = Boolean(panel.running);
      var tone = running ? 'ok' : engine.reachable ? 'warn' : 'bad';
      var stateText = running ? '运行中' : engine.reachable ? '外部内核' : '未启动';

      var actions = [];
      if (running) {
        actions.push(
          h(Btn, { key: 'restart', disabled: Boolean(props.busy), onClick: function () { props.onAction('engineRestart', {}); } }, '重启内核'),
          h(Btn, { key: 'stop', disabled: Boolean(props.busy), onClick: function () { props.onAction('engineStop', {}); } }, '停止内核')
        );
      } else if (panel.hasBinary) {
        actions.push(
          h(
            Btn,
            {
              key: 'start',
              variant: 'primary',
              disabled: Boolean(props.busy) || !panel.hasProfile,
              title: panel.hasProfile ? '' : '先在「订阅」页导入一份配置',
              onClick: function () {
                props.onAction('engineStart', {});
              },
            },
            props.busy === 'engineStart' ? '启动中…' : '▶ 启动内核'
          )
        );
      }
      actions.push(
        h(Btn, { key: 'subs', onClick: function () { props.goTo('subscriptions'); } }, panel.hasProfile ? '管理订阅' : '去导入订阅')
      );

      return h(
        'div',
        { className: 'cb-panel' },
        h(
          'div',
          { className: 'cb-panelHead' },
          '内核',
          h(Chip, { tone: tone, dot: true }, stateText),
          h('span', { className: 'cb-grow' }),
          h('span', { className: 'cb-small' }, '数据源：' + sourceLabel),
          running ? h('span', { className: 'cb-mono' }, String(engine.target || '')) : null
        ),
        h(
          'div',
          { className: 'cb-panelBody' },
          h(
            'div',
            { className: 'cb-row' },
            actions,
            panel.uptimeMs ? h('span', { className: 'cb-small' }, '已运行 ' + formatDuration(panel.uptimeMs)) : null,
            panel.version ? h('span', { className: 'cb-small' }, 'mihomo ' + panel.version) : null
          ),
          h(
            'div',
            { className: 'cb-facts' },
            fact('混合端口', panel.ports ? String(panel.ports.mixed) : '—'),
            fact('控制器', panel.ports ? '127.0.0.1:' + panel.ports.controller : '—'),
            fact('内核二进制', panel.binary ? String(panel.binary) + '（' + String(panel.source) + '）' : '未找到'),
            fact(
              '系统代理',
              h(
                'span',
                { className: 'cb-inline' },
                h(Chip, { tone: sys.enabled ? 'ok' : '' }, sys.enabled ? '指向' + String(sys.server || '') : '未接管'),
                h(
                  Btn,
                  {
                    size: 'sm',
                    disabled: Boolean(props.busy) || !running,
                    title: running ? '' : '先启动内核',
                    onClick: function () {
                      props.onAction('systemProxy', { value: !sys.enabled });
                    },
                  },
                  sys.enabled ? '关闭' : '开启'
                ),
                sys.ours ? h('span', { className: 'cb-small' }, '停内核时自动还原') : null
              )
            )
          ),
          !panel.hasBinary
            ? h(
                'div',
                { className: 'cb-notice', 'data-tone': 'bad' },
                '没找到 mihomo 内核二进制。放一份到插件的 runtime/ 目录，或设置 DSH_CLASHBOARD_CORE 指向它。'
              )
            : null,
          !panel.hasProfile
            ? h(
                'div',
                { className: 'cb-notice' },
                '还没有订阅。到「订阅」页粘贴订阅链接或整份 YAML，导入后即可启动内核。'
              )
            : null,
          panel.error
            ? h('div', { className: 'cb-notice', 'data-tone': 'bad' }, String(panel.error).slice(0, 400))
            : null
        )
      );
    }

    function primaryGroup(snapshot) {
      var groups = (snapshot.proxies && snapshot.proxies.groups) || [];
      if (!groups.length) return null;
      var byName = function (pattern) {
        for (var index = 0; index < groups.length; index += 1) {
          if (pattern.test(groups[index].name)) return groups[index];
        }
        return null;
      };
      return byName(/^proxy$/i) || byName(/节点|select|proxy/i) || groups[0];
    }

    function Overview(props) {
      var snap = props.snap;
      var busy = props.busy;
      var traffic = snap.traffic || {};
      var config = (snap.verge && snap.verge.config) || {};
      var flags = (snap.verge && snap.verge.flags) || {};
      var profileState = (snap.verge && snap.verge.profiles) || { items: [] };
      var currentProfile = (profileState.items || []).filter(function (item) {
        return item.current;
      })[0];
      var top = useMemo(function () {
        return topology(snap);
      }, [snap]);
      var [swapOpen, setSwapOpen] = React.useState(false);
      var chain = useMemo(function () {
        return top.entry ? resolveChain(top, top.entry.name) : [];
      }, [top]);
      var finalStep = chain.length ? chain[chain.length - 1] : null;
      var target = useMemo(function () {
        return switchTarget(top);
      }, [top]);
      var canSwitch = Boolean(target && isManual(target.type));
      var nodes = canSwitch ? (target.all || []).slice(0, 40) : [];

      return h(
        'div',
        { className: 'cb-page' },
        h(EngineCard, { snap: snap, busy: busy, onAction: props.onAction, goTo: props.goTo }),
        h(
          'div',
          { className: 'cb-cards' },
          h(
            'div',
            { className: 'cb-card' },
            h(
              'div',
              { className: 'cb-cardLabel' },
              h('span', null, '下行速率'),
              h('span', { className: 'cb-grow' }),
              h('span', { className: 'cb-small' }, formatBytes(traffic.totalDown) + ' 累计')
            ),
            h('div', { className: 'cb-big' }, formatRate(traffic.downRate).replace(/\s?\/s$/, ''), h('span', { className: 'cb-unit' }, '/s')),
            h(Sparkline, { samples: traffic.samples, field: 'down', color: 'var(--dsw-alias-brand-primary,#4d6bfe)' })
          ),
          h(
            'div',
            { className: 'cb-card' },
            h(
              'div',
              { className: 'cb-cardLabel' },
              h('span', null, '上行速率'),
              h('span', { className: 'cb-grow' }),
              h('span', { className: 'cb-small' }, formatBytes(traffic.totalUp) + ' 累计')
            ),
            h('div', { className: 'cb-big' }, formatRate(traffic.upRate).replace(/\s?\/s$/, ''), h('span', { className: 'cb-unit' }, '/s')),
            h(Sparkline, { samples: traffic.samples, field: 'up', color: 'var(--dsw-alias-state-success-primary,#20a660)' })
          ),
          h(
            'div',
            { className: 'cb-card' },
            h('div', { className: 'cb-cardLabel' }, '活跃连接'),
            h('div', { className: 'cb-big' }, String((snap.connections && snap.connections.count) || 0)),
            h('div', { className: 'cb-small' }, '点击「连接」查看明细')
          ),
          h(
            'div',
            { className: 'cb-card' },
            h('div', { className: 'cb-cardLabel' }, '规则条数'),
            h('div', { className: 'cb-big' }, String((snap.rules && snap.rules.count) || 0)),
            h('div', { className: 'cb-small' }, '内核当前生效规则')
          )
        ),

        snap.engine && snap.engine.reachable
          ? null
          : h(
              'div',
              { className: 'cb-empty' },
              h('div', { style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary,#1f2329)' } }, '内核还没跑起来'),
              h('div', null, String((snap.engine && snap.engine.error) || '') || '控制器没有应答'),
              h(
                'div',
                null,
                '面板可以自己拉起一个 mihomo：配置、订阅、端口都由面板管理，不需要 Clash Verge 在跑，也不需要你去别的窗口点任何东西。'
              ),
              h(
                'div',
                { className: 'cb-row' },
                h(
                  Btn,
                  {
                    variant: 'primary',
                    disabled: Boolean(busy) || !(snap.enginePanel && snap.enginePanel.hasProfile),
                    title: snap.enginePanel && snap.enginePanel.hasProfile ? '' : '先在「订阅」页导入配置',
                    onClick: function () {
                      props.onAction('engineStart', {});
                    },
                  },
                  '▶ 启动内核'
                ),
                h(
                  Btn,
                  {
                    onClick: function () {
                      props.goTo('subscriptions');
                    },
                  },
                  '导入订阅'
                ),
                h(
                  Btn,
                  {
                    onClick: function () {
                      props.refresh();
                    },
                  },
                  '重新探测'
                ),
                h(
                  Btn,
                  {
                    disabled: Boolean(busy) || flags.externalController === true,
                    onClick: function () {
                      props.onAction('enableController', {});
                    },
                  },
                  '或接到 Clash Verge'
                )
              ),
              h(
                'div',
                { className: 'cb-foot' },
                '当前目标：',
                h('span', { className: 'cb-mono' }, String(snap.target || '')),
                ' · 接到 Verge 需要它在运行且已开 external controller'
              )
            ),

        h(
          'div',
          { className: 'cb-panel' },
          h('div', { className: 'cb-panelHead' }, '出站模式', h('span', { className: 'cb-grow' }), h('span', { className: 'cb-small' }, 'PATCH /configs')),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-seg' },
              ['rule', 'global', 'direct'].map(function (mode) {
                var label = mode === 'rule' ? '规则' : mode === 'global' ? '全局' : '直连';
                return h(
                  'button',
                  {
                    key: mode,
                    type: 'button',
                    className: 'cb-segBtn',
                    'data-active': snap.mode === mode ? '1' : '0',
                    disabled: Boolean(busy) || !(snap.engine && snap.engine.reachable),
                    onClick: function () {
                      props.onAction('mode', { value: mode });
                    },
                  },
                  label
                );
              })
            ),
            h('div', { className: 'cb-small' }, '切换后内核立即生效，连接会按新策略重新匹配。')
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h(
            'div',
            { className: 'cb-panelHead' },
            '当前出口',
            top.entry && top.ruleCount ? h('span', { className: 'cb-small' }, top.ruleCount + ' 条规则指向') : null,
            h('span', { className: 'cb-grow' }),
            canSwitch
              ? h(
                  Btn,
                  {
                    size: 'sm',
                    onClick: function () {
                      setSwapOpen(!swapOpen);
                    },
                  },
                  swapOpen ? '收起' : '换节点'
                )
              : null
          ),
          h(
            'div',
            { className: 'cb-panelBody' },
            top.entry
              ? h(
                  'div',
                  { className: 'cb-panelBody', style: { padding: 0, gap: '8px' } },
                  h(
                    'div',
                    { className: 'cb-exit' },
                    h('span', { className: 'cb-exitName' }, finalStep ? finalStep.name : '—'),
                    finalStep && finalStep.node ? h('span', { className: 'cb-kind' }, String(finalStep.node.type || '')) : null,
                    finalStep && finalStep.node
                      ? h('span', { className: 'cb-delay', 'data-tone': delayTone(finalStep.node.delay) }, delayText(finalStep.node.delay))
                      : null,
                    finalStep && finalStep.node && !finalStep.node.alive ? h(Chip, { tone: 'bad' }, '不可用') : null
                  ),
                  h(
                    'div',
                    { className: 'cb-chain' },
                    chain.map(function (step, index) {
                      var isLast = index === chain.length - 1;
                      return h(
                        'span',
                        { className: 'cb-inline', key: 'step-' + index },
                        index
                          ? h('span', { className: 'cb-arrow', style: { marginRight: '6px' } }, '→')
                          : null,
                        h(
                          'span',
                          { className: 'cb-step', 'data-final': isLast ? '1' : '0' },
                          step.name,
                          step.group
                            ? h(
                                'span',
                                { className: 'cb-kind', 'data-auto': isManual(step.group.type) ? '0' : '1' },
                                groupLabel(step.group.type)
                              )
                            : null
                        )
                      );
                    })
                  ),
                  canSwitch
                    ? h(
                        'div',
                        { className: 'cb-locked' },
                        '换节点改的是「' + target.name + '」（' + groupLabel(target.type) + '）的指向'
                      )
                    : h(
                        'div',
                        { className: 'cb-locked' },
                        '「' + top.entry.name + '」是' + groupLabel(top.entry.type) + '组，由内核按延迟/可用性自动挑，面板只读'
                      ),
                  swapOpen && canSwitch
                    ? h(
                        'div',
                        { className: 'cb-nodes' },
                        nodes.map(function (name) {
                          var sub = top.byName[name];
                          var node = top.nodes[name] || {};
                          return h(
                            'button',
                            {
                              key: name,
                              type: 'button',
                              className: 'cb-node',
                              'data-active': target.now === name ? '1' : '0',
                              disabled: Boolean(busy),
                              onClick: function () {
                                props.onAction('select', { group: target.name, name: name });
                              },
                            },
                            h('span', { className: 'cb-nodeName' }, name),
                            sub
                              ? h(
                                  'span',
                                  { className: 'cb-kind', 'data-auto': isManual(sub.type) ? '0' : '1' },
                                  '组 · ' + groupLabel(sub.type)
                                )
                              : h('span', { className: 'cb-small' }, String(node.type || '')),
                            sub
                              ? h('span', { className: 'cb-small' }, sub.now ? '→ ' + sub.now : '')
                              : h('span', { className: 'cb-delay', 'data-tone': delayTone(node.delay) }, delayText(node.delay))
                          );
                        })
                      )
                    : null
                )
              : h('div', { className: 'cb-small' }, '控制器没有返回代理组；内核可能在启动中。')
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h('div', { className: 'cb-panelHead' }, '运行环境'),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-facts' },
              fact('控制器', snap.engine && snap.engine.reachable ? snap.engine.target + ' · ' + String(snap.engine.ms || 0) + ' ms' : snap.target || '—'),
              fact('内核版本', (snap.engine && snap.engine.version) || '—'),
              fact('混合端口', String((snap.runtime && snap.runtime.mixedPort) || config.mixedPort || '—')),
              fact('TUN 模式', flags.tun ? '已开启（由 Verge 管理）' : '关闭'),
              fact('系统代理', flags.systemProxy ? '已开启（由 Verge 管理）' : '关闭'),
              fact(
                '当前订阅',
                currentProfile ? currentProfile.name || currentProfile.uid : profileState.current || '—'
              ),
              currentProfile && currentProfile.total
                ? fact(
                    '订阅流量',
                    formatBytes(currentProfile.download + currentProfile.upload) + ' / ' + formatBytes(currentProfile.total)
                  )
                : null,
              currentProfile && currentProfile.expire ? fact('到期时间', formatTime(currentProfile.expire)) : null
            )
          )
        )
      );
    }

    function fact(label, value) {
      return h(
        'div',
        { className: 'cb-fact', key: label },
        h('div', { className: 'cb-factLabel' }, label),
        h('div', { className: 'cb-factValue' }, value)
      );
    }

    /* -------------------------------------------------------------- proxies */

    function Proxies(props) {
      var snap = props.snap;
      var [query, setQuery] = React.useState('');
      var [sortByDelay, setSortByDelay] = React.useState(false);
      var top = useMemo(function () {
        return topology(snap);
      }, [snap]);
      var groups = top.groups;
      var nodes = top.nodes;
      var needle = query.trim().toLowerCase();

      var filtered = groups
        .map(function (group) {
          if (needle && group.name.toLowerCase().indexOf(needle) >= 0) return group;
          var matching = (group.all || []).filter(function (name) {
            return !needle || String(name).toLowerCase().indexOf(needle) >= 0;
          });
          if (!matching.length) return null;
          return Object.assign({}, group, { all: matching });
        })
        .filter(Boolean)
        .sort(function (left, right) {
          var rank = function (group) {
            if (top.entry && group.name === top.entry.name) return 0;
            if (group.name === 'GLOBAL') return 3;
            return isManual(group.type) ? 1 : 2;
          };
          return rank(left) - rank(right);
        });

      return h(
        'div',
        { className: 'cb-page' },
        h(
          'div',
          { className: 'cb-pageHead' },
          h('h3', { className: 'cb-pageTitle' }, '代理组与节点'),
          top.entry
            ? h(Chip, null, '规则入口：' + top.entry.name + '（' + groupLabel(top.entry.type) + '）')
            : null,
          h('span', { className: 'cb-grow' }),
          h('input', {
            className: 'cb-input',
            placeholder: '搜索节点或分组',
            value: query,
            onChange: function (event) {
              setQuery(event.target.value);
            },
          }),
          h(
            'label',
            { className: 'cb-inline', style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary,#5a606b)' } },
            h('input', {
              type: 'checkbox',
              checked: sortByDelay,
              onChange: function (event) {
                setSortByDelay(event.target.checked);
              },
            }),
            '按延迟排序'
          )
        ),
        !groups.length
          ? h('div', { className: 'cb-empty' }, '没有代理组。控制器可达但返回空的 proxies —— 内核可能还在加载配置。')
          : h(
              'div',
              { className: 'cb-panel' },
              h(
                'div',
                { className: 'cb-panelBody' },
                filtered.map(function (group) {
                  var list = (group.all || []).slice();
                  var manual = isManual(group.type);
                  var isEntry = Boolean(top.entry && top.entry.name === group.name);
                  var currentIsGroup = Boolean(top.byName[group.now]);
                  if (sortByDelay) {
                    list.sort(function (a, b) {
                      var left = nodes[a] && nodes[a].delay >= 0 ? nodes[a].delay : 9999;
                      var right = nodes[b] && nodes[b].delay >= 0 ? nodes[b].delay : 9999;
                      return left - right;
                    });
                  }
                  return h(
                    'div',
                    { className: 'cb-group', key: group.name },
                    h(
                      'div',
                      { className: 'cb-groupHead' },
                      h(
                        'div',
                        { className: 'cb-groupName' },
                        group.name,
                        isEntry ? h('span', { className: 'cb-entryTag' }, '规则入口') : null,
                        h(
                          'span',
                          { className: 'cb-kind', 'data-auto': manual ? '0' : '1' },
                          groupLabel(group.type)
                        )
                      ),
                      h('span', { className: 'cb-grow' }),
                      h(
                        'span',
                        { className: 'cb-now', title: group.now ? '当前：' + group.now : '' },
                        group.now
                          ? (currentIsGroup ? '↳ ' : '') + group.now
                          : '—'
                      ),
                      manual
                        ? h(
                            Btn,
                            {
                              size: 'sm',
                              disabled: Boolean(props.busy),
                              onClick: function () {
                                props.onAction('delayGroup', { group: group.name });
                              },
                            },
                            '测速'
                          )
                        : null
                    ),
                    manual
                      ? null
                      : h(
                          'div',
                          { className: 'cb-locked', style: { marginTop: '4px' } },
                          '自动组：内核按延迟/可用性自己挑，这里的点选不会生效'
                        ),
                    h(
                      'div',
                      { className: 'cb-nodes' },
                      list.slice(0, 80).map(function (name) {
                        var sub = top.byName[name];
                        var node = nodes[name] || {};
                        return h(
                          'button',
                          {
                            key: name,
                            type: 'button',
                            className: 'cb-node',
                            'data-active': group.now === name ? '1' : '0',
                            disabled: Boolean(props.busy) || !manual,
                            title: manual ? '' : '自动组的成员由内核决定',
                            onClick: function () {
                              if (!manual) return;
                              props.onAction('select', { group: group.name, name: name });
                            },
                          },
                          h('span', { className: 'cb-nodeName' }, name),
                          sub
                            ? h(
                                'span',
                                { className: 'cb-kind', 'data-auto': isManual(sub.type) ? '0' : '1' },
                                '组 · ' + groupLabel(sub.type)
                              )
                            : h('span', { className: 'cb-small' }, String(node.type || '')),
                          sub
                            ? h('span', { className: 'cb-small' }, sub.now ? '→ ' + sub.now : '')
                            : h(
                                'span',
                                { className: 'cb-delay', 'data-tone': delayTone(node.delay) },
                                delayText(node.delay)
                              )
                        );
                      })
                    ),
                    list.length > 80 ? h('div', { className: 'cb-small' }, '仅显示前 80 个节点，用搜索缩小范围。') : null
                  );
                })
              )
            ),
        h(
          'div',
          { className: 'cb-foot' },
          '带实线框的是「手动选择」组，点条目即切换；虚线框是自动组（自动测速 / 故障转移 / 负载均衡），由内核自己挑，面板只显示结果。' +
            '组里出现「组 · xxx」说明这是嵌套：选中它会转交给那个子组去挑节点。'
        )
      );
    }

    /* -------------------------------------------------------- subscriptions */

    function Subscriptions(props) {
      var snap = props.snap;
      var list = snap.profileList || [];
      var active = snap.activeProfile || '';
      var verge = (snap.verge && snap.verge.profiles) || { items: [] };
      var enginePanel = snap.enginePanel || {};
      var [url, setUrl] = React.useState('');
      var [name, setName] = React.useState('');
      var [yaml, setYaml] = React.useState('');
      var [showYaml, setShowYaml] = React.useState(false);
      var [copied, setCopied] = React.useState('');

      var submitUrl = function () {
        var value = url.trim();
        if (!value) return;
        props.onAction('profileAdd', { url: value, name: name.trim() || undefined }).then(function (result) {
          if (result && result.ok) {
            setUrl('');
            setName('');
          }
        });
      };

      var submitYaml = function () {
        var text = yaml.trim();
        if (!text) return;
        props.onAction('profileImport', { text: text, name: name.trim() || undefined }).then(function (result) {
          if (result && result.ok) {
            setYaml('');
            setName('');
            setShowYaml(false);
          }
        });
      };

      return h(
        'div',
        { className: 'cb-page' },
        h(
          'div',
          { className: 'cb-pageHead' },
          h('h3', { className: 'cb-pageTitle' }, '订阅'),
          h(Chip, { tone: enginePanel.hasProfile ? 'ok' : 'warn', dot: true }, enginePanel.hasProfile ? '已配置' : '未配置'),
          h('span', { className: 'cb-grow' }),
          h(Btn, { onClick: function () { props.onAction('open', { which: 'run' }); } }, '打开数据目录')
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h('div', { className: 'cb-panelHead' }, '添加订阅', h('span', { className: 'cb-grow' }), h('span', { className: 'cb-small' }, '在面板里拉取，不经浏览器')),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-row' },
              h('input', {
                className: 'cb-input',
                style: { flex: '1 1 320px' },
                placeholder: '订阅链接 https://… 或 clash://install-config?url=…',
                value: url,
                onChange: function (event) {
                  setUrl(event.target.value);
                },
                onKeyDown: function (event) {
                  if (event.key === 'Enter') submitUrl();
                },
              }),
              h('input', {
                className: 'cb-input',
                style: { flex: '0 1 160px' },
                placeholder: '名称（可选）',
                value: name,
                onChange: function (event) {
                  setName(event.target.value);
                },
              }),
              h(Btn, { variant: 'primary', disabled: Boolean(props.busy) || !url.trim(), onClick: submitUrl }, props.busy === 'profileAdd' ? '拉取中…' : '添加')
            ),
            h(
              'div',
              { className: 'cb-row' },
              h(
                Btn,
                {
                  onClick: function () {
                    setShowYaml(!showYaml);
                  },
                },
                showYaml ? '收起粘贴框' : '或粘贴整份 YAML'
              ),
              !list.length && verge.items && verge.items.length
                ? h(
                    Btn,
                    {
                      disabled: Boolean(props.busy),
                      title: '把 Clash Verge 当前订阅复制一份到面板，之后就不需要它了',
                      onClick: function () {
                        props.onAction('profileFromVerge', {});
                      },
                    },
                    '从 Clash Verge 复制当前订阅'
                  )
                : null,
              h('span', { className: 'cb-small' }, '内容需含 proxies / proxy-groups / proxy-providers')
            ),
            showYaml
              ? h(
                  'div',
                  null,
                  h('textarea', {
                    className: 'cb-input',
                    style: { width: '100%', minHeight: '140px', fontFamily: 'ui-monospace,Consolas,monospace', fontSize: '11px', lineHeight: '17px' },
                    placeholder: 'proxies:/n  - name: …\nproxy-groups:/n  - name: Proxy\n    type: select\nrules:/n  - MATCH,Proxy',
                    value: yaml,
                    onChange: function (event) {
                      setYaml(event.target.value);
                    },
                  }),
                  h(
                    'div',
                    { className: 'cb-row', style: { marginTop: '6px' } },
                    h(Btn, { variant: 'primary', disabled: Boolean(props.busy) || !yaml.trim(), onClick: submitYaml }, props.busy === 'profileImport' ? '导入中…' : '导入这份配置')
                  )
                )
              : null
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h(
            'div',
            { className: 'cb-panelHead' },
            '面板的订阅',
            h('span', { className: 'cb-grow' }),
            h('span', { className: 'cb-small' }, list.length ? list.length + ' 份' : '空')
          ),
          h(
            'div',
            { className: 'cb-panelBody' },
            list.length
              ? list.map(function (item) {
                  var isActive = item.id === active;
                  return h(
                    'div',
                    { className: 'cb-group', key: item.id },
                    h(
                      'div',
                      { className: 'cb-groupHead' },
                      h(
                        'div',
                        { className: 'cb-groupName' },
                        item.name || item.id,
                        isActive ? h(Chip, { tone: 'ok', dot: true }, '内核正在使用') : null,
                        h('span', { className: 'cb-small' }, item.kind === 'remote' ? '远程' : '本地')
                      ),
                      h('span', { className: 'cb-grow' }),
                      h('span', { className: 'cb-small' }, formatTime(item.updated)),
                      h(
                        Btn,
                        {
                          size: 'sm',
                          disabled: Boolean(props.busy) || isActive,
                          onClick: function () {
                            props.onAction('profileActivate', { id: item.id });
                          },
                        },
                        isActive ? '已启用' : '启用'
                      ),
                      h(
                        Btn,
                        {
                          size: 'sm',
                          disabled: Boolean(props.busy) || !item.url,
                          title: item.url ? '重新拉取该订阅' : '本地导入没有来源地址',
                          onClick: function () {
                            props.onAction('profileRefresh', { id: item.id });
                          },
                        },
                        '更新'
                      ),
                      item.url
                        ? h(
                            Btn,
                            {
                              size: 'sm',
                              onClick: function () {
                                copyText(item.url).then(function (ok) {
                                  setCopied(ok ? item.id : '');
                                  setTimeout(function () {
                                    setCopied('');
                                  }, 1600);
                                });
                              },
                            },
                            copied === item.id ? '已复制' : '复制链接'
                          )
                        : null,
                      h(
                        Btn,
                        {
                          size: 'sm',
                          disabled: Boolean(props.busy),
                          onClick: function () {
                            props.onAction('profileRemove', { id: item.id });
                          },
                        },
                        '删除'
                      )
                    ),
                    h(
                      'div',
                      { className: 'cb-small', style: { marginTop: '4px' } },
                      item.url ? h('span', { className: 'cb-mono' }, item.url) : '本地导入',
                      item.size ? ' · ' + formatBytes(item.size) : ''
                    )
                  );
                })
              : h(
                  'div',
                  { className: 'cb-small' },
                  '还没有订阅。上面粘一个链接或 YAML，导入后内核就能启动——整个过程都在 DSH 里，不用打开任何其它客户端。'
                )
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h(
            'div',
            { className: 'cb-panelHead' },
            'Clash Verge 的订阅',
            h('span', { className: 'cb-grow' }),
            h('span', { className: 'cb-small' }, '可选 · 读 profiles.yaml')
          ),
          h(
            'div',
            { className: 'cb-panelBody' },
            verge.items && verge.items.length
              ? verge.items.map(function (item) {
                  return h(
                    'div',
                    { className: 'cb-group', key: item.uid },
                    h(
                      'div',
                      { className: 'cb-groupHead' },
                      h(
                        'div',
                        { className: 'cb-groupName' },
                        item.name || item.uid,
                        item.current ? h(Chip, { tone: 'ok', dot: true }, '当前') : null,
                        h('span', { className: 'cb-small' }, item.type)
                      ),
                      h('span', { className: 'cb-grow' }),
                      h(
                        Btn,
                        {
                          size: 'sm',
                          disabled: Boolean(props.busy) || item.current,
                          onClick: function () {
                            props.onAction('setCurrent', { uid: item.uid });
                          },
                        },
                        item.current ? '已是当前' : '设为当前'
                      )
                    ),
                    item.total > 0
                      ? h(
                          'div',
                          { className: 'cb-small', style: { marginTop: '4px' } },
                          formatBytes(item.download + item.upload) + ' / ' + formatBytes(item.total)
                        )
                      : null
                  );
                })
              : h('div', { className: 'cb-small' }, '没读到 Verge 的 profiles.yaml（未安装或未运行过）。不影响面板自己的订阅。')
          )
        ),

        h(
          'div',
          { className: 'cb-foot' },
          '面板与 Verge 各存各的订阅：启用面板订阅会重建 run/config.yaml 并按需重启内核；Verge 那份只是在它的文件里改 current，需要它自己重启生效。'
        )
      );
    }

    /* ---------------------------------------------------------- connections */

    function Connections(props) {
      var snap = props.snap;
      var rows = (snap.connections && snap.connections.rows) || [];
      var [query, setQuery] = React.useState('');
      var needle = query.trim().toLowerCase();
      var shown = needle
        ? rows.filter(function (row) {
            return (
              row.host.toLowerCase().indexOf(needle) >= 0 ||
              row.rule.toLowerCase().indexOf(needle) >= 0 ||
              row.process.toLowerCase().indexOf(needle) >= 0 ||
              row.chains.join(' ').toLowerCase().indexOf(needle) >= 0
            );
          })
        : rows;

      return h(
        'div',
        { className: 'cb-page' },
        h(
          'div',
          { className: 'cb-pageHead' },
          h('h3', { className: 'cb-pageTitle' }, '连接'),
          h(Chip, null, String((snap.connections && snap.connections.count) || 0) + ' 条'),
          h('span', { className: 'cb-grow' }),
          h('input', {
            className: 'cb-input',
            placeholder: '过滤主机 / 规则 / 进程',
            value: query,
            onChange: function (event) {
              setQuery(event.target.value);
            },
          }),
          h(
            Btn,
            {
              disabled: Boolean(props.busy) || !rows.length,
              onClick: function () {
                props.onAction('closeAll', {});
              },
            },
            '全部关闭'
          )
        ),
        h(
          'div',
          { className: 'cb-panel' },
          rows.length
            ? h(
                'div',
                { className: 'cb-scroll' },
                h(
                  'table',
                  { className: 'cb-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      h('th', null, '主机'),
                      h('th', null, '规则'),
                      h('th', null, '代理链'),
                      h('th', null, '上传'),
                      h('th', null, '下载'),
                      h('th', null, '')
                    )
                  ),
                  h(
                    'tbody',
                    null,
                    shown.slice(0, 120).map(function (row) {
                      return h(
                        'tr',
                        { key: row.id },
                        h(
                          'td',
                          null,
                          h('div', null, row.host || row.destination || '—'),
                          row.process ? h('div', { className: 'cb-small' }, row.process) : null,
                          row.network ? h('div', { className: 'cb-small' }, row.network) : null
                        ),
                        h('td', null, row.rule ? row.rule + (row.rulePayload ? ' ' + row.rulePayload : '') : '—'),
                        h('td', null, row.chains.length ? row.chains.join(' → ') : '—'),
                        h('td', { className: 'cb-num' }, formatBytes(row.upload)),
                        h('td', { className: 'cb-num' }, formatBytes(row.download)),
                        h(
                          'td',
                          null,
                          h(
                            Btn,
                            {
                              size: 'sm',
                              disabled: Boolean(props.busy),
                              onClick: function () {
                                props.onAction('closeConnection', { id: row.id });
                              },
                            },
                            '关闭'
                          )
                        )
                      );
                    })
                  )
                )
              )
            : h(
                'div',
                { className: 'cb-panelBody' },
                h('div', { className: 'cb-small' }, '当前没有活跃连接（或控制器不可达）。打开一个网页再回来看看。')
              )
        ),
        shown.length > 120 ? h('div', { className: 'cb-foot' }, '仅显示前 120 条，已过滤掉 ' + (shown.length - 120) + ' 条。') : null
      );
    }

    /* ---------------------------------------------------------------- rules */

    function Rules(props) {
      var snap = props.snap;
      var rows = (snap.rules && snap.rules.rows) || [];
      var [query, setQuery] = React.useState('');
      var [type, setType] = React.useState('');
      var types = useMemo(function () {
        var seen = {};
        rows.forEach(function (row) {
          if (row.type) seen[row.type] = true;
        });
        return Object.keys(seen).sort();
      }, [rows]);
      var needle = query.trim().toLowerCase();
      var shown = rows.filter(function (row) {
        if (type && row.type !== type) return false;
        if (!needle) return true;
        return (
          row.payload.toLowerCase().indexOf(needle) >= 0 ||
          row.proxy.toLowerCase().indexOf(needle) >= 0 ||
          row.type.toLowerCase().indexOf(needle) >= 0
        );
      });

      return h(
        'div',
        { className: 'cb-page' },
        h(
          'div',
          { className: 'cb-pageHead' },
          h('h3', { className: 'cb-pageTitle' }, '规则'),
          h(Chip, null, String((snap.rules && snap.rules.count) || 0) + ' 条 · 显示 ' + shown.length),
          h('span', { className: 'cb-grow' }),
          h('input', {
            className: 'cb-input',
            placeholder: '搜索域名 / 策略',
            value: query,
            onChange: function (event) {
              setQuery(event.target.value);
            },
          }),
          h(
            'select',
            {
              className: 'cb-input',
              value: type,
              onChange: function (event) {
                setType(event.target.value);
              },
            },
            h('option', { value: '' }, '全部类型'),
            types.map(function (item) {
              return h('option', { key: item, value: item }, item);
            })
          )
        ),
        h(
          'div',
          { className: 'cb-panel' },
          rows.length
            ? h(
                'div',
                { className: 'cb-scroll' },
                h(
                  'table',
                  { className: 'cb-table' },
                  h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, '类型'), h('th', null, '匹配内容'), h('th', null, '策略'))),
                  h(
                    'tbody',
                    null,
                    shown.slice(0, 300).map(function (row, at) {
                      return h(
                        'tr',
                        { key: at },
                        h('td', { className: 'cb-num' }, String(at + 1)),
                        h('td', null, row.type),
                        h('td', null, row.payload),
                        h('td', null, row.proxy)
                      );
                    })
                  )
                )
              )
            : h('div', { className: 'cb-panelBody' }, h('div', { className: 'cb-small' }, '没有规则数据。控制器不可达，或内核还在加载。'))
        ),
        shown.length > 300 ? h('div', { className: 'cb-foot' }, '仅渲染前 300 条，用搜索或类型筛选缩小范围。') : null
      );
    }

    /* ----------------------------------------------------------------- logs */

    function Logs(props) {
      var log = props.log;
      var [level, setLevel] = React.useState('');
      var [paused, setPaused] = React.useState(false);
      var [frozen, setFrozen] = React.useState([]);
      var box = useRef(null);
      var source = paused ? frozen : log.lines || [];
      var lines = source.filter(function (line) {
        if (level && line.level !== level) return false;
        return true;
      });
      useEffect(
        function () {
          if (paused || !box.current) return;
          box.current.scrollTop = box.current.scrollHeight;
        },
        [lines.length, paused]
      );

      return h(
        'div',
        { className: 'cb-page' },
        h(
          'div',
          { className: 'cb-pageHead' },
          h('h3', { className: 'cb-pageTitle' }, '日志'),
          h(Chip, { tone: log.connected ? 'ok' : 'warn', dot: true }, log.connected ? '已连到 /logs' : '未连接'),
          h('span', { className: 'cb-grow' }),
          h(
            'select',
            {
              className: 'cb-input',
              value: level,
              onChange: function (event) {
                setLevel(event.target.value);
              },
            },
            h('option', { value: '' }, '全部级别'),
            h('option', { value: 'info' }, 'info'),
            h('option', { value: 'warning' }, 'warning'),
            h('option', { value: 'error' }, 'error'),
            h('option', { value: 'debug' }, 'debug')
          ),
          h(
            Btn,
            {
              onClick: function () {
                if (paused) setPaused(false);
                else {
                  setFrozen(log.lines || []);
                  setPaused(true);
                }
              },
            },
            paused ? '继续' : '暂停'
          ),
          h(
            Btn,
            {
              onClick: function () {
                props.onClear();
              },
            },
            '清屏'
          )
        ),
        h(
          'div',
          { className: 'cb-panel' },
          h(
            'div',
            { className: 'cb-panelBody', ref: box, style: { maxHeight: '460px', overflow: 'auto', padding: '8px 12px' } },
            lines.length
              ? h(
                  'div',
                  { className: 'cb-log' },
                  lines.map(function (line) {
                    return h(
                      'div',
                      { className: 'cb-logRow', key: line.seq },
                      h('span', { className: 'cb-logTime' }, formatClock(line.at)),
                      h('span', { className: 'cb-logLevel', 'data-level': line.level }, line.level),
                      h('span', { className: 'cb-logMsg' }, line.msg)
                    );
                  })
                )
              : h('div', { className: 'cb-small' }, '还没有日志。内核日志级别设在 silent 时不会输出任何行，可在 Verge 设置里调成 info。')
          )
        ),
        h(
          'div',
          { className: 'cb-foot' },
          '日志直接取自内核的 /logs 流（chunked NDJSON），面板保留最近 400 行；暂停只停止滚动与追加渲染，不断流。'
        )
      );
    }

    /* ------------------------------------------------------------- settings */

    function Settings(props) {
      var snap = props.snap;
      var verge = snap.verge || {};
      var files = verge.files || {};
      var flags = verge.flags || {};
      var config = verge.config || {};
      var [copied, setCopied] = React.useState('');

      var copy = function (label, value) {
        copyText(value).then(function (ok) {
          if (!ok) return;
          setCopied(label);
          setTimeout(function () {
            setCopied('');
          }, 1600);
        });
      };

      var flagRow = function (label, on, note) {
        return h(
          'div',
          { className: 'cb-fact', key: label },
          h('div', { className: 'cb-factLabel' }, label),
          h(
            'div',
            { className: 'cb-factValue' },
            h(Chip, { tone: on ? 'ok' : '' }, on ? '开启' : '关闭'),
            note ? h('span', { className: 'cb-small', style: { marginLeft: '8px' } }, note) : null
          )
        );
      };

      var panel = snap.enginePanel || {};
      var engineSettings = panel.settings || {};

      return h(
        'div',
        { className: 'cb-page' },
        h('h3', { className: 'cb-pageTitle' }, '设置与环境'),

        h(
          'div',
          { className: 'cb-panel' },
          h(
            'div',
            { className: 'cb-panelHead' },
            '面板内核',
            h(Chip, { tone: panel.running ? 'ok' : 'warn', dot: true }, panel.running ? '运行中' : '未运行'),
            h('span', { className: 'cb-grow' }),
            h('span', { className: 'cb-small' }, '面板自己管理，不依赖其它客户端')
          ),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-facts' },
              fact('内核二进制', panel.binary ? h('span', { className: 'cb-mono' }, String(panel.binary) + '（' + String(panel.source) + '）') : '未找到'),
              fact('数据目录', h('span', { className: 'cb-mono' }, String(snap.runDir || ''))),
              fact('混合端口', panel.ports ? String(panel.ports.mixed) : '—'),
              fact('控制器', panel.ports ? '127.0.0.1:' + panel.ports.controller : '—'),
              fact('配置来源', panel.hasProfile ? '面板订阅（run/profiles）' : '还没有订阅'),
              fact('运行时长', panel.uptimeMs ? formatDuration(panel.uptimeMs) : '—'),
              fact(
                '系统代理',
                h(
                  'span',
                  { className: 'cb-inline' },
                  h(Chip, { tone: (snap.systemProxy && snap.systemProxy.enabled) ? 'ok' : '' }, (snap.systemProxy && snap.systemProxy.enabled) ? '指向 ' + String(snap.systemProxy.server || '') : '未接管'),
                  h(
                    Btn,
                    {
                      size: 'sm',
                      disabled: Boolean(props.busy) || !panel.running,
                      onClick: function () {
                        props.onAction('systemProxy', { value: !(snap.systemProxy && snap.systemProxy.enabled) });
                      },
                    },
                    (snap.systemProxy && snap.systemProxy.enabled) ? '关闭' : '开启'
                  )
                )
              ),
              fact(
                '日志级别',
                h(
                  'select',
                  {
                    className: 'cb-input',
                    value: engineSettings.logLevel || 'info',
                    disabled: Boolean(props.busy),
                    onChange: function (event) {
                      props.onAction('engineSettings', { logLevel: event.target.value });
                    },
                  },
                  ['info', 'debug', 'warning', 'error', 'silent'].map(function (level) {
                    return h('option', { key: level, value: level }, level);
                  })
                )
              ),
              fact(
                'IPv6',
                h(
                  'label',
                  { className: 'cb-inline', style: { fontSize: '12px' } },
                  h('input', {
                    type: 'checkbox',
                    checked: Boolean(engineSettings.ipv6),
                    disabled: Boolean(props.busy),
                    onChange: function (event) {
                      props.onAction('engineSettings', { ipv6: event.target.checked });
                    },
                  }),
                  engineSettings.ipv6 ? '开启' : '关闭'
                )
              )
            ),
            h(
              'div',
              { className: 'cb-row' },
              panel.running
                ? h(Btn, { disabled: Boolean(props.busy), onClick: function () { props.onAction('engineRestart', {}); } }, '重启内核')
                : h(Btn, { variant: 'primary', disabled: Boolean(props.busy) || !panel.hasProfile || !panel.hasBinary, onClick: function () { props.onAction('engineStart', {}); } }, '▶ 启动内核'),
              panel.running
                ? h(Btn, { disabled: Boolean(props.busy), onClick: function () { props.onAction('engineStop', {}); } }, '停止内核')
                : null,
              h(Btn, { onClick: function () { props.onAction('open', { which: 'run' }); } }, '打开数据目录'),
              h(Btn, { onClick: props.refresh }, '刷新')
            ),
            h(
              'div',
              { className: 'cb-foot' },
              '内核以独立目录、独立端口启动，TUN 与内置 DNS 被强制关闭；系统代理只在点「开启」时写入，且停止内核或卸载插件会自动还原原值——不会把你留在断网状态。'
            )
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h('div', { className: 'cb-panelHead' }, 'Clash Verge（可选）'),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-facts' },
              fact('配置目录', h('span', { className: 'cb-mono' }, String(verge.home || '未找到'))),
              fact('config.yaml', h('span', { className: 'cb-mono' }, String(files.config || '—'))),
              fact('verge.yaml', h('span', { className: 'cb-mono' }, String(files.verge || '—'))),
              fact('profiles.yaml', h('span', { className: 'cb-mono' }, String(files.profiles || '—'))),
              fact('程序', h('span', { className: 'cb-mono' }, String(files.appExe || '未找到'))),
              fact('内核二进制', h('span', { className: 'cb-mono' }, String(files.coreExe || '未找到'))),
              fact(
                '外部控制器',
                h(
                  'span',
                  { className: 'cb-inline' },
                  h(Chip, { tone: flags.externalController ? 'ok' : 'warn', dot: true }, flags.externalController ? '已开启' : '未开启'),
                  h(Btn, {
                    size: 'sm',
                    disabled: Boolean(props.busy) || flags.externalController === true,
                    onClick: function () {
                      props.onAction('enableController', {});
                    },
                  }, flags.externalController ? '无需修改' : '打开开关')
                )
              ),
              fact(
                '控制器地址',
                h(
                  'span',
                  { className: 'cb-inline' },
                  h('span', { className: 'cb-mono' }, String(config.controller || '—')),
                  h(Btn, { size: 'sm', onClick: function () { copy('controller', 'http://' + (config.controller || '')); } }, copied === 'controller' ? '已复制' : '复制')
                )
              ),
              fact('secret', String(config.secret || '') ? (config.secretSet ? '已设置' : '仍是默认值 set-your-secret') : '未设置')
            ),
            h(
              'div',
              { className: 'cb-row', style: { marginTop: '4px' } },
              h(Btn, { onClick: function () { props.onAction('open', { which: 'home' }); } }, '打开配置目录'),
              h(Btn, { onClick: function () { props.onAction('open', { which: 'profiles' }); } }, '打开订阅目录'),
              h(Btn, { onClick: function () { props.onAction('open', { which: 'logs' }); } }, '打开日志目录'),
              h(Btn, { onClick: props.refresh, disabled: Boolean(props.busy) }, '重新读取')
            )
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h(
            'div',
            { className: 'cb-panelHead' },
            'Verge 侧开关',
            h('span', { className: 'cb-grow' }),
            h('span', { className: 'cb-small' }, '只读 · 由 Clash Verge 管理')
          ),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-facts' },
              flagRow('TUN 模式', flags.tun, flags.tun ? '流量走虚拟网卡' : ''),
              flagRow('系统代理', flags.systemProxy, flags.systemProxy ? '写入系统 Internet 设置' : ''),
              flagRow('开机自启', flags.autoLaunch),
              flagRow('静默启动', flags.silentStart),
              flagRow('代理守卫', flags.proxyGuard),
              flagRow('允许局域网', flags.allowLan),
              flagRow('IPv6', flags.ipv6),
              flagRow('主题 / 语言', true, (flags.theme || '—') + ' / ' + (flags.language || '—'))
            ),
            h(
              'div',
              { className: 'cb-foot' },
              '这些开关归 Clash Verge 自己管：面板只保证「跟你看到的一致」。要在面板里改，需要写 verge.yaml 并重启 Verge，' +
                '而 Verge 退出时会整份回写，容易互相覆盖 —— 所以这里刻意做成只读。'
            )
          )
        ),

        h(
          'div',
          { className: 'cb-panel' },
          h('div', { className: 'cb-panelHead' }, '面板负责什么'),
          h(
            'div',
            { className: 'cb-panelBody' },
            h(
              'div',
              { className: 'cb-facts' },
              fact('实时读取', '内核 /proxies、/connections、/rules、/configs、/logs'),
              fact('写操作', '切节点、测速、出站模式、关闭连接（都走控制器 API）'),
              fact('写文件', '仅「设为当前订阅」与「开启外部控制器」两处，写前自动备份'),
              fact('不碰', '系统代理注册表、TUN 网卡、Verge 的 GUI 进程')
            )
          )
        )
      );
    }

    /* ---------------------------------------------------------------- panel */

    function ClashPanel(props) {
      var [snap, setSnap] = useState(null);
      var [loadError, setLoadError] = useState('');
      var [busy, setBusy] = useState('');
      var [notice, setNotice] = useState(null);
      var [view, setView] = useState('overview');
      var [log, setLog] = useState({ seq: 0, lines: [], connected: false, failures: 0 });
      var alive = useRef(true);
      var logSeq = useRef(0);

      var refresh = function () {
        return requestJson(API + '/api/snapshot').then(function (json) {
          if (!alive.current) return;
          if (json && json.ok) {
            setSnap(json);
            setLoadError('');
          } else {
            setLoadError(String((json && json.error) || '快照请求失败'));
          }
        });
      };

      useEffect(function () {
        alive.current = true;
        void refresh();
        var timer = setInterval(function () {
          if (typeof document !== 'undefined' && document.hidden) return;
          void refresh();
        }, 3000);
        return function () {
          alive.current = false;
          clearInterval(timer);
        };
      }, []);

      useEffect(
        function () {
          if (view !== 'logs') return undefined;
          var pull = function () {
            requestJson(API + '/api/logs?since=' + String(logSeq.current)).then(function (json) {
              if (!alive.current || !json || json.ok !== true) return;
              var incoming = Array.isArray(json.lines) ? json.lines : [];
              logSeq.current = Number(json.seq) || logSeq.current;
              setLog(function (previous) {
                var merged = previous.lines.concat(incoming);
                if (merged.length > 400) merged = merged.slice(merged.length - 400);
                return { seq: json.seq || previous.seq, lines: merged, connected: Boolean(json.connected), failures: json.failures || 0 };
              });
            });
          };
          // Open the tab → show the buffered tail at once, then keep pulling.
          void pull();
          var timer = setInterval(pull, 2000);
          return function () {
            clearInterval(timer);
          };
        },
        [view]
      );

      var onAction = function (action, payload) {
        setBusy(action);
        return act(action, payload)
          .then(function (result) {
            if (!alive.current) return result;
            if (result && result.ok) {
              setNotice({ tone: 'ok', text: result.note || '已执行' });
              if (typeof result.delay === 'number') {
                setNotice({ tone: 'ok', text: '延迟 ' + (result.delay || '超时') + ' ms' });
              }
              if (result.delays) {
                var count = Object.keys(result.delays).length;
                setNotice({ tone: 'ok', text: '测速完成，' + count + ' 个节点' });
              }
            } else {
              setNotice({ tone: 'bad', text: String((result && result.error) || '执行失败') });
            }
            void refresh();
            return result;
          })
          .finally(function () {
            if (alive.current) setBusy('');
          });
      };

      var onBack = function () {
        if (props && typeof props.onBack === 'function') props.onBack();
      };

      var engine = (snap && snap.engine) || {};
      var statusChip = engine.reachable
        ? h(Chip, { tone: 'ok', dot: true }, (engine.version ? 'v' + engine.version : '控制器') + ' · ' + String(engine.ms || 0) + 'ms')
        : h(Chip, { tone: 'bad', dot: true }, snap ? '控制器未连接' : '载入中');

      var body = null;
      if (!snap) {
        body = h('div', { className: 'cb-empty' }, loadError || '正在读取 Clash Verge 状态…');
      } else if (view === 'overview') {
        body = h(Overview, {
          snap: snap,
          busy: busy,
          onAction: onAction,
          refresh: refresh,
          goTo: function (next) {
            setView(next);
          },
        });
      } else if (view === 'proxies') {
        body = h(Proxies, { snap: snap, busy: busy, onAction: onAction });
      } else if (view === 'subscriptions') {
        body = h(Subscriptions, { snap: snap, busy: busy, onAction: onAction });
      } else if (view === 'connections') {
        body = h(Connections, { snap: snap, busy: busy, onAction: onAction });
      } else if (view === 'rules') {
        body = h(Rules, { snap: snap });
      } else if (view === 'settings') {
        body = h(Settings, { snap: snap, busy: busy, onAction: onAction, refresh: refresh });
      } else {
        body = h(Logs, {
          log: log,
          onClear: function () {
            setLog({ seq: log.seq, lines: [], connected: log.connected, failures: log.failures });
          },
        });
      }

      return h(
        'div',
        { className: 'cb-root' },
        h(
          'div',
          { className: 'cb-top' },
          h(
            'div',
            { className: 'cb-grow' },
            h(
              'h2',
              { className: 'cb-title' },
              'Clash 控制台',
              h('span', { className: 'cb-small', style: { marginLeft: '8px', fontWeight: 400 } }, 'Clash Verge · mihomo')
            ),
            h('p', { className: 'cb-sub' }, '左栏一个入口，看内核真实状态：节点、规则、连接、流量。所有写操作都走 mihomo 控制器 API。')
          ),
          statusChip,
          snap && snap.mode ? h(Chip, null, '模式 ' + snap.mode) : null,
          h(Btn, { onClick: onBack }, '返回对话')
        ),
        notice
          ? h(
              Notice,
              { tone: notice.tone },
              h('span', { className: 'cb-grow' }, notice.text),
              h(
                'button',
                {
                  type: 'button',
                  className: 'cb-btn',
                  'data-size': 'sm',
                  'data-variant': 'ghost',
                  onClick: function () {
                    setNotice(null);
                  },
                },
                '关闭'
              )
            )
          : null,
        h(
          'div',
          { className: 'cb-shell' },
          h(
            'nav',
            { className: 'cb-rail' },
            VIEWS.map(function (item) {
              var count = '';
              if (item.id === 'connections' && snap) count = String((snap.connections && snap.connections.count) || '');
              if (item.id === 'rules' && snap) count = String((snap.rules && snap.rules.count) || '');
              if (item.id === 'proxies' && snap) count = String(((snap.proxies && snap.proxies.groups) || []).length);
              return h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: 'cb-railBtn',
                  'data-active': view === item.id ? '1' : '0',
                  onClick: function () {
                    setView(item.id);
                  },
                },
                h('span', { className: 'cb-railGlyph' }, item.glyph),
                item.label,
                count ? h('span', { className: 'cb-railCount' }, count) : null
              );
            })
          ),
          body
        )
      );
    }

    /* -------------------------------------------------------------- sidebar */

    /** Sidebar glyph: three faders — the console is a set of live knobs. */
    function ClashIcon(props) {
      var size = (props && props.size) || 16;
      var active = Boolean(props && props.active);
      var stroke = active ? 1.7 : 1.4;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: stroke,
          strokeLinecap: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', { d: 'M2 4.5h12M2 8h12M2 11.5h12', opacity: '0.55' }),
        h('circle', { cx: '5.2', cy: '4.5', r: '1.8', fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: '10.6', cy: '8', r: '1.8', fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: '7.0', cy: '11.5', r: '1.8', fill: 'currentColor', stroke: 'none' })
      );
    }

    function apply(ctx) {
      if (typeof ctx.effect === 'function') ctx.effect(installStyles);
      else installStyles();

      if (!ctx || !ctx.slots || typeof ctx.slots.register !== 'function') {
        console.warn('[dsh-clashboard] slot service unavailable; sidebar entry skipped');
        return;
      }

      var onBack = function () {
        try {
          ctx.layout.selectPanel(null);
        } catch (error) {
          try {
            ctx.layout.selectPanel('conversation');
          } catch (inner) {
            /* no layout service: the panel simply stays open */
          }
        }
      };

      ctx.slots.inject('main', function () {
        return ctx.slots.register(
          { name: 'main', key: PANEL_ID, inject: function () { return { onBack: onBack }; } },
          ClashPanel
        );
      });

      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: PANEL_LABEL },
          ClashIcon
        );
      });
    }

    exports.apply = apply;
    exports.inject = ['slots', 'layout'];
    return module.exports;
  },
});
