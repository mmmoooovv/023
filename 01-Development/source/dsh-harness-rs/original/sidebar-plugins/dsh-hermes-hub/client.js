/**
 * dsh-hermes-hub — browser half.
 *
 * One sidebar row + one full-width panel. Four views:
 *
 *   概览    KPI + every module as a card/button
 *   Hermes  8 modules, each with the whitelisted CLI actions as buttons
 *   Codex   10 reproduced features (patch, policy, sessions, usage, …)
 *   矩阵    Hermes vs DSH capability table with the gaps marked
 *
 * Shipped as a lazy-CJS factory in the shape the DSH module loader expects;
 * `react` resolves from the shared browser module table.
 */
window.__ModuleLoader__.load({
  id: 'dsh-hermes-hub',
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    var React = require('react');
    var h = React.createElement;

    var PANEL_ID = 'dsh-hermes-hub';
    var PANEL_LABEL = '模块中枢';
    var PANEL_ORDER = 21;
    var API = '/dsh-hermes-hub';

    /* ------------------------------------------------------------- styles */

    var CSS = [
      '.hub-root{box-sizing:border-box;display:flex;flex-direction:column;gap:16px;height:100%;padding:20px 24px 28px;overflow:auto;color:var(--dsw-alias-label-primary,#1f2329);background:var(--dsw-alias-bg-base,transparent);font-size:13px}',
      '.hub-head{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap}',
      '.hub-title{margin:0;font-size:19px;line-height:28px;font-weight:650;letter-spacing:.2px;display:flex;align-items:center;gap:9px}',
      '.hub-sub{margin:3px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-grow{flex:1 1 auto;min-width:0}',
      '.hub-chips{display:flex;gap:6px;flex-wrap:wrap}',
      '.hub-chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 10px;font-size:11.5px;line-height:18px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#5a606b);white-space:nowrap}',
      '.hub-chip[data-tone="ok"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#20a660) 16%,transparent);color:var(--dsw-alias-state-success-primary,#1c8a52)}',
      '.hub-chip[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d69600) 18%,transparent);color:var(--dsw-alias-state-warn-primary,#9a6b00)}',
      '.hub-chip[data-tone="bad"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64444) 16%,transparent);color:var(--dsw-alias-state-error-primary,#b23b3b)}',
      '.hub-dot{width:7px;height:7px;border-radius:50%;background:currentColor;display:inline-block}',
      '.hub-tabs{display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));align-self:flex-start;flex-wrap:wrap}',
      '.hub-tab{appearance:none;border:0;border-radius:9px;padding:7px 15px;font-size:12.5px;line-height:18px;cursor:pointer;background:transparent;color:var(--dsw-alias-label-secondary,#5a606b);font-weight:550}',
      '.hub-tab[data-active="1"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);box-shadow:0 1px 2px rgba(0,0,0,.12)}',
      '.hub-seg{display:inline-flex;padding:3px;border-radius:9px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.06));gap:3px}',
      '.hub-segBtn{appearance:none;border:0;background:transparent;border-radius:7px;padding:4px 10px;font-size:11.5px;line-height:17px;cursor:pointer;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-segBtn[data-active="1"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12)}',
      '.hub-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}',
      '@media (min-width:980px){.hub-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '.hub-kpi{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;padding:13px 15px;background:var(--dsw-alias-bg-layer-1,#fff);display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.hub-kpiLabel{font-size:11.5px;color:var(--dsw-alias-label-secondary,#5a606b);display:flex;align-items:center;gap:6px}',
      '.hub-kpiValue{font-size:21px;line-height:26px;font-weight:680;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.hub-kpiNote{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#5a606b);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.hub-section{display:flex;flex-direction:column;gap:10px}',
      '.hub-sectionHead{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.hub-h2{margin:0;font-size:14px;line-height:22px;font-weight:640}',
      '.hub-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary,#5a606b);line-height:17px}',
      '.hub-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(232px,1fr));gap:11px}',
      '.hub-card{position:relative;appearance:none;text-align:left;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;padding:13px 14px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;cursor:pointer;display:flex;flex-direction:column;gap:9px;transition:border-color .14s ease,transform .14s ease;overflow:hidden}',
      '.hub-card:hover{border-color:var(--dsw-alias-brand-primary,#4d6bfe);transform:translateY(-1px)}',
      '.hub-card[data-active="1"]{border-color:var(--dsw-alias-brand-primary,#4d6bfe);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 18%,transparent)}',
      '.hub-cardTop{display:flex;align-items:center;gap:10px}',
      '.hub-mark{flex:0 0 auto;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:#fff}',
      '.hub-cardTitle{font-size:13.5px;font-weight:640;line-height:19px}',
      '.hub-cardSub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-cardFoot{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:10.5px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-split{display:grid;grid-template-columns:214px minmax(0,1fr);gap:14px;align-items:start}',
      '@media (max-width:900px){.hub-split{grid-template-columns:1fr}}',
      '.hub-rail{display:flex;flex-direction:column;gap:3px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;padding:6px;background:var(--dsw-alias-bg-layer-1,#fff)}',
      '.hub-railItem{appearance:none;border:0;background:transparent;border-radius:9px;padding:8px 10px;display:flex;align-items:center;gap:9px;cursor:pointer;color:inherit;text-align:left;font-size:12.5px;line-height:18px}',
      '.hub-railItem:hover{background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05))}',
      '.hub-railItem[data-active="1"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 14%,transparent);font-weight:600}',
      '.hub-pane{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;padding:15px 17px;background:var(--dsw-alias-bg-layer-1,#fff);display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.hub-paneHead{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}',
      '.hub-paneTitle{margin:0;font-size:15.5px;line-height:23px;font-weight:650}',
      '.hub-why{margin:0;font-size:12px;line-height:19px;color:var(--dsw-alias-label-secondary,#5a606b);border-left:2px solid var(--dsw-alias-brand-primary,#4d6bfe);padding-left:10px}',
      '.hub-actions{display:flex;flex-wrap:wrap;gap:7px}',
      '.hub-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:9px;padding:7px 12px;font-size:12px;line-height:17px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}',
      '.hub-btn:hover{border-color:var(--dsw-alias-brand-primary,#4d6bfe)}',
      '.hub-btn[data-primary="1"]{background:var(--dsw-alias-brand-primary,#4d6bfe);border-color:transparent;color:#fff;font-weight:600}',
      '.hub-btn[data-kind="danger"]{color:var(--dsw-alias-state-error-primary,#d64444);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d64444) 45%,transparent)}',
      '.hub-btn[data-armed="1"]{background:var(--dsw-alias-state-error-primary,#d64444);color:#fff;border-color:transparent}',
      '.hub-btn[disabled]{opacity:.5;cursor:not-allowed}',
      '.hub-form{display:flex;flex-direction:column;gap:9px;border:1px dashed var(--dsw-alias-border-l1,rgba(0,0,0,.16));border-radius:12px;padding:12px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.02))}',
      '.hub-field{display:flex;flex-direction:column;gap:4px}',
      '.hub-label{font-size:11.5px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-input,.hub-area{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.16));border-radius:8px;padding:6px 9px;font-size:12.5px;line-height:19px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font-family:inherit}',
      '.hub-area{min-height:78px;resize:vertical;font-family:ui-monospace,Consolas,monospace;font-size:12px}',
      '.hub-input:focus,.hub-area:focus{outline:none;border-color:var(--dsw-alias-brand-primary,#4d6bfe)}',
      '.hub-check{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--dsw-alias-label-primary,#1f2329)}',
      '.hub-out{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:12px;overflow:hidden}',
      '.hub-outHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 11px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));font-size:11.5px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-outBody{padding:10px 11px;max-height:360px;overflow:auto}',
      '.hub-pre{margin:0;font-family:ui-monospace,Consolas,monospace;font-size:11.5px;line-height:18px;white-space:pre-wrap;word-break:break-word}',
      '.hub-table{width:100%;border-collapse:collapse;font-size:11.5px}',
      '.hub-table th,.hub-table td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));vertical-align:top}',
      '.hub-table th{font-weight:600;color:var(--dsw-alias-label-secondary,#5a606b);white-space:nowrap;position:sticky;top:0;background:var(--dsw-alias-bg-layer-1,#fff)}',
      '.hub-table tr:last-child td{border-bottom:0}',
      '.hub-mono{font-family:ui-monospace,Consolas,monospace}',
      '.hub-empty{padding:16px;text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-err{color:var(--dsw-alias-state-error-primary,#d64444)}',
      '.hub-badge{font-size:10.5px;line-height:16px;padding:1px 7px;border-radius:999px;border:1px solid currentColor;opacity:.9;white-space:nowrap}',
      '.hub-badge[data-v="gap"]{color:var(--dsw-alias-state-error-primary,#d64444)}',
      '.hub-badge[data-v="partial"]{color:var(--dsw-alias-state-warn-primary,#d69600)}',
      '.hub-badge[data-v="parity"]{color:var(--dsw-alias-state-success-primary,#20a660)}',
      '.hub-badge[data-v="dsh"]{color:var(--dsw-alias-brand-primary,#4d6bfe)}',
      '.hub-matrixWrap{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:14px;overflow:auto;max-height:calc(100vh - 260px);background:var(--dsw-alias-bg-layer-1,#fff)}',
      '.hub-matrix{width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed}',
      '.hub-matrix th,.hub-matrix td{text-align:left;padding:8px 11px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));vertical-align:top;word-break:break-word}',
      '.hub-matrix th{position:sticky;top:0;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));font-weight:600;font-size:11.5px;color:var(--dsw-alias-label-secondary,#5a606b);z-index:1}',
      '.hub-matrix th:nth-child(1),.hub-matrix td:nth-child(1){width:20%}',
      '.hub-matrix th:nth-child(2),.hub-matrix td:nth-child(2){width:29%}',
      '.hub-matrix th:nth-child(3),.hub-matrix td:nth-child(3){width:29%}',
      '.hub-matrix th:nth-child(4),.hub-matrix td:nth-child(4){width:9%}',
      '.hub-matrix th:nth-child(5),.hub-matrix td:nth-child(5){width:13%}',
      '.hub-state{display:flex;gap:7px;align-items:flex-start;font-size:11.5px;line-height:17px}',
      '.hub-stateDot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;margin-top:5px;background:currentColor}',
      '.hub-state[data-s="full"]{color:var(--dsw-alias-state-success-primary,#1c8a52)}',
      '.hub-state[data-s="partial"]{color:var(--dsw-alias-state-warn-primary,#9a6b00)}',
      '.hub-state[data-s="none"]{color:var(--dsw-alias-state-error-primary,#b23b3b)}',
      '.hub-stateText{color:var(--dsw-alias-label-primary,#1f2329);flex:1 1 auto;min-width:0}',
      '.hub-matrix td[data-area="1"]{font-weight:600;min-width:190px}',
      '.hub-note{font-size:10.5px;line-height:16px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-barRow{display:flex;align-items:center;gap:8px;font-size:11.5px}',
      '.hub-barTrack{flex:1 1 auto;height:7px;border-radius:4px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.07));overflow:hidden}',
      '.hub-barFill{height:100%;border-radius:4px;background:var(--dsw-alias-brand-primary,#4d6bfe)}',
      '.hub-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.hub-cwd{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#5a606b)}',
      '.hub-cwd input{width:250px;max-width:48vw}',
      '.hub-sep{width:1px;height:16px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.12))}',
      '.hub-scroll{max-height:260px;overflow:auto}',
      '.hub-lines{display:flex;flex-direction:column;gap:6px}',
      '.hub-line{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.09));border-radius:10px;padding:8px 10px;display:flex;gap:9px;align-items:flex-start;font-size:12px;line-height:18px}',
      '.hub-lineBody{min-width:0;flex:1 1 auto;word-break:break-word}',
    ].join('\n');

    /* -------------------------------------------------------------- icons */

    var ICONS = {
      send: ['M4 12 20 4l-7 16-2.2-5.8z'],
      board: ['M4 5h4v14H4z', 'M10 5h4v9h-4z', 'M16 5h4v6h-4z'],
      clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7.5V12l3.2 1.9'],
      archive: ['M4 8h16v11H4z', 'M3 4h18v4H3z', 'M9.5 12h5'],
      spark: ['M12 3.2l1.9 5.3 5.3 1.9-5.3 1.9L12 17.6l-1.9-5.3L4.8 10.4l5.3-1.9z'],
      pulse: ['M3 12h3.6l2-5.4 3 11 2.2-5.6H21'],
      shield: ['M12 3.2l7 2.8v5.6c0 4.8-3.4 7.9-7 9.2-3.6-1.3-7-4.4-7-9.2V6z'],
      bolt: ['M13.4 3 5.8 13.6h5.3L11 21l7.4-10.8h-5.2z'],
      patch: ['M4 4h16v16H4z', 'M12 8.2v7.6', 'M8.2 12h7.6'],
      doc: ['M7 3h7.2L19 7.8V21H7z', 'M14 3v5h5'],
      terminal: ['M4 5h16v14H4z', 'M7.5 10l2.6 1.9-2.6 1.9', 'M13 14h4'],
      plug: ['M9 3v5', 'M15 3v5', 'M6.6 8h10.8v3.2a5.4 5.4 0 0 1-10.8 0z', 'M12 16.6V21'],
      cpu: ['M7 7h10v10H7z', 'M12 3v3.2', 'M12 17.8V21', 'M3 12h3.2', 'M17.8 12H21'],
      chart: ['M4 20V5', 'M4 20h16', 'M8 17v-4.6', 'M12 17V9.4', 'M16 17v-7'],
      slash: ['M14.6 4 9.4 20', 'M5 9.2h5.2', 'M13.8 14.8H19'],
      gear: ['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M12 3v2.2', 'M12 18.8V21', 'M3 12h2.2', 'M18.8 12H21', 'M5.6 5.6 7.2 7.2', 'M16.8 16.8l1.6 1.6', 'M18.4 5.6 16.8 7.2', 'M7.2 16.8 5.6 18.4'],
      hub: ['M12 15.1a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2z', 'M12 3.4a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 'M19.4 7.7a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 'M19.4 16.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 'M12 20.6a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z', 'M4.6 16.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 'M4.6 7.7a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z', 'M12 6.8v2', 'M13.6 9.6l3.9-2.7', 'M13.5 13.3l4 2.3', 'M12 17.2v2', 'M10.5 13.3l-4 2.3', 'M10.4 9.6 6.5 6.9'],
    };

    function Icon(props) {
      var paths = ICONS[props.name] || ICONS.hub;
      var size = props.size || 16;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: props.weight || 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        paths.map(function (d, index) {
          return h('path', { key: index, d: d });
        })
      );
    }

    /* ------------------------------------------------------------ helpers */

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
              json = { ok: false, error: text.slice(0, 300) || '非 JSON 响应' };
            }
            return { status: response.status, json: json || {} };
          });
        })
        .catch(function (error) {
          return { status: 0, json: { ok: false, error: String((error && error.message) || error) } };
        });
    }

    function apiGet(path) {
      return requestJson(API + path).then(function (result) {
        return result.json;
      });
    }

    function apiPost(path, body) {
      return requestJson(API + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      }).then(function (result) {
        return result.json;
      });
    }

    function fmtNumber(value) {
      var number = Number(value);
      if (!isFinite(number)) return '—';
      if (Math.abs(number) >= 1000000) return (number / 1000000).toFixed(1) + 'M';
      if (Math.abs(number) >= 10000) return (number / 1000).toFixed(1) + 'k';
      return String(number);
    }

    function fmtBytes(value) {
      var bytes = Number(value) || 0;
      if (bytes < 1024) return Math.round(bytes) + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
      return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    }

    function fmtTime(value) {
      if (!value) return '—';
      var date = new Date(value);
      if (isNaN(date.getTime())) return String(value);
      var pad = function (n) {
        return n < 10 ? '0' + n : String(n);
      };
      return (
        date.getFullYear() +
        '-' +
        pad(date.getMonth() + 1) +
        '-' +
        pad(date.getDate()) +
        ' ' +
        pad(date.getHours()) +
        ':' +
        pad(date.getMinutes())
      );
    }

    function short(value, max) {
      var text = String(value === undefined || value === null ? '' : value);
      if (text.length <= max) return text;
      return text.slice(0, max) + '…';
    }

    /* --------------------------------------------------------- primitives */

    function Chip(props) {
      return h(
        'span',
        { className: 'hub-chip', 'data-tone': props.tone || '' },
        props.dot ? h('span', { className: 'hub-dot' }) : null,
        props.children
      );
    }

    function Btn(props) {
      return h(
        'button',
        {
          type: 'button',
          className: 'hub-btn',
          'data-primary': props.primary ? '1' : undefined,
          'data-kind': props.kind || undefined,
          'data-armed': props.armed ? '1' : undefined,
          disabled: props.disabled,
          title: props.title || undefined,
          onClick: props.onClick,
        },
        props.icon ? h(Icon, { name: props.icon, size: 14 }) : null,
        props.children
      );
    }

    function Field(props) {
      var field = props.field;
      var value = props.value;
      var onChange = props.onChange;
      if (field.type === 'bool') {
        return h(
          'label',
          { className: 'hub-check' },
          h('input', { type: 'checkbox', checked: Boolean(value), onChange: function (event) { onChange(event.target.checked); } }),
          field.label
        );
      }
      if (field.type === 'long') {
        return h(
          'label',
          { className: 'hub-field' },
          h('span', { className: 'hub-label' }, field.label, field.required ? ' *' : ''),
          h('textarea', {
            className: 'hub-area',
            value: value || '',
            placeholder: field.placeholder || '',
            onChange: function (event) { onChange(event.target.value); },
          })
        );
      }
      return h(
        'label',
        { className: 'hub-field' },
        h('span', { className: 'hub-label' }, field.label, field.required ? ' *' : ''),
        h('input', {
          className: 'hub-input',
          type: field.type === 'number' ? 'number' : 'text',
          min: field.min,
          max: field.max,
          value: value === undefined || value === null ? '' : value,
          placeholder: field.placeholder || '',
          onChange: function (event) { onChange(field.type === 'number' ? event.target.value : event.target.value); },
        })
      );
    }

    function OutBlock(props) {
      var result = props.result;
      if (!result) return null;
      var argv = Array.isArray(result.argv) ? result.argv.slice(1).join(' ') : '';
      var body = null;

      if (result.error) {
        body = h('pre', { className: 'hub-pre hub-err' }, String(result.error));
      } else if (result.shape === 'table') {
        body = h(DataTable, { rows: result.json, max: 200 });
      } else if (result.shape === 'json') {
        body = h('pre', { className: 'hub-pre' }, JSON.stringify(result.json, null, 2));
      } else {
        var text = result.stdout && result.stdout.trim() ? result.stdout : result.stderr || '(无输出)';
        body = h('pre', { className: 'hub-pre' }, text);
      }

      return h(
        'div',
        { className: 'hub-out' },
        h(
          'div',
          { className: 'hub-outHead' },
          h('span', { className: 'hub-mono' }, short(argv, 90) || result.label || result.action || 'result'),
          result.code !== undefined ? h(Chip, { tone: result.ok ? 'ok' : 'bad', dot: true }, 'exit ' + result.code) : null,
          result.ms !== undefined ? h('span', null, result.ms + ' ms') : null,
          result.timedOut ? h(Chip, { tone: 'warn' }, '超时') : null,
          result.rows !== undefined ? h('span', null, result.rows + ' 行') : null
        ),
        h('div', { className: 'hub-outBody' }, body)
      );
    }

    function cell(value) {
      if (value === null || value === undefined) return '—';
      if (typeof value === 'object') return short(JSON.stringify(value), 120);
      if (typeof value === 'boolean') return value ? '是' : '否';
      return short(String(value), 160);
    }

    function DataTable(props) {
      var rows = Array.isArray(props.rows) ? props.rows : [];
      if (!rows.length) return h('div', { className: 'hub-empty' }, '没有数据');
      var keys = [];
      rows.slice(0, 6).forEach(function (row) {
        if (row && typeof row === 'object') {
          Object.keys(row).forEach(function (key) {
            if (keys.indexOf(key) < 0 && keys.length < 8) keys.push(key);
          });
        }
      });
      if (!keys.length) {
        return h(
          'div',
          { className: 'hub-lines' },
          rows.slice(0, 60).map(function (row, index) {
            return h('pre', { key: index, className: 'hub-pre' }, cell(row));
          })
        );
      }
      var limit = props.max || rows.length;
      return h(
        'table',
        { className: 'hub-table' },
        h('thead', null, h('tr', null, keys.map(function (key) { return h('th', { key: key }, key); }))),
        h(
          'tbody',
          null,
          rows.slice(0, limit).map(function (row, index) {
            return h(
              'tr',
              { key: index },
              keys.map(function (key) {
                return h('td', { key: key }, cell(row ? row[key] : ''));
              })
            );
          })
        )
      );
    }

    function StateCell(props) {
      return h(
        'div',
        { className: 'hub-state', 'data-s': props.status || 'none' },
        h('span', { className: 'hub-stateDot' }),
        h('span', { className: 'hub-stateText' }, props.text || '—')
      );
    }

    function Pane(props) {
      return h(
        'div',
        { className: 'hub-pane' },
        props.head ? h('div', { className: 'hub-paneHead' }, props.head) : null,
        props.children
      );
    }

    function Loading(props) {
      return h('div', { className: 'hub-empty' }, props.text || '读取中…');
    }

    function ErrorLine(props) {
      if (!props.error) return null;
      return h('div', { className: 'hub-err hub-hint' }, '⚠ ' + String(props.error));
    }

    /* ----------------------------------------------------------- overview */

    function KPICard(props) {
      return h(
        'div',
        { className: 'hub-kpi' },
        h('div', { className: 'hub-kpiLabel' }, props.icon ? h(Icon, { name: props.icon, size: 13 }) : null, props.label),
        h('div', { className: 'hub-kpiValue' }, props.value),
        h('div', { className: 'hub-kpiNote' }, props.note || '')
      );
    }

    function ModuleCard(props) {
      var item = props.item;
      return h(
        'button',
        {
          type: 'button',
          className: 'hub-card',
          'data-active': props.active ? '1' : undefined,
          onClick: props.onClick,
        },
        h(
          'div',
          { className: 'hub-cardTop' },
          h('span', { className: 'hub-mark', style: { background: item.accent || '#4d6bfe' } }, h(Icon, { name: item.icon || 'hub', size: 17 })),
          h('div', { className: 'hub-grow' }, h('div', { className: 'hub-cardTitle' }, item.title), h('div', { className: 'hub-cardSub' }, item.subtitle))
        ),
        item.why ? h('div', { className: 'hub-cardSub' }, short(item.why, 92)) : null,
        h(
          'div',
          { className: 'hub-cardFoot' },
          h('span', { className: 'hub-badge', 'data-v': props.badgeTone || 'dsh' }, props.badge || '模块'),
          item.source ? h('span', null, item.source) : null
        )
      );
    }

    function NativeBanner(props) {
      var native = props.native;
      if (!native) return null;
      var stats = native.stats || {};
      var ok = stats.ok === true;
      var results = (props.importResult && props.importResult.results) || [];
      return h(
        'div',
        { className: 'hub-pane' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h('strong', null, '独立存储（不依赖 Hermes 进程）'),
          h(Chip, { tone: ok ? 'ok' : 'bad', dot: true }, ok ? 'node:sqlite 就绪' : 'sqlite 不可用'),
          h('span', { className: 'hub-hint' }, '任务 ' + (stats.tasks ?? '—') + ' · 会话 ' + (stats.sessions ?? '—') + ' · 定时 ' + (stats.jobs ?? '—') + ' · 技能 ' + (stats.skills ?? '—')),
          h('span', { className: 'hub-grow' }),
          h(
            Btn,
            {
              primary: true,
              icon: 'archive',
              disabled: !ok || Boolean(props.importing),
              onClick: function () { props.onImportAll('all'); },
            },
            props.importing === 'all' ? '导入中…' : '一键导入 Hermes 数据'
          )
        ),
        h('div', { className: 'hub-hint' }, '数据在 ~/.dsh/storages/dsh-hermes-hub/hub.db，动作直接读写这个库。导入一次之后，删掉 Hermes 与 codex CLI 都不影响这些按钮。'),
        results.length
          ? h(
              'div',
              { className: 'hub-chips' },
              results.map(function (item) {
                return h(
                  Chip,
                  { key: item.module, tone: item.ok ? 'ok' : 'bad', dot: true },
                  item.module + (item.ok ? '：' + JSON.stringify(item.imported || {}) : '：' + (item.error || '失败'))
                );
              })
            )
          : null
      );
    }

    function Overview(props) {
      var overview = props.overview;
      var catalog = props.catalog;
      if (!overview || !catalog) return h(Loading, { text: '正在读取 Hermes / Codex 状态…' });
      var summary = catalog.summary || {};
      var hermes = overview.hermes || {};
      var codex = overview.codex || {};

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-kpis' },
          h(KPICard, {
            icon: 'hub',
            label: 'Hermes',
            value: hermes.exists ? String(hermes.version || '已安装').split(' ')[0] : '未找到',
            note: hermes.exists ? hermes.bin : '设置 DSH_HERMES_BIN 指向 hermes.exe',
          }),
          h(KPICard, {
            icon: 'board',
            label: 'DSH 缺口',
            value: String(summary.gap || 0) + ' 项',
            note: 'Hermes 有、DSH 没有（共 ' + (summary.total || 0) + ' 项对比）',
          }),
          h(KPICard, {
            icon: 'bolt',
            label: '面板可补',
            value: String(summary.closable || 0) + ' 项',
            note: '已在下面的模块里做成按钮',
          }),
          h(KPICard, {
            icon: 'archive',
            label: 'Codex 会话',
            value: String(codex.sessions === undefined ? '—' : codex.sessions),
            note: codex.model ? '模型 ' + codex.model : '读取 ~/.codex',
          }),
          h(KPICard, {
            icon: 'chart',
            label: '近 30 天 tokens',
            value: fmtNumber(codex.tokens30d),
            note: 'token_usage_record 聚合',
          }),
          h(KPICard, {
            icon: 'plug',
            label: 'MCP / Provider',
            value: String(codex.mcp === undefined ? '—' : codex.mcp) + ' / ' + String(codex.providers === undefined ? '—' : codex.providers),
            note: '来自 config.toml',
          })
        ),
        h(NativeBanner, {
          native: props.native,
          importing: props.importing,
          importResult: props.importResult,
          onImportAll: props.onImportAll,
        }),
        h(
          'div',
          { className: 'hub-section' },
          h(
            'div',
            { className: 'hub-sectionHead' },
            h('h2', { className: 'hub-h2' }, 'Hermes 独有模块'),
            h('span', { className: 'hub-hint' }, 'DSH 没有的能力，点卡片进入操作台'),
            h('span', { className: 'hub-grow' }),
            h(Btn, { icon: 'pulse', onClick: props.onRefresh, disabled: props.refreshing }, props.refreshing ? '刷新中…' : '刷新')
          ),
          h(
            'div',
            { className: 'hub-grid' },
            (catalog.hermesModules || []).map(function (item) {
              return h(ModuleCard, {
                key: item.id,
                item: item,
                badge: item.native ? '独立存储' : 'Hermes 独有',
                badgeTone: item.native ? 'parity' : 'gap',
                onClick: function () {
                  props.onOpen('hermes', item.id);
                },
              });
            })
          )
        ),
        h(
          'div',
          { className: 'hub-section' },
          h(
            'div',
            { className: 'hub-sectionHead' },
            h('h2', { className: 'hub-h2' }, 'Codex 复现模块'),
            h('span', { className: 'hub-hint' }, '来自 codex-main 源码，落到本机真实文件格式上')
          ),
          h(
            'div',
            { className: 'hub-grid' },
            (catalog.codexModules || []).map(function (item) {
              return h(ModuleCard, {
                key: item.id,
                item: item,
                badge: 'Codex',
                badgeTone: 'parity',
                onClick: function () {
                  props.onOpen('codex', item.id);
                },
              });
            })
          )
        )
      );
    }

    /* ------------------------------------------------------------- hermes */

    function ActionForm(props) {
      var action = props.action;
      var [values, setValues] = React.useState({});
      var [attempted, setAttempted] = React.useState(false);

      var update = function (key, value) {
        setValues(function (previous) {
          var next = {};
          for (var name in previous) next[name] = previous[name];
          next[key] = value;
          return next;
        });
      };

      var missing = (action.fields || []).filter(function (field) {
        return field.required && !String(values[field.key] || '').trim();
      });

      return h(
        'div',
        { className: 'hub-form' },
        h('div', { className: 'hub-hint' }, '动作：' + action.label + (action.kind === 'read' ? ' · 只读' : action.kind === 'danger' ? ' · 危险' : ' · 会写数据')),
        (action.fields || []).map(function (field) {
          return h(Field, { key: field.key, field: field, value: values[field.key], onChange: function (value) { update(field.key, value); } });
        }),
        h(
          'div',
          { className: 'hub-toolbar' },
          h(
            Btn,
            {
              primary: true,
              disabled: props.busy || (attempted && missing.length > 0),
              onClick: function () {
                setAttempted(true);
                if (missing.length) return;
                props.onSubmit(action, values);
              },
            },
            props.busy ? '执行中…' : '执行'
          ),
          h(
            Btn,
            {
              onClick: function () {
                setValues({});
                setAttempted(false);
              },
            },
            '清空'
          ),
          attempted && missing.length ? h('span', { className: 'hub-hint hub-err' }, '必填：' + missing.map(function (f) { return f.label; }).join('、')) : null
        )
      );
    }

    function BackendSwitch(props) {
      var options = [
        { id: 'native', label: '独立存储', hint: '插件自己的库，删掉 Hermes 也能用' },
        { id: 'bridge', label: '本机 Hermes', hint: '调用 hermes.exe，数据仍在 Hermes 里' },
      ];
      return h(
        'div',
        { className: 'hub-seg' },
        options.map(function (option) {
          return h(
            'button',
            {
              key: option.id,
              type: 'button',
              className: 'hub-segBtn',
              'data-active': props.value === option.id ? '1' : undefined,
              title: option.hint,
              onClick: function () { props.onChange(option.id); },
            },
            option.label
          );
        })
      );
    }

    /**
     * Generic renderer for the native modules: same button/form/result flow the
     * bridge uses, but the actions come from /api/native and never spawn a
     * process.
     */
    function NativeActions(props) {
      var actions = props.actions || [];
      var [formId, setFormId] = React.useState('');
      var [armed, setArmed] = React.useState('');
      var [busy, setBusy] = React.useState('');

      var chosen = actions.filter(function (action) { return action.id === formId; })[0] || null;

      var fire = function (action, input) {
        if (action.kind === 'danger' && armed !== action.id) {
          setArmed(action.id);
          window.setTimeout(function () { setArmed(''); }, 4000);
          return;
        }
        setArmed('');
        setFormId('');
        setBusy(action.id);
        props.onRun(action.id, input || {}).then(function () { setBusy(''); });
      };

      if (!actions.length) return h('div', { className: 'hub-empty' }, '这个模块还没有本地动作');

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-actions' },
          actions.map(function (action) {
            if (formId === action.id) return null;
            var hasFields = (action.fields || []).length > 0;
            var primaryClick = function () {
              if (action.kind === 'read') fire(action, {});
              else if (hasFields) setFormId(action.id);
              else fire(action, {});
            };
            return h(
              'span',
              { key: action.id, style: { display: 'inline-flex', gap: '2px' } },
              h(
                Btn,
                {
                  kind: action.kind === 'danger' ? 'danger' : undefined,
                  armed: armed === action.id,
                  disabled: Boolean(busy),
                  onClick: primaryClick,
                },
                busy === action.id ? '执行中…' : armed === action.id ? '再点一次确认' : action.label
              ),
              hasFields && action.kind !== 'read' ? null : hasFields
                ? h(Btn, { title: '填参数后再跑', onClick: function () { setFormId(action.id); } }, '参数')
                : null
            );
          })
        ),
        chosen ? h(ActionForm, { action: chosen, busy: Boolean(busy), onSubmit: fire }) : null,
        props.result ? h(OutBlock, { result: props.result }) : null
      );
    }

    function HermesTab(props) {
      var catalog = props.catalog;
      var activeId = props.activeId;
      var modules = (catalog && catalog.hermesModules) || [];
      var active = modules.filter(function (item) { return item.id === activeId; })[0] || modules[0];
      if (!active) return h(Loading);

      var nativeMode = props.backend === 'native';
      var nativeActions = (props.nativeActions || []).filter(function (action) {
        return action.module === active.id;
      });
      var bridgeActions = (catalog.actions || []).filter(function (action) {
        return action.module === active.id;
      });

      var [formId, setFormId] = React.useState('');
      var [armed, setArmed] = React.useState('');
      var [localBusy, setLocalBusy] = React.useState('');

      var chosen = bridgeActions.filter(function (action) { return action.id === formId; })[0] || null;

      var fire = function (action, input) {
        if (action.kind === 'danger' && armed !== action.id) {
          setArmed(action.id);
          window.setTimeout(function () { setArmed(''); }, 4000);
          return;
        }
        setArmed('');
        setFormId('');
        setLocalBusy(action.id);
        props.onRun(action.id, input || {}).then(function () {
          setLocalBusy('');
        });
      };

      // gateway / chat 只能走桥接：它们要的是常驻进程与平台凭据，不是数据库。
      var bridgeOnly = active.id === 'gateway' || active.id === 'chat';
      var importRow = (props.importResult?.results || []).filter(function (item) {
        return item.module === active.id;
      })[0];

      return h(
        'div',
        { className: 'hub-split' },
        h(
          'div',
          { className: 'hub-rail' },
          modules.map(function (item) {
            return h(
              'button',
              {
                key: item.id,
                type: 'button',
                className: 'hub-railItem',
                'data-active': item.id === active.id ? '1' : undefined,
                onClick: function () { setFormId(''); props.onSelect(item.id); },
              },
              h('span', { style: { color: item.accent || '#4d6bfe', display: 'inline-flex' } }, h(Icon, { name: item.icon || 'hub', size: 15 })),
              h('span', null, item.title)
            );
          })
        ),
        h(
          Pane,
          {
            head: [
              h('div', { key: 'title', className: 'hub-grow' }, h('h3', { className: 'hub-paneTitle' }, active.title), h('div', { className: 'hub-hint' }, active.subtitle)),
              h(Chip, { key: 'tag', tone: nativeMode && !bridgeOnly ? 'ok' : 'warn' }, nativeMode && !bridgeOnly ? '独立存储' : '需要在 Hermes 里'),
            ].filter(Boolean),
          },
          h('p', { className: 'hub-why' }, active.why),
          h(
            'div',
            { className: 'hub-toolbar' },
            h(BackendSwitch, { value: props.backend, onChange: props.onBackend }),
            h('span', { className: 'hub-grow' }),
            nativeMode && !bridgeOnly
              ? h(
                  Btn,
                  {
                    icon: 'archive',
                    disabled: props.importing,
                    onClick: function () { props.onImport(active.id); },
                  },
                  props.importing === active.id ? '导入中…' : '从 Hermes 导入'
                )
              : null
          ),
          importRow
            ? h(
                'div',
                { className: 'hub-chips' },
                importRow.ok
                  ? h(Chip, { tone: 'ok', dot: true }, '已导入 ' + JSON.stringify(importRow.imported || {}))
                  : h(Chip, { tone: 'bad', dot: true }, '导入失败：' + (importRow.error || '未知')),
                (importRow.notes || []).map(function (noteText, index) {
                  return h(Chip, { key: index }, short(noteText, 40));
                })
              )
            : null,
          bridgeOnly && nativeMode
            ? h(
                'div',
                { className: 'hub-empty' },
                active.id === 'gateway'
                  ? '网关要的是一个常驻进程和平台凭据，没法用数据库代替。切到「本机 Hermes」用 hermes.exe 起停它。'
                  : '派活要的是一个会跑模型的执行体，原生存储替代不了。切到「本机 Hermes」，并先让网关跑起来。'
              )
            : nativeMode
              ? h(NativeActions, {
                  actions: nativeActions,
                  onRun: props.onNativeRun,
                  result: props.nativeResult && props.nativeResult.module === active.id ? props.nativeResult : null,
                })
              : h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'hub-actions' },
                    bridgeActions.map(function (action) {
                      if (formId === action.id) return null;
                      var hasFields = (action.fields || []).length > 0;
                      var primaryClick = function () {
                        if (action.kind === 'read') fire(action, {});
                        else if (hasFields) setFormId(action.id);
                        else fire(action, {});
                      };
                      return h(
                        'span',
                        { key: action.id, style: { display: 'inline-flex', gap: '2px' } },
                        h(
                          Btn,
                          {
                            kind: action.kind === 'danger' ? 'danger' : undefined,
                            armed: armed === action.id,
                            disabled: Boolean(localBusy),
                            onClick: primaryClick,
                          },
                          localBusy === action.id ? '执行中…' : armed === action.id ? '再点一次确认' : action.label
                        ),
                        hasFields && action.kind !== 'read'
                          ? null
                          : hasFields
                            ? h(Btn, { title: '填参数后再跑', onClick: function () { setFormId(action.id); } }, '参数')
                            : null
                      );
                    })
                  ),
                  chosen ? h(ActionForm, { action: chosen, busy: Boolean(localBusy), onSubmit: fire }) : null,
                  props.result && props.result.module === active.id
                    ? h(OutBlock, { result: props.result })
                    : h('div', { className: 'hub-hint' }, '点上面的按钮执行；只读动作直接出结果，写动作会弹表单。')
                ),
          h(
            'div',
            { className: 'hub-note' },
            nativeMode && !bridgeOnly
              ? '独立存储：数据在 ~/.dsh/storages/dsh-hermes-hub/hub.db，动作直接读写本地库，不再启动 hermes.exe。删掉 Hermes 之后这些按钮照常可用。'
              : '桥接模式：动作通过白名单 argv 调 hermes.exe，数据留在 Hermes 自己的库里。'
          ),
          active.id === 'chat' && !nativeMode
            ? h('div', { className: 'hub-note' }, '派活走本机网关：先在「消息网关」卡点一次「启动本地运行时」。若返回 provider 404，是 Hermes 自己的模型/密钥没配好——在终端跑一次 `hermes model` 选好模型即可，面板不替你改模型。')
            : null
        )
      );
    }

    /* -------------------------------------------------------------- codex */

    function CwdBar(props) {
      return h(
        'div',
        { className: 'hub-cwd' },
        h(Icon, { name: 'doc', size: 13 }),
        h('span', null, '工作目录'),
        h('input', {
          className: 'hub-input',
          style: { width: '280px', maxWidth: '46vw' },
          value: props.cwd,
          placeholder: '留空 = 宿主进程目录',
          onChange: function (event) {
            props.onChange(event.target.value);
          },
        })
      );
    }

    function CodexSessions(props) {
      var [state, setState] = React.useState({ loading: true });
      var [detail, setDetail] = React.useState(null);
      React.useEffect(function () {
        apiGet('/api/codex/sessions?limit=40').then(function (json) {
          setState({ loading: false, data: json });
        });
      }, []);

      var open = function (id) {
        setDetail({ loading: true, id: id });
        apiGet('/api/codex/session?id=' + encodeURIComponent(id)).then(function (json) {
          setDetail({ loading: false, data: json, id: id });
        });
      };

      if (state.loading) return h(Loading);
      var data = state.data || {};
      return h(
        'div',
        { className: 'hub-section' },
        h('div', { className: 'hub-toolbar' }, h(Chip, null, '共 ' + (data.total || 0) + ' 个会话'), h('span', { className: 'hub-hint' }, '读取 ~/.codex/sessions 的 rollout-*.jsonl')),
        h(
          'div',
          { className: 'hub-scroll' },
          h(
            'table',
            { className: 'hub-table' },
            h('thead', null, h('tr', null, ['时间', '标题 / ID', '目录', '来源', ''].map(function (label) { return h('th', { key: label }, label); }))),
            h(
              'tbody',
              null,
              (data.sessions || []).map(function (item) {
                return h(
                  'tr',
                  { key: item.id },
                  h('td', { className: 'hub-mono' }, fmtTime(item.time)),
                  h('td', null, h('div', null, item.title || '(无标题)'), h('div', { className: 'hub-hint hub-mono' }, short(item.id, 18))),
                  h('td', { className: 'hub-hint' }, short(item.cwd, 46)),
                  h('td', null, item.source || '—'),
                  h('td', null, h(Btn, { onClick: function () { open(item.id); } }, '转录'))
                );
              })
            )
          )
        ),
        detail
          ? h(
              'div',
              { className: 'hub-out' },
              h('div', { className: 'hub-outHead' }, detail.loading ? '读取中…' : '会话 ' + short(detail.id, 20), detail.data && detail.data.resume ? h('span', { className: 'hub-mono' }, detail.data.resume) : null),
              h(
                'div',
                { className: 'hub-outBody' },
                detail.loading
                  ? h('div', { className: 'hub-empty' }, '读取中…')
                  : h(
                      'div',
                      { className: 'hub-section' },
                      detail.data && detail.data.usage
                        ? h(
                            'div',
                            { className: 'hub-toolbar' },
                            h(Chip, null, '轮次 ' + detail.data.turns),
                            h(Chip, null, '工具调用 ' + detail.data.toolCalls),
                            h(Chip, null, 'in ' + fmtNumber(detail.data.usage.input)),
                            h(Chip, null, 'out ' + fmtNumber(detail.data.usage.output)),
                            h(Chip, null, '合计 ' + fmtNumber(detail.data.usage.total))
                          )
                        : null,
                      h(
                        'div',
                        { className: 'hub-lines' },
                        ((detail.data && detail.data.messages) || []).slice(-12).map(function (message, index) {
                          return h(
                            'div',
                            { key: index, className: 'hub-line' },
                            h(Chip, { tone: message.role === 'user' ? 'ok' : '' }, message.role),
                            h('div', { className: 'hub-lineBody' }, short(message.text, 700))
                          );
                        })
                      )
                    )
              )
            )
          : null
      );
    }

    function CodexPolicy() {
      var [config, setConfig] = React.useState(null);
      var [busy, setBusy] = React.useState('');
      var [note, setNote] = React.useState('');

      var load = function () {
        apiGet('/api/codex/config').then(setConfig);
      };
      React.useEffect(load, []);

      var save = function (key, value) {
        setBusy(key);
        apiPost('/api/codex/config', { key: key, value: value }).then(function (json) {
          setBusy('');
          setNote(json.ok ? '已写入 ' + key + ' = ' + value + '，备份：' + json.backup : '写入失败：' + json.error);
          load();
        });
      };

      if (!config) return h(Loading);
      if (!config.exists) return h('div', { className: 'hub-empty' }, 'config.toml 不存在：' + config.path);

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Chip, { tone: 'ok', dot: true }, '当前 approval: ' + (config.approval || '默认 on-request')),
          h(Chip, { tone: 'ok', dot: true }, '当前 sandbox: ' + (config.sandbox || 'OS 默认'))
        ),
        h('h4', { className: 'hub-h2' }, 'approval_policy'),
        h(
          'div',
          { className: 'hub-grid' },
          [
            { id: 'untrusted', desc: '只有受信任的命令免审批，其余每次问' },
            { id: 'on-failure', desc: '先跑沙箱，失败后再请求升级审批' },
            { id: 'on-request', desc: '模型自己决定何时请求审批（默认）' },
            { id: 'never', desc: '永不请求审批（危险，等同放手）' },
          ].map(function (item) {
            var current = (config.approval || 'on-request') === item.id;
            return h(
              'button',
              {
                key: item.id,
                type: 'button',
                className: 'hub-card',
                'data-active': current ? '1' : undefined,
                onClick: function () { save('approval_policy', item.id); },
              },
              h('div', { className: 'hub-cardTitle hub-mono' }, item.id),
              h('div', { className: 'hub-cardSub' }, item.desc),
              h('div', { className: 'hub-cardFoot' }, h(Chip, { tone: current ? 'ok' : '' }, current ? '当前' : '点击切换'))
            );
          })
        ),
        h('h4', { className: 'hub-h2' }, 'sandbox_mode'),
        h(
          'div',
          { className: 'hub-grid' },
          [
            { id: 'read-only', desc: '只读：不能写文件、不能联网' },
            { id: 'workspace-write', desc: '只能写工作区与临时目录' },
            { id: 'danger-full-access', desc: '完全放开：无沙箱' },
          ].map(function (item) {
            var current = config.sandbox === item.id;
            return h(
              'button',
              {
                key: item.id,
                type: 'button',
                className: 'hub-card',
                'data-active': current ? '1' : undefined,
                onClick: function () { save('sandbox_mode', item.id); },
              },
              h('div', { className: 'hub-cardTitle hub-mono' }, item.id),
              h('div', { className: 'hub-cardSub' }, item.desc),
              h('div', { className: 'hub-cardFoot' }, h(Chip, { tone: current ? 'ok' : '' }, current ? '当前' : '点击切换'))
            );
          })
        ),
        busy ? h('div', { className: 'hub-hint' }, '写入 ' + busy + '…') : null,
        note ? h('div', { className: 'hub-hint' }, note) : null,
        h('div', { className: 'hub-note' }, '每次写入前都会把 config.toml 复制成 config.toml.dsh-hub-<时间>.bak。Windows 上 Codex 走 unelevated，sandbox_mode 由它自己的策略层解释。')
      );
    }

    var SAMPLE_PATCH = [
      '*** Begin Patch',
      '*** Add File: notes/hello.txt',
      '+来自模块中枢的补丁',
      '*** Update File: README.md',
      '@@ ## 标题',
      ' 原有内容',
      '-旧的一行',
      '+新的一行',
      '*** End Patch',
    ].join('\n');

    function CodexPatch(props) {
      var [patch, setPatch] = React.useState(SAMPLE_PATCH);
      var [result, setResult] = React.useState(null);
      var [busy, setBusy] = React.useState('');

      var fire = function (dryRun) {
        setBusy(dryRun ? 'dry' : 'apply');
        apiPost('/api/codex/patch', { patch: patch, cwd: props.cwd, dryRun: dryRun }).then(function (json) {
          setBusy('');
          setResult(json);
        });
      };

      return h(
        'div',
        { className: 'hub-section' },
        h('div', { className: 'hub-hint' }, 'Codex 的补丁语言（codex-rs/apply-patch）：Add / Update / Delete / Move，路径限定在工作目录内。先预演再落盘。'),
        h('textarea', {
          className: 'hub-area',
          style: { minHeight: '190px' },
          value: patch,
          onChange: function (event) { setPatch(event.target.value); },
        }),
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Btn, { primary: true, disabled: Boolean(busy), onClick: function () { fire(true); } }, busy === 'dry' ? '预演中…' : '预演（不落盘）'),
          h(Btn, { disabled: Boolean(busy), onClick: function () { fire(false); } }, busy === 'apply' ? '应用中…' : '应用'),
          h('span', { className: 'hub-hint' }, '目标：' + (props.cwd || '宿主当前目录'))
        ),
        result
          ? h(
              'div',
              { className: 'hub-out' },
              h(
                'div',
                { className: 'hub-outHead' },
                result.ok ? h(Chip, { tone: 'ok' }, result.dryRun ? '预演通过' : '已应用') : h(Chip, { tone: 'bad' }, '失败'),
                h('span', null, '+' + (result.added || 0) + ' / -' + (result.removed || 0))
              ),
              h(
                'div',
                { className: 'hub-outBody' },
                result.error
                  ? h('pre', { className: 'hub-pre hub-err' }, result.error)
                  : h(
                      'table',
                      { className: 'hub-table' },
                      h('thead', null, h('tr', null, ['操作', '文件', '目标', '+', '-'].map(function (label) { return h('th', { key: label }, label); }))),
                      h(
                        'tbody',
                        null,
                        (result.files || []).map(function (file, index) {
                          return h(
                            'tr',
                            { key: index },
                            h('td', null, file.type),
                            h('td', { className: 'hub-mono' }, file.path),
                            h('td', { className: 'hub-mono' }, file.moveTo || '—'),
                            h('td', null, file.added || 0),
                            h('td', null, file.removed || 0)
                          );
                        })
                      )
                    )
              )
            )
          : null
      );
    }

    function CodexAgents(props) {
      var [state, setState] = React.useState({ loading: true });
      var [open, setOpen] = React.useState('');

      React.useEffect(function () {
        apiGet('/api/codex/agents' + (props.cwd ? '?cwd=' + encodeURIComponent(props.cwd) : '')).then(function (json) {
          setState({ loading: false, data: json });
        });
      }, [props.cwd]);

      if (state.loading) return h(Loading);
      var data = state.data || {};
      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Chip, null, (data.files || []).length + ' 份指令'),
          h(Chip, null, fmtBytes(data.totalBytes)),
          h('span', { className: 'hub-hint' }, '起点：' + (data.start || '—'))
        ),
        h(
          'div',
          { className: 'hub-lines' },
          (data.files || []).map(function (file) {
            var expanded = open === file.path;
            return h(
              'div',
              { key: file.path, className: 'hub-line', style: { flexDirection: 'column', alignItems: 'stretch' } },
              h(
                'div',
                { className: 'hub-toolbar' },
                h(Chip, { tone: file.scope === 'global' ? 'ok' : '' }, file.scope),
                h('span', { className: 'hub-mono hub-grow' }, short(file.path, 78)),
                h('span', { className: 'hub-hint' }, file.lines + ' 行 · ' + fmtBytes(file.bytes)),
                h(Btn, { onClick: function () { setOpen(expanded ? '' : file.path); } }, expanded ? '收起' : '预览')
              ),
              expanded ? h('pre', { className: 'hub-pre', style: { marginTop: '8px' } }, file.preview) : null
            );
          }),
          (data.files || []).length ? null : h('div', { className: 'hub-empty' }, '没有发现 AGENTS.md')
        ),
        h('div', { className: 'hub-note' }, 'Codex 从工作目录向上逐层读取 AGENTS.md，再由 ~/.codex/AGENTS.md 兜底；越靠近工作目录的说明优先级越高。')
      );
    }

    function CodexExec(props) {
      var [command, setCommand] = React.useState('git status --short');
      var [result, setResult] = React.useState(null);
      var [busy, setBusy] = React.useState(false);

      var fire = function () {
        setBusy(true);
        apiPost('/api/codex/exec', { command: command, cwd: props.cwd, timeoutMs: 120000 }).then(function (json) {
          setBusy(false);
          setResult(json);
        });
      };

      return h(
        'div',
        { className: 'hub-section' },
        h('div', { className: 'hub-hint' }, '非交互执行（对应 codex exec）：带超时、退出码与输出截断。命令在你的工作目录里跑，不经过 shell 转义层之外的任何处理。'),
        h('textarea', {
          className: 'hub-area',
          style: { minHeight: '64px' },
          value: command,
          onChange: function (event) { setCommand(event.target.value); },
        }),
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Btn, { primary: true, disabled: busy, onClick: fire, icon: 'terminal' }, busy ? '执行中…' : '执行'),
          h('span', { className: 'hub-hint' }, 'cwd: ' + (props.cwd || '宿主目录'))
        ),
        result
          ? h(
              'div',
              { className: 'hub-out' },
              h(
                'div',
                { className: 'hub-outHead' },
                h(Chip, { tone: result.ok ? 'ok' : 'bad', dot: true }, 'exit ' + (result.code === undefined ? '—' : result.code)),
                h('span', null, (result.ms || 0) + ' ms')
              ),
              h('div', { className: 'hub-outBody' }, h('pre', { className: 'hub-pre' }, (result.stdout || '') + (result.stderr ? '\n' + result.stderr : '') || result.error || '(无输出)'))
            )
          : null
      );
    }

    function CodexMcp() {
      var [state, setState] = React.useState({ loading: true });
      var [form, setForm] = React.useState({ name: '', command: '', args: '' });
      var [note, setNote] = React.useState('');

      var load = function () {
        apiGet('/api/codex/config').then(function (json) {
          setState({ loading: false, data: json });
        });
      };
      React.useEffect(load, []);

      var call = function (body) {
        apiPost('/api/codex/mcp', body).then(function (json) {
          setNote(json.ok ? '完成：' + JSON.stringify(json).slice(0, 120) : '失败：' + json.error);
          load();
        });
      };

      if (state.loading) return h(Loading);
      var servers = (state.data && state.data.mcp) || [];

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Chip, null, servers.length + ' 台服务器'),
          h('span', { className: 'hub-hint' }, '写 config.toml 的 [mcp_servers.*] 段')
        ),
        servers.length
          ? h(
              'table',
              { className: 'hub-table' },
              h('thead', null, h('tr', null, ['状态', '名称', '命令 / URL', '参数', ''].map(function (label) { return h('th', { key: label }, label); }))),
              h(
                'tbody',
                null,
                servers.map(function (server) {
                  return h(
                    'tr',
                    { key: server.name },
                    h('td', null, h(Chip, { tone: server.enabled ? 'ok' : 'warn', dot: true }, server.enabled ? '启用' : '停用')),
                    h('td', { className: 'hub-mono' }, server.name),
                    h('td', { className: 'hub-hint' }, short(server.command || server.url, 60)),
                    h('td', { className: 'hub-hint' }, short(server.args, 50)),
                    h(
                      'td',
                      null,
                      h(
                        'div',
                        { className: 'hub-actions' },
                        h(Btn, { onClick: function () { call({ op: 'toggle', name: server.name, enabled: !server.enabled }); } }, server.enabled ? '停用' : '启用'),
                        h(Btn, { kind: 'danger', onClick: function () { call({ op: 'remove', name: server.name }); } }, '删除')
                      )
                    )
                  );
                })
              )
            )
          : h('div', { className: 'hub-empty' }, 'config.toml 里没有 mcp_servers'),
        h(
          'div',
          { className: 'hub-form' },
          h('div', { className: 'hub-hint' }, '新增一台 stdio MCP 服务器'),
          h(Field, { field: { key: 'name', type: 'text', label: '名称', required: true, placeholder: 'my-server' }, value: form.name, onChange: function (value) { setForm(Object.assign({}, form, { name: value })); } }),
          h(Field, { field: { key: 'command', type: 'text', label: '命令', required: true, placeholder: 'C:\\Program Files\\nodejs\\node.exe' }, value: form.command, onChange: function (value) { setForm(Object.assign({}, form, { command: value })); } }),
          h(Field, { field: { key: 'args', type: 'text', label: '参数（空格分隔）', placeholder: 'D:\\mcp\\server.js' }, value: form.args, onChange: function (value) { setForm(Object.assign({}, form, { args: value })); } }),
          h(Btn, { primary: true, disabled: !form.name || !form.command, onClick: function () { call({ op: 'add', name: form.name, command: form.command, args: form.args }); setForm({ name: '', command: '', args: '' }); } }, '添加')
        ),
        note ? h('div', { className: 'hub-hint' }, note) : null
      );
    }

    function CodexModel() {
      var [config, setConfig] = React.useState(null);
      var [model, setModel] = React.useState('');
      var [note, setNote] = React.useState('');

      var load = function () {
        apiGet('/api/codex/config').then(function (json) {
          setConfig(json);
          setModel(json.model || '');
        });
      };
      React.useEffect(load, []);

      if (!config) return h(Loading);

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Chip, { tone: 'ok', dot: true }, 'model: ' + (config.model || '未设置')),
          h(Chip, null, 'provider: ' + (config.provider || '未设置'))
        ),
        h(
          'div',
          { className: 'hub-form' },
          h(Field, { field: { key: 'model', type: 'text', label: '切换默认模型（写 config.toml）', placeholder: 'deepseek-flash' }, value: model, onChange: setModel }),
          h(
            Btn,
            {
              primary: true,
              disabled: !model,
              onClick: function () {
                apiPost('/api/codex/config', { key: 'model', value: model }).then(function (json) {
                  setNote(json.ok ? '已切换，备份：' + json.backup : '失败：' + json.error);
                  load();
                });
              },
            },
            '写入'
          )
        ),
        h('h4', { className: 'hub-h2' }, 'model_providers'),
        (config.providers || []).length
          ? h(
              'table',
              { className: 'hub-table' },
              h('thead', null, h('tr', null, ['名称', 'wire_api', 'base_url'].map(function (label) { return h('th', { key: label }, label); }))),
              h(
                'tbody',
                null,
                config.providers.map(function (provider) {
                  return h('tr', { key: provider.name }, h('td', { className: 'hub-mono' }, provider.name), h('td', null, provider.wireApi || '—'), h('td', { className: 'hub-hint' }, short(provider.baseUrl, 60)));
                })
              )
            )
          : h('div', { className: 'hub-empty' }, '没有 [model_providers.*] 段'),
        note ? h('div', { className: 'hub-hint' }, note) : null
      );
    }

    function CodexUsage() {
      var [days, setDays] = React.useState(30);
      var [data, setData] = React.useState(null);

      React.useEffect(function () {
        setData(null);
        apiGet('/api/codex/usage?days=' + days).then(setData);
      }, [days]);

      if (!data) return h(Loading, { text: '聚合会话里的 token_usage_record…' });
      var totals = data.totals || {};
      var peak = (data.byDay || []).reduce(function (max, item) { return Math.max(max, item.total || 0); }, 1);

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          [7, 30, 90, 365].map(function (item) {
            return h(Btn, { key: item, primary: days === item, onClick: function () { setDays(item); } }, item + ' 天');
          }),
          h('span', { className: 'hub-hint' }, data.sessions + ' 个会话 · ' + data.records + ' 条用量记录')
        ),
        h(
          'div',
          { className: 'hub-kpis' },
          h(KPICard, { icon: 'chart', label: '总 tokens', value: fmtNumber(totals.total), note: '近 ' + data.days + ' 天' }),
          h(KPICard, { icon: 'terminal', label: '输入', value: fmtNumber(totals.input), note: '缓存命中 ' + fmtNumber(totals.cached) }),
          h(KPICard, { icon: 'bolt', label: '输出', value: fmtNumber(totals.output), note: '推理 ' + fmtNumber(totals.reasoning) })
        ),
        h('h4', { className: 'hub-h2' }, '按天'),
        h(
          'div',
          { className: 'hub-lines' },
          (data.byDay || []).slice(-14).map(function (item) {
            return h(
              'div',
              { key: item.day, className: 'hub-barRow' },
              h('span', { className: 'hub-mono', style: { width: '78px' } }, item.day),
              h('span', { className: 'hub-barTrack' }, h('span', { className: 'hub-barFill', style: { width: Math.max(2, Math.round(((item.total || 0) / peak) * 100)) + '%' } })),
              h('span', { className: 'hub-hint', style: { width: '62px', textAlign: 'right' } }, fmtNumber(item.total))
            );
          }),
          (data.byDay || []).length ? null : h('div', { className: 'hub-empty' }, '这个区间没有用量记录')
        )
      );
    }

    function CodexSlash(props) {
      var [state, setState] = React.useState({ loading: true });
      var [cmd, setCmd] = React.useState('/status');
      var [args, setArgs] = React.useState('');
      var [out, setOut] = React.useState(null);
      var [busy, setBusy] = React.useState(false);

      React.useEffect(function () {
        apiGet('/api/codex/slash').then(function (json) {
          setState({ loading: false, commands: json.commands || [] });
        });
      }, []);

      var fire = function (name, argument) {
        setBusy(true);
        apiPost('/api/codex/slash', { cmd: name, args: argument === undefined ? args : argument, cwd: props.cwd }).then(function (json) {
          setBusy(false);
          setOut(json);
        });
      };

      if (state.loading) return h(Loading);
      var commands = state.commands || [];

      return h(
        'div',
        { className: 'hub-section' },
        h('div', { className: 'hub-toolbar' }, h(Chip, { tone: 'ok' }, commands.filter(function (item) { return item.impl === 'local'; }).length + ' 个本地实现'), h(Chip, null, commands.length + ' 个命令')),
        h(
          'div',
          { className: 'hub-actions' },
          commands.map(function (item) {
            return h(
              Btn,
              {
                key: item.cmd,
                primary: cmd === item.cmd,
                title: item.desc,
                onClick: function () {
                  setCmd(item.cmd);
                  if (item.impl === 'local' && (item.cmd === '/status' || item.cmd === '/mcp' || item.cmd === '/diff' || item.cmd === '/usage' || item.cmd === '/init')) fire(item.cmd, '');
                },
              },
              item.cmd
            );
          })
        ),
        h(
          'div',
          { className: 'hub-form' },
          h('div', { className: 'hub-hint' }, (commands.filter(function (item) { return item.cmd === cmd; })[0] || {}).desc || '选择命令'),
          h(
            'div',
            { className: 'hub-toolbar' },
            h('span', { className: 'hub-mono' }, cmd),
            h('input', {
              className: 'hub-input',
              style: { maxWidth: '320px' },
              value: args,
              placeholder: cmd === '/model' || cmd === '/approvals' || cmd === '/sandbox' ? '参数（留空=查询）' : '参数（可空）',
              onChange: function (event) { setArgs(event.target.value); },
            }),
            h(Btn, { primary: true, disabled: busy, onClick: function () { fire(cmd, args); } }, busy ? '执行中…' : '执行')
          )
        ),
        out
          ? h(
              'div',
              { className: 'hub-out' },
              h('div', { className: 'hub-outHead' }, h(Chip, { tone: out.ok ? 'ok' : 'warn', dot: true }, out.ok ? 'ok' : '提示'), h('span', { className: 'hub-mono' }, cmd)),
              h('div', { className: 'hub-outBody' }, h('pre', { className: 'hub-pre' }, out.text || out.error || '(无输出)'))
            )
          : null
      );
    }

    function CodexConfig() {
      var [config, setConfig] = React.useState(null);
      var [draft, setDraft] = React.useState('');
      var [note, setNote] = React.useState('');

      var load = function () {
        apiGet('/api/codex/config').then(function (json) {
          setConfig(json);
          setDraft(json.raw || '');
        });
      };
      React.useEffect(load, []);

      if (!config) return h(Loading);

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h(Chip, { tone: config.exists ? 'ok' : 'bad', dot: true }, config.exists ? 'config.toml' : '不存在'),
          h('span', { className: 'hub-hint hub-mono' }, short(config.path, 70)),
          h(Chip, null, fmtBytes(config.bytes || 0))
        ),
        h('textarea', {
          className: 'hub-area',
          style: { minHeight: '320px' },
          value: draft,
          spellCheck: false,
          onChange: function (event) { setDraft(event.target.value); },
        }),
        h(
          'div',
          { className: 'hub-toolbar' },
          h(
            Btn,
            {
              primary: true,
              disabled: !config.exists,
              onClick: function () {
                apiPost('/api/codex/config', { raw: draft }).then(function (json) {
                  setNote(json.ok ? '已保存，备份：' + json.backup : '失败：' + json.error);
                  load();
                });
              },
            },
            '保存'
          ),
          h(Btn, { onClick: load }, '丢弃改动'),
          h('span', { className: 'hub-hint' }, '保存前自动备份上一次的 config.toml')
        ),
        note ? h('div', { className: 'hub-hint' }, note) : null,
        h(
          'div',
          { className: 'hub-table' },
          h('div', { className: 'hub-hint' }, '解析出的顶层键：'),
          h('pre', { className: 'hub-pre' }, (config.root || []).map(function (entry) { return entry.key + ' = ' + entry.value; }).join('\n') || '（空）')
        )
      );
    }

    function CodexRun(props) {
      var [info, setInfo] = React.useState(null);
      var [prompt, setPrompt] = React.useState('');
      var [model, setModel] = React.useState('');
      var [sandbox, setSandbox] = React.useState('');
      var [binPath, setBinPath] = React.useState('');
      var [out, setOut] = React.useState(null);
      var [busy, setBusy] = React.useState(false);

      var load = function () {
        apiGet('/api/codex/run-info').then(setInfo);
      };
      React.useEffect(load, []);

      var fire = function () {
        if (!prompt.trim()) return;
        setBusy(true);
        setOut(null);
        apiPost('/api/codex/run', { prompt: prompt, cwd: props.cwd, model: model, sandbox: sandbox }).then(function (json) {
          setBusy(false);
          setOut(json);
        });
      };

      if (!info) return h(Loading, { text: '检测 codex CLI…' });

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          info.found ? h(Chip, { tone: 'ok', dot: true }, 'CLI 就绪') : h(Chip, { tone: 'bad', dot: true }, '未检测到 codex CLI'),
          info.found ? h('span', { className: 'hub-hint hub-mono' }, short(info.bin, 64)) : null,
          info.found ? h(Chip, null, info.version || '版本未知') : null,
          h('span', { className: 'hub-grow' }),
          h(Btn, { onClick: load, icon: 'pulse' }, '重新检测')
        ),
        info.found
          ? null
          : h(
              'div',
              { className: 'hub-form' },
              h(
                'div',
                { className: 'hub-hint' },
                (info.sources && info.sources.length
                  ? '源码已找到：' + info.sources[0] + '。这是 Rust 工程，用你本机的工具链 build 一次就有 codex.exe —— 不需要装第三方 CLI。'
                  : '源码是 Rust 工程，在有 Rust 工具链的机器上 build 一次即可，不需要装第三方 CLI：')
              ),
              h('pre', { className: 'hub-pre' }, info.buildHint || 'cargo build --release -p codex-cli'),
              h('div', { className: 'hub-note' }, 'build 完把产物路径填进来（存在插件 run/settings.json），或者设置 DSH_CODEX_BIN：'),
              h(
                'div',
                { className: 'hub-toolbar' },
                h('input', {
                  className: 'hub-input',
                  style: { flex: '1 1 320px' },
                  value: binPath,
                  placeholder: 'D:\\codex-main\\codex-rs\\target\\release\\codex.exe',
                  onChange: function (event) { setBinPath(event.target.value); },
                }),
                h(
                  Btn,
                  {
                    primary: true,
                    disabled: !binPath.trim(),
                    onClick: function () {
                      apiPost('/api/codex/run-info', { bin: binPath }).then(function (json) {
                        setInfo(json);
                      });
                    },
                  },
                  '保存并检测'
                )
              ),
              h('details', null, h('summary', { className: 'hub-note', style: { cursor: 'pointer' } }, '已经查找过的路径'), h(
                'div',
                { className: 'hub-lines', style: { marginTop: '6px' } },
                (info.candidates || []).map(function (candidate) {
                  return h('div', { key: candidate, className: 'hub-note hub-mono' }, candidate);
                })
              )),
              info.note ? h('div', { className: 'hub-note' }, info.note) : null
            ),
        h(
          'div',
          { className: 'hub-form' },
          h('div', { className: 'hub-hint' }, '让 Codex 头跑一轮（codex exec，等价于在终端里不带 TUI 地跑）'),
          h(Field, {
            field: { key: 'prompt', type: 'long', label: '任务提示词', required: true, placeholder: '把这个仓库的 lint 报错修掉，然后跑一遍测试' },
            value: prompt,
            onChange: setPrompt,
          }),
          h(
            'div',
            { className: 'hub-toolbar' },
            h('label', { className: 'hub-field', style: { flex: '1 1 160px' } }, h('span', { className: 'hub-label' }, '模型（可空=config.toml）'), h('input', { className: 'hub-input', value: model, placeholder: 'gpt-5-codex', onChange: function (event) { setModel(event.target.value); } })),
            h('label', { className: 'hub-field', style: { flex: '1 1 160px' } }, h('span', { className: 'hub-label' }, '沙箱（可空）'), h('input', { className: 'hub-input', value: sandbox, placeholder: 'workspace-write', onChange: function (event) { setSandbox(event.target.value); } }))
          ),
          h(
            'div',
            { className: 'hub-toolbar' },
            h(Btn, { primary: true, disabled: busy || !info.found || !prompt.trim(), onClick: fire, icon: 'bolt' }, busy ? 'Codex 跑着…' : '开始执行'),
            h('span', { className: 'hub-hint' }, 'cwd: ' + (props.cwd || '宿主目录') + ' · 超时 10 分钟')
          )
        ),
        out
          ? h(
              'div',
              { className: 'hub-out' },
              h(
                'div',
                { className: 'hub-outHead' },
                h(Chip, { tone: out.ok ? 'ok' : 'bad', dot: true }, out.needsBin ? '缺少 CLI' : 'exit ' + (out.code === undefined ? '—' : out.code)),
                out.ms ? h('span', null, out.ms + ' ms') : null,
                out.bin ? h('span', { className: 'hub-mono' }, short(out.bin, 40)) : null
              ),
              h(
                'div',
                { className: 'hub-outBody' },
                out.error ? h('pre', { className: 'hub-pre hub-err' }, out.error) : null,
                out.lastMessage ? h('pre', { className: 'hub-pre' }, out.lastMessage) : null,
                !out.lastMessage && out.stdout ? h('pre', { className: 'hub-pre' }, out.stdout) : null,
                out.stderr ? h('pre', { className: 'hub-pre hub-err' }, out.stderr) : null,
                !out.error && !out.lastMessage && !out.stdout ? h('div', { className: 'hub-empty' }, '(没有输出)') : null
              )
            )
          : null
      );
    }

    var CODEX_VIEWS = {
      'codex-run': CodexRun,
      'codex-sessions': CodexSessions,
      'codex-policy': CodexPolicy,
      'codex-patch': CodexPatch,
      'codex-agents': CodexAgents,
      'codex-exec': CodexExec,
      'codex-mcp': CodexMcp,
      'codex-model': CodexModel,
      'codex-usage': CodexUsage,
      'codex-slash': CodexSlash,
      'codex-config': CodexConfig,
    };

    /** Extra rail entry: raw SQLite access, no codex binary required. */
    var CODEX_DB_MODULE = {
      id: 'codex-db',
      title: 'Codex 数据库',
      subtitle: '直读 ~/.codex/*.sqlite：threads / items / goals / logs',
      accent: '#0ea5e9',
      source: 'state_5 · thread_history',
      icon: 'archive',
    };

    function CodexTab(props) {
      var catalog = props.catalog;
      var modules = (catalog && catalog.codexModules) || [];
      if (props.nativeReady) modules = modules.concat([CODEX_DB_MODULE]);
      var active = modules.filter(function (item) { return item.id === props.activeId; })[0] || modules[0];
      if (!active) return h(Loading);
      var View = CODEX_VIEWS[active.id];
      var moduleCwd = props.cwd;
      var usesCwd = active.id === 'codex-patch' || active.id === 'codex-exec' || active.id === 'codex-agents' || active.id === 'codex-slash' || active.id === 'codex-run';

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-toolbar' },
          h(CwdBar, { cwd: props.cwd, onChange: props.onCwd }),
          h('span', { className: 'hub-sep' }),
          h('span', { className: 'hub-hint' }, usesCwd ? '这个模块按上面的目录工作' : '这个模块直接读 ~/.codex')
        ),
        h(
          'div',
          { className: 'hub-split' },
          h(
            'div',
            { className: 'hub-rail' },
            modules.map(function (item) {
              return h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: 'hub-railItem',
                  'data-active': item.id === active.id ? '1' : undefined,
                  onClick: function () { props.onSelect(item.id); },
                },
                h('span', { style: { color: item.accent || '#4d6bfe', display: 'inline-flex' } }, h(Icon, { name: item.icon || 'hub', size: 15 })),
                h('span', null, item.title)
              );
            })
          ),
          h(
            Pane,
            {
              head: [
                h('div', { key: 'title', className: 'hub-grow' }, h('h3', { className: 'hub-paneTitle' }, active.title), h('div', { className: 'hub-hint' }, active.subtitle)),
                h(Chip, { key: 'src', tone: 'ok' }, active.source || 'codex-main'),
              ].filter(Boolean),
            },
            active.id === 'codex-db'
              ? h(NativeActions, {
                  actions: (props.nativeActions || []).filter(function (action) { return action.module === 'codex-db'; }),
                  onRun: props.onNativeRun,
                  result: props.nativeResult && props.nativeResult.module === 'codex-db' ? props.nativeResult : null,
                })
              : View
                ? h(View, { cwd: moduleCwd })
                : h('div', { className: 'hub-empty' }, '这个模块还没有实现')
          )
        )
      );
    }

    /* ------------------------------------------------------------- matrix */

    function MatrixTab(props) {
      var catalog = props.catalog;
      if (!catalog) return h(Loading);
      var summary = catalog.summary || {};
      var matrix = catalog.matrix || [];

      return h(
        'div',
        { className: 'hub-section' },
        h(
          'div',
          { className: 'hub-kpis' },
          h(KPICard, { icon: 'board', label: '对比项', value: String(summary.total || matrix.length), note: 'Hermes vs DSH' }),
          h(KPICard, { icon: 'bolt', label: 'DSH 缺口', value: String(summary.gap || 0), note: 'Hermes 有，DSH 没有' }),
          h(KPICard, { icon: 'pulse', label: '部分覆盖', value: String(summary.partial || 0), note: 'DSH 有弱化版本' }),
          h(KPICard, { icon: 'shield', label: 'DSH 更强', value: String(summary.dsh || 0), note: '反过来 Hermes 没有' }),
          h(KPICard, { icon: 'hub', label: '两边都有', value: String(summary.parity || 0), note: '能力对等' })
        ),
        h(
          'div',
          { className: 'hub-matrixWrap' },
          h(
            'table',
            { className: 'hub-matrix' },
            h('thead', null, h('tr', null, ['能力域', 'Hermes', 'DSH', '结论', '面板入口'].map(function (label) { return h('th', { key: label }, label); }))),
            h(
              'tbody',
              null,
              matrix.map(function (row) {
                var entry = (catalog.hermesModules || []).filter(function (item) { return item.id === row.module; })[0];
                var verdictLabel = row.verdict === 'gap' ? 'DSH 缺失' : row.verdict === 'partial' ? '部分覆盖' : row.verdict === 'parity' ? '对等' : 'DSH 更强';
                return h(
                  'tr',
                  { key: row.area },
                  h('td', { 'data-area': '1' }, row.area),
                  h('td', null, h(StateCell, { status: row.hermes.status, text: row.hermes.note })),
                  h('td', null, h(StateCell, { status: row.dsh.status, text: row.dsh.note })),
                  h('td', null, h('span', { className: 'hub-badge', 'data-v': row.verdict }, verdictLabel)),
                  h(
                    'td',
                    null,
                    entry
                      ? h(Btn, { onClick: function () { props.onOpen('hermes', entry.id); } }, entry.title)
                      : h('span', { className: 'hub-hint' }, row.module ? row.module : '—')
                  )
                );
              })
            )
          )
        ),
        h('div', { className: 'hub-note' }, '结论口径：「缺失」= Hermes 有完整实现而 DSH 没有；「部分覆盖」= DSH 有更弱的本地版本；架构型缺口（网关进程、云端运行时）没有面板入口，只在表里标注。')
      );
    }

    /* ---------------------------------------------------------- main panel */

    function HubPanel(props) {
      var [tab, setTab] = React.useState('overview');
      var [catalog, setCatalog] = React.useState(null);
      var [overview, setOverview] = React.useState(null);
      var [refreshing, setRefreshing] = React.useState(false);
      var [error, setError] = React.useState('');
      var [activeHermes, setActiveHermes] = React.useState('gateway');
      var [activeCodex, setActiveCodex] = React.useState('codex-run');
      var [hermesResult, setHermesResult] = React.useState(null);
      var [cwd, setCwd] = React.useState('');
      var [native, setNative] = React.useState(null);
      var [nativeResult, setNativeResult] = React.useState(null);
      var [backend, setBackend] = React.useState('native');
      var [importing, setImporting] = React.useState('');
      var [importResult, setImportResult] = React.useState(null);

      var loadNative = function () {
        return apiGet('/api/native').then(function (json) {
          setNative(json);
          if (json && json.stats && json.stats.sqlite && json.stats.sqlite.ok === false) setBackend('bridge');
          return json;
        });
      };

      var changeBackend = function (next) {
        setBackend(next);
        try {
          window.localStorage.setItem('dsh-hub.backend', next);
        } catch (error) {
          /* private mode: keep it in memory only */
        }
      };

      var loadOverview = function () {
        setRefreshing(true);
        return apiGet('/api/overview').then(function (json) {
          setRefreshing(false);
          if (json && json.ok) setOverview(json);
          else setError((json && json.error) || '读取总览失败');
        });
      };

      React.useEffect(function () {
        apiGet('/api/modules').then(function (json) {
          if (json && json.matrix) setCatalog(json);
          else setError((json && json.error) || '读取模块目录失败');
        });
        loadOverview();
        loadNative().then(function (json) {
          try {
            var saved = window.localStorage.getItem('dsh-hub.backend');
            if (saved === 'bridge' || saved === 'native') {
              if (saved === 'native' && json?.stats?.sqlite?.ok === false) return;
              setBackend(saved);
            }
          } catch (error) {
            /* ignore */
          }
        });
      }, []);

      var runHermes = function (actionId, input) {
        return apiPost('/api/hermes/run', { action: actionId, input: input }).then(function (json) {
          setHermesResult(json);
          return json;
        });
      };

      var runNativeAction = function (actionId, input) {
        return apiPost('/api/native/run', { action: actionId, input: input }).then(function (json) {
          setNativeResult(json);
          return json;
        });
      };

      var doImport = function (moduleName) {
        setImporting(moduleName);
        return apiPost('/api/native/import', { module: moduleName }).then(function (json) {
          setImporting('');
          setImportResult(json);
          return loadNative();
        });
      };

      var open = function (nextTab, id) {
        setTab(nextTab);
        if (nextTab === 'hermes' && id) setActiveHermes(id);
        if (nextTab === 'codex' && id) setActiveCodex(id);
      };

      var tabs = [
        { id: 'overview', label: '概览' },
        { id: 'hermes', label: 'Hermes 模块' },
        { id: 'codex', label: 'Codex 实验室' },
        { id: 'matrix', label: '能力矩阵' },
      ];

      var hermes = (overview && overview.hermes) || {};
      var codex = (overview && overview.codex) || {};
      var summary = (catalog && catalog.summary) || {};

      var body = null;
      if (error && !catalog) body = h('div', { className: 'hub-empty hub-err' }, error);
      else if (tab === 'overview') body = h(Overview, { catalog: catalog, overview: overview, refreshing: refreshing, onRefresh: loadOverview, onOpen: open, native: native, onImportAll: doImport, importing: importing, importResult: importResult });
      else if (tab === 'hermes')
        body = h(HermesTab, {
          catalog: catalog,
          activeId: activeHermes,
          onSelect: setActiveHermes,
          onRun: runHermes,
          result: hermesResult,
          backend: backend,
          onBackend: changeBackend,
          nativeActions: (native && native.actions) || [],
          onNativeRun: runNativeAction,
          nativeResult: nativeResult,
          onImport: doImport,
          importing: importing,
          importResult: importResult,
        });
      else if (tab === 'codex')
        body = h(CodexTab, {
          catalog: catalog,
          activeId: activeCodex,
          onSelect: setActiveCodex,
          cwd: cwd,
          onCwd: setCwd,
          nativeReady: Boolean(native && native.stats && native.stats.sqlite && native.stats.sqlite.ok),
          nativeActions: (native && native.actions) || [],
          onNativeRun: runNativeAction,
          nativeResult: nativeResult,
        });
      else body = h(MatrixTab, { catalog: catalog, onOpen: open });

      return h(
        'div',
        { className: 'hub-root' },
        h(
          'div',
          { className: 'hub-head' },
          props.onBack
            ? h(Btn, { onClick: props.onBack, title: '返回对话' }, '←')
            : null,
          h(
            'div',
            { className: 'hub-grow' },
            h('h1', { className: 'hub-title' }, h(Icon, { name: 'hub', size: 19 }), '模块中枢'),
            h('p', { className: 'hub-sub' }, 'Hermes 有而 DSH 没有的 ' + (summary.gap || 0) + ' 项能力，加上 codex-main 里 ' + ((catalog && catalog.codexModules && catalog.codexModules.length) || 0) + ' 个核心功能。Hermes 走本机 CLI、Codex 走本机数据与 CLI —— 两个桌面端都不用打开。')
          ),
          h(
            'div',
            { className: 'hub-chips' },
            h(Chip, { tone: hermes.exists ? 'ok' : 'bad', dot: true }, hermes.exists ? 'Hermes ' + (hermes.version || '在线') : 'Hermes 未找到'),
            h(Chip, null, 'Codex 会话 ' + (codex.sessions === undefined ? '—' : codex.sessions)),
            h(Chip, null, '模型 ' + (codex.model || '—')),
            h(
              Chip,
              { tone: native && native.stats && native.stats.ok ? 'ok' : 'bad', dot: true },
              native && native.stats && native.stats.ok
                ? '独立存储 ' + (native.stats.tasks || 0) + ' 任务 / ' + (native.stats.sessions || 0) + ' 会话'
                : '独立存储不可用'
            ),
            h(Chip, { tone: 'warn' }, '缺口 ' + (summary.gap || 0) + ' 项')
          )
        ),
        h(
          'div',
          { className: 'hub-tabs' },
          tabs.map(function (item) {
            return h(
              'button',
              {
                key: item.id,
                type: 'button',
                className: 'hub-tab',
                'data-active': tab === item.id ? '1' : undefined,
                onClick: function () { setTab(item.id); },
              },
              item.label
            );
          })
        ),
        error && catalog ? h(ErrorLine, { error: error }) : null,
        body
      );
    }

    /* ----------------------------------------------------------- sidebar */

    function HubIcon() {
      return h(Icon, { name: 'hub', size: 18, weight: 1.5 });
    }

    function installStyles() {
      var id = 'dsh-hermes-hub-style';
      if (document.getElementById(id)) return;
      var style = document.createElement('style');
      style.id = id;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    /* -------------------------------------------------------------- apply */

    function apply(ctx) {
      if (typeof ctx.effect === 'function') ctx.effect(installStyles);
      else installStyles();

      if (!ctx || !ctx.slots || typeof ctx.slots.register !== 'function') {
        console.warn('[dsh-hermes-hub] slot service unavailable; sidebar entry skipped');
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
          {
            name: 'main',
            key: PANEL_ID,
            inject: function () {
              return { onBack: onBack };
            },
          },
          HubPanel
        );
      });

      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: PANEL_LABEL }, HubIcon);
      });
    }

    exports.apply = apply;
    exports.inject = ['slots', 'layout'];
    // Exposed for the SSR smoke test (test/client-render.mjs); the loader ignores
    // extra exports and nothing in the app imports them.
    exports.__test = {
      HubPanel: HubPanel,
      Overview: Overview,
      HermesTab: HermesTab,
      CodexTab: CodexTab,
      MatrixTab: MatrixTab,
      OutBlock: OutBlock,
      DataTable: DataTable,
      ModuleCard: ModuleCard,
      CSS: CSS,
    };
    return module.exports;
  },
});
