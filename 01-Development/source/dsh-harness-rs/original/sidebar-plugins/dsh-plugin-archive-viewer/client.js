/**
 * 归档对话查看器 · Client 半。
 *
 * 侧栏全局面板：`sidebar.panellist` 出一个「归档」入口，`main` keyed 槽位
 * （key = 面板 id）渲染整块面板——列表在左，会话正文在右。
 *
 * 数据全部来自 Host 半的 /archive-viewer/api/*：浏览器拿不到磁盘上的
 * workspace.json，也解不了会话日志的 zstd 多帧。写操作反过来只用官方服务：
 * 恢复归档走 ctx.uiWorkspace.unarchiveSession，不自己改索引文件。
 *
 * 只用 react + 内联 SVG/CSS，靠宿主注入的 ctx.slots / ctx.locale。
 */

window.__ModuleLoader__.load({
  id: 'dsh-plugin-archive-viewer',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'archive-viewer';
    const PANEL_ID = 'archive-viewer';
    const API = '/archive-viewer/api';

    const DICT = {
      zh: {
        'panel.label': '归档对话',
        'panel.title': '归档对话',
        'panel.subtitle': '归档只是从侧栏隐藏，会话日志一直留在磁盘上。这里可以读回全部内容，也能一键恢复。',
        'panel.refresh': '刷新',
        'panel.search': '搜索标题、目录或首条消息',
        'panel.count': '共 {count} 个归档会话',
        'panel.empty': '还没有归档会话。',
        'panel.emptyHint': '在侧栏会话行的「…」菜单里选「归档」，对话就会出现在这里。',
        'panel.loading': '正在读取归档索引…',
        'panel.loadFailed': '读取归档索引失败：{message}',
        'panel.retry': '重试',
        'panel.selectHint': '从左侧选一个归档会话查看内容。',
        'panel.noMatch': '没有匹配的会话。',
        'panel.noLog': '日志缺失',
        'panel.untitled': '未命名',
        'panel.restore': '恢复',
        'panel.restoring': '恢复中…',
        'panel.restored': '已恢复「{title}」',
        'panel.restoreFailed': '恢复失败：{message}',
        'panel.delete': '删除',
        'panel.confirmDelete': '确认删除？',
        'panel.deleting': '删除中…',
        'panel.deleted': '已删除「{title}」',
        'panel.deletedHint': '日志已移到 {path}，需要时可找回。',
        'panel.deleteFailed': '删除失败：{message}',
        'panel.copyId': '复制 ID',
        'panel.idCopied': '已复制会话 ID',
        'panel.openFailed': '读取会话失败：{message}',
        'panel.messages': '{count} 条消息',
        'panel.truncated': '内容过长，只显示前 {count} 条消息。',
        'panel.toolCall': '工具调用 · {name}',
        'panel.system': '系统',
        'panel.at': '{time}',
        'panel.stats': '事件 {events} · 帧 {frames} · 日志 {size}',
        'panel.zstdMissing': '当前 Node 运行时没有 zstd 支持，无法解压归档日志。',
        'panel.home': '数据目录 {home}',
        'panel.collapse': '收起',
        'panel.expand': '展开',
      },
      en: {
        'panel.label': 'Archived chats',
        'panel.title': 'Archived chats',
        'panel.subtitle': 'Archiving only hides a conversation from the sidebar; its log stays on disk. Read it all back here, or restore it in one click.',
        'panel.refresh': 'Refresh',
        'panel.search': 'Search title, directory or first message',
        'panel.count': '{count} archived conversations',
        'panel.empty': 'No archived conversations yet.',
        'panel.emptyHint': 'Pick Archive from a session row menu and it shows up here.',
        'panel.loading': 'Reading the archive index…',
        'panel.loadFailed': 'Failed to read the archive index: {message}',
        'panel.retry': 'Retry',
        'panel.selectHint': 'Pick an archived conversation on the left.',
        'panel.noMatch': 'No matching conversations.',
        'panel.noLog': 'log missing',
        'panel.untitled': 'Untitled',
        'panel.restore': 'Restore',
        'panel.restoring': 'Restoring…',
        'panel.restored': 'Restored "{title}"',
        'panel.restoreFailed': 'Restore failed: {message}',
        'panel.delete': 'Delete',
        'panel.confirmDelete': 'Confirm delete?',
        'panel.deleting': 'Deleting…',
        'panel.deleted': 'Deleted "{title}"',
        'panel.deletedHint': 'Log moved to {path}; recoverable if needed.',
        'panel.deleteFailed': 'Delete failed: {message}',
        'panel.copyId': 'Copy ID',
        'panel.idCopied': 'Session ID copied',
        'panel.openFailed': 'Failed to read the conversation: {message}',
        'panel.messages': '{count} messages',
        'panel.truncated': 'Too long; showing the first {count} messages.',
        'panel.toolCall': 'Tool call · {name}',
        'panel.system': 'System',
        'panel.at': '{time}',
        'panel.stats': '{events} events · {frames} frames · {size} log',
        'panel.zstdMissing': 'This Node runtime has no zstd support, so archived logs cannot be decompressed.',
        'panel.home': 'Data root {home}',
        'panel.collapse': 'Collapse',
        'panel.expand': 'Expand',
      },
    };

    const CSS = `
.av-root{display:flex;flex-direction:column;height:100%;min-height:0;box-sizing:border-box;padding:16px 20px 0;color:var(--dsw-alias-label-primary);font-size:13px}
.av-head{display:flex;align-items:flex-start;gap:12px;flex:none;padding-bottom:12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.av-head-main{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}
.av-title{margin:0;font-size:16px;font-weight:600;line-height:22px}
.av-subtitle{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.av-head-actions{display:flex;align-items:center;gap:8px;flex:none}
.av-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.av-btn:hover{background:var(--dsw-alias-bg-overlay)}
.av-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.av-btn[disabled]{opacity:.5;cursor:default}
.av-btn-primary{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary-contrast, #fff)}
.av-btn-ghost{background:0 0;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.av-btn-ghost:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.av-btn-danger{background:0 0;border-color:transparent;color:var(--dsw-alias-state-error-primary)}
.av-btn-danger:hover{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent)}
.av-btn-danger-armed{border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);font-weight:600}
.av-body{display:flex;gap:16px;flex:1;min-height:0;padding:12px 0 0}
.av-list-pane{display:flex;flex-direction:column;gap:8px;width:340px;flex:none;min-height:0}
.av-search{height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}
.av-search:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.av-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:4px;padding-right:4px}
.av-row{display:flex;flex-direction:column;gap:2px;width:100%;text-align:left;padding:8px 10px;border-radius:8px;border:1px solid transparent;background:0 0;color:inherit;font:inherit;cursor:pointer}
.av-row:hover{background:var(--dsw-alias-bg-layer-2)}
.av-row[data-active="true"]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.av-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.av-row-top{display:flex;align-items:center;gap:8px;min-width:0}
.av-row-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:500}
.av-row-meta{display:flex;align-items:center;gap:6px;flex:none;color:var(--dsw-alias-label-secondary);font-size:11px}
.av-row-preview{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.av-row-where{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.av-detail{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1, transparent)}
.av-detail-head{display:flex;align-items:center;gap:10px;flex:none;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}
.av-detail-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600}
.av-detail-sub{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;padding:6px 14px 0;word-break:break-all}
.av-stream{flex:1;min-height:0;overflow:auto;padding:12px 14px 20px;display:flex;flex-direction:column;gap:10px}
.av-msg{display:flex;flex-direction:column;gap:4px;max-width:100%}
.av-msg[data-role="user"]{align-items:flex-end}
.av-msg-role{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:14px}
.av-msg-body{white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:20px;padding:8px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);max-width:min(760px,100%)}
.av-msg[data-role="user"] .av-msg-body{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary-contrast, #fff)}
.av-msg[data-role="system"] .av-msg-body{background:0 0;border:1px dashed var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}
.av-tool{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:0 0;align-self:stretch;max-width:min(760px,100%)}
.av-tool-head{display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;background:0 0;border:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer;text-align:left}
.av-tool-head:hover{color:var(--dsw-alias-label-primary)}
.av-tool-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.av-tool-body{margin:0;padding:0 10px 8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary);max-height:220px;overflow:auto}
.av-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;text-align:center;padding:24px}
.av-banner{display:flex;align-items:flex-start;gap:8px;padding:8px 12px;border-radius:8px;font-size:12px;line-height:18px;margin:8px 14px 0}
.av-banner[data-kind="error"]{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);color:var(--dsw-alias-state-error-primary)}
.av-banner[data-kind="ok"]{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);color:var(--dsw-alias-brand-primary)}
.av-badge{display:inline-flex;align-items:center;height:16px;padding:0 6px;border-radius:999px;font-size:10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.av-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;border:none;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}
.av-icon-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.av-spin{animation:av-spin 1s linear infinite}
@keyframes av-spin{to{transform:rotate(360deg)}}
.av-scroll-thin::-webkit-scrollbar{width:8px;height:8px}
.av-scroll-thin::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l1);border-radius:4px}
`;

    // ── 通用小工具 ──────────────────────────────────────────────────────────

    /** 宿主没注入 t 时（例如面板在 locale 绑定完成前挂载）用内置字典兜底。 */
    const FALLBACK_LANG =
      typeof navigator !== 'undefined' && /^zh/i.test(String(navigator.language || '')) ? 'zh' : 'en';

    function fallbackTranslate(key, params) {
      const dict = DICT[FALLBACK_LANG] ?? DICT.zh;
      const text = dict[key] ?? DICT.zh[key] ?? key;
      return format(text, params);
    }

    function translator(t) {
      const base = typeof t === 'function' ? t : fallbackTranslate;
      return (key, params) => {
        try {
          const out = params === undefined ? base(key) : base(key, params);
          if (typeof out !== 'string' || out === '' || out === key) return fallbackTranslate(key, params);
          return out;
        } catch {
          return fallbackTranslate(key, params);
        }
      };
    }

    /** 把 {name} 占位符替换成参数值；缺参数时保留占位符本身。 */
    function format(text, params) {
      if (params === undefined || params === null) return text;
      return text.replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
      );
    }

    function reasonOf(reason) {
      if (reason instanceof Error) return reason.message;
      return typeof reason === 'string' ? reason : String(reason);
    }

    async function getJson(url, signal) {
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
        signal,
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok || body === null || body.ok !== true) {
        const message =
          body !== null && body.error !== undefined && typeof body.error.message === 'string'
            ? body.error.message
            : 'HTTP ' + response.status;
        throw new Error(message);
      }
      return body.data;
    }

    function formatTime(ms, locale) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
      try {
        return new Date(ms).toLocaleString(locale === undefined ? undefined : locale, {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        return '';
      }
    }

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    }

    /** 会话 id 头 8 位足够人眼区分，完整 id 走「复制 ID」。 */
    function shortId(id) {
      return typeof id === 'string' ? id.slice(0, 8) : '';
    }

    // ── 图标 ────────────────────────────────────────────────────────────────

    function ArchiveIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16;
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
        },
        h('path', { d: 'M2 5.2h12v1.4H2z' }),
        h('path', { d: 'M3.2 6.6v6.1a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V6.6' }),
        h('path', { d: 'M6.2 9.2h3.6' }),
        h('path', { d: 'M3.9 5.2l1-2.6a1 1 0 0 1 .9-.6h4.4a1 1 0 0 1 .9.6l1 2.6' }),
      );
    }

    function RefreshIcon(props) {
      const spinning = props?.spinning === true;
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 13,
          height: 13,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className: spinning ? 'av-spin' : undefined,
          'aria-hidden': true,
          focusable: false,
        },
        h('path', { d: 'M13 8a5 5 0 1 1-1.6-3.7' }),
        h('path', { d: 'M13 2.6V5.4h-2.8' }),
      );
    }

    // ── 单条消息 ────────────────────────────────────────────────────────────

    function ToolMessage(props) {
      const { message, t } = props;
      const [open, setOpen] = React.useState(false);
      const name = typeof message.name === 'string' && message.name !== '' ? message.name : 'tool';
      return h(
        'div',
        { className: 'av-tool' },
        h(
          'button',
          {
            type: 'button',
            className: 'av-tool-head',
            'aria-expanded': open,
            onClick: () => setOpen((value) => !value),
          },
          h('span', { 'aria-hidden': true }, open ? '▾' : '▸'),
          h('span', { className: 'av-tool-name' }, format(t('panel.toolCall'), { name })),
        ),
        open ? h('pre', { className: 'av-tool-body' }, message.text) : null,
      );
    }

    function MessageBubble(props) {
      const { message, t } = props;
      if (message.role === 'tool') return h(ToolMessage, { message, t });
      const roleLabel =
        message.role === 'user'
          ? '你'
          : message.role === 'system'
            ? t('panel.system')
            : '助手';
      return h(
        'div',
        { className: 'av-msg', 'data-role': message.role },
        h('div', { className: 'av-msg-role' }, roleLabel),
        h('div', { className: 'av-msg-body' }, message.text),
      );
    }

    // ── 主面板 ──────────────────────────────────────────────────────────────

    function ArchivePanel(props) {
      const t = translator(props?.t);
      const unarchiveSession = props?.unarchiveSession;

      const [list, setList] = React.useState({
        status: 'loading',
        sessions: [],
        error: '',
        home: '',
        zstd: true,
        scannedAt: 0,
      });
      const [query, setQuery] = React.useState('');
      const [selectedId, setSelectedId] = React.useState('');
      const [detail, setDetail] = React.useState({ status: 'idle', data: null, error: '' });
      const [busyId, setBusyId] = React.useState('');
      const [notice, setNotice] = React.useState(null);
      // 删除是两段式：第一次点只进入待确认，4 秒内再点才真删。
      const [pendingDelete, setPendingDelete] = React.useState('');
      const [deletingId, setDeletingId] = React.useState('');

      const loadList = React.useCallback(async (refresh) => {
        setList((previous) => ({ ...previous, status: 'loading', error: '' }));
        try {
          const data = await getJson(API + '/list' + (refresh === true ? '?refresh=1' : ''));
          setList({
            status: 'ready',
            sessions: Array.isArray(data.sessions) ? data.sessions : [],
            error: '',
            home: typeof data.home === 'string' ? data.home : '',
            zstd: data.zstd !== false,
            scannedAt: typeof data.scannedAt === 'number' ? data.scannedAt : Date.now(),
          });
          setSelectedId((current) => {
            if (typeof current === 'string' && current !== '') return current;
            const first = Array.isArray(data.sessions) && data.sessions.length > 0 ? data.sessions[0] : null;
            return first === null ? '' : first.id;
          });
        } catch (error) {
          setList((previous) => ({ ...previous, status: 'error', error: reasonOf(error) }));
        }
      }, []);

      React.useEffect(() => {
        loadList(false);
      }, [loadList]);

      // 详情按选中项拉取；切得太快时用 AbortController 掐掉上一个请求。
      React.useEffect(() => {
        if (typeof selectedId !== 'string' || selectedId === '') {
          setDetail({ status: 'idle', data: null, error: '' });
          return undefined;
        }
        const controller = new AbortController();
        let alive = true;
        setDetail({ status: 'loading', data: null, error: '' });
        getJson(API + '/session?id=' + encodeURIComponent(selectedId), controller.signal)
          .then((data) => {
            if (!alive) return;
            setDetail({ status: 'ready', data, error: '' });
          })
          .catch((error) => {
            if (!alive || controller.signal.aborted) return;
            setDetail({ status: 'error', data: null, error: reasonOf(error) });
          });
        return () => {
          alive = false;
          controller.abort();
        };
      }, [selectedId]);

      React.useEffect(() => {
        if (notice === null) return undefined;
        const timer = setTimeout(() => setNotice(null), 6000);
        return () => clearTimeout(timer);
      }, [notice]);

      React.useEffect(() => {
        if (pendingDelete === '') return undefined;
        const timer = setTimeout(() => setPendingDelete(''), 4000);
        return () => clearTimeout(timer);
      }, [pendingDelete]);

      const sessions = list.sessions;
      const normalizedQuery = query.trim().toLowerCase();
      const filtered = React.useMemo(() => {
        if (normalizedQuery === '') return sessions;
        return sessions.filter((session) => {
          const haystack = [session.title, session.firstInput, session.cwd, session.workspaceTitle, session.id]
            .filter((value) => typeof value === 'string')
            .join('\n')
            .toLowerCase();
          return haystack.includes(normalizedQuery);
        });
      }, [sessions, normalizedQuery]);

      const restore = React.useCallback(
        (session) => {
          if (typeof unarchiveSession !== 'function') return;
          const title = session.title !== '' ? session.title : t('panel.untitled');
          setBusyId(session.id);
          Promise.resolve()
            .then(() => unarchiveSession(session.id))
            .then(() => {
              setNotice({ kind: 'ok', text: format(t('panel.restored'), { title }) });
              setBusyId('');
              loadList(true);
            })
            .catch((error) => {
              setNotice({ kind: 'error', text: format(t('panel.restoreFailed'), { message: reasonOf(error) }) });
              setBusyId('');
            });
        },
        [unarchiveSession, loadList, t],
      );

      const removeSession = React.useCallback(
        (session) => {
          const title = session.title !== '' ? session.title : t('panel.untitled');
          setDeletingId(session.id);
          setPendingDelete('');
          fetch(API + '/delete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json', 'content-type': 'application/json' },
            body: JSON.stringify({ id: session.id }),
          })
            .then(async (response) => {
              let body = null;
              try {
                body = await response.json();
              } catch {
                body = null;
              }
              if (!response.ok || body === null || body.ok !== true) {
                const message =
                  body !== null && body.error !== undefined && typeof body.error.message === 'string'
                    ? body.error.message
                    : 'HTTP ' + response.status;
                throw new Error(message);
              }
              return body.data;
            })
            .then((data) => {
              const hint =
                data !== null && typeof data?.trashedTo === 'string' && data.trashedTo !== ''
                  ? ' ' + format(t('panel.deletedHint'), { path: data.trashedTo })
                  : '';
              setNotice({ kind: 'ok', text: format(t('panel.deleted'), { title }) + hint });
              setDeletingId('');
              setSelectedId((current) => (current === session.id ? '' : current));
              loadList(true);
            })
            .catch((error) => {
              setNotice({ kind: 'error', text: format(t('panel.deleteFailed'), { message: reasonOf(error) }) });
              setDeletingId('');
            });
        },
        [loadList, t],
      );

      const requestDelete = React.useCallback(
        (session) => {
          if (pendingDelete !== session.id) {
            setPendingDelete(session.id);
            return;
          }
          removeSession(session);
        },
        [pendingDelete, removeSession],
      );

      const copyId = React.useCallback(
        (id) => {
          try {
            void navigator.clipboard?.writeText(id);
            setNotice({ kind: 'ok', text: t('panel.idCopied') });
          } catch {
            /* 剪贴板不可用时静默：id 本身已经显示在详情里 */
          }
        },
        [t],
      );

      const selected = sessions.find((session) => session.id === selectedId) ?? null;

      const listBody =
        list.status === 'loading' && sessions.length === 0
          ? h('div', { className: 'av-empty' }, t('panel.loading'))
          : list.status === 'error'
            ? h(
                'div',
                { className: 'av-empty' },
                h('span', null, format(t('panel.loadFailed'), { message: list.error })),
                h(
                  'button',
                  { type: 'button', className: 'av-btn', onClick: () => loadList(true) },
                  t('panel.retry'),
                ),
              )
            : sessions.length === 0
              ? h(
                  'div',
                  { className: 'av-empty' },
                  h('span', null, t('panel.empty')),
                  h('span', null, t('panel.emptyHint')),
                )
              : filtered.length === 0
                ? h('div', { className: 'av-empty' }, t('panel.noMatch'))
                : filtered.map((session) => {
                    const title = session.title !== '' ? session.title : t('panel.untitled');
                    const preview = session.firstInput !== '' ? session.firstInput : session.id;
                    const time = formatTime(session.updatedAt ?? session.createdAt);
                    const where =
                      session.workspaceTitle !== '' && session.workspaceTitle !== undefined
                        ? session.workspaceTitle
                        : session.cwd;
                    return h(
                      'div',
                      {
                        key: session.id,
                        className: 'av-row',
                        'data-active': session.id === selectedId ? 'true' : 'false',
                        role: 'button',
                        tabIndex: 0,
                        onClick: () => setSelectedId(session.id),
                        onKeyDown: (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedId(session.id);
                          }
                        },
                      },
                      h(
                        'div',
                        { className: 'av-row-top' },
                        h('span', { className: 'av-row-title', title }, title),
                        time !== '' ? h('span', { className: 'av-row-meta' }, time) : null,
                      ),
                      h('div', { className: 'av-row-preview' }, preview),
                      h(
                        'div',
                        { className: 'av-row-top' },
                        h(
                          'span',
                          { className: 'av-row-where' },
                          where + (session.hasLog === false ? ' · ' + t('panel.noLog') : ''),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'av-btn av-btn-ghost',
                            style: { height: '22px', padding: '0 6px' },
                            disabled: busyId === session.id,
                            onClick: (event) => {
                              event.stopPropagation();
                              restore(session);
                            },
                            onKeyDown: (event) => event.stopPropagation(),
                          },
                          busyId === session.id ? t('panel.restoring') : t('panel.restore'),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className:
                              'av-btn av-btn-ghost av-btn-danger' +
                              (pendingDelete === session.id ? ' av-btn-danger-armed' : ''),
                            style: { height: '22px', padding: '0 6px' },
                            disabled: busyId === session.id || deletingId === session.id,
                            title: pendingDelete === session.id ? t('panel.confirmDelete') : t('panel.delete'),
                            onClick: (event) => {
                              event.stopPropagation();
                              requestDelete(session);
                            },
                            onKeyDown: (event) => event.stopPropagation(),
                          },
                          deletingId === session.id
                            ? t('panel.deleting')
                            : pendingDelete === session.id
                              ? t('panel.confirmDelete')
                              : t('panel.delete'),
                        ),
                      ),
                    );
                  });

      const detailBody = (() => {
        if (selected === null) {
          return h('div', { className: 'av-empty' }, t('panel.selectHint'));
        }
        if (detail.status === 'loading') {
          return h('div', { className: 'av-empty' }, t('panel.loading'));
        }
        if (detail.status === 'error') {
          return h(
            'div',
            { className: 'av-empty' },
            h('span', null, format(t('panel.openFailed'), { message: detail.error })),
          );
        }
        if (detail.status !== 'ready' || detail.data === null) {
          return h('div', { className: 'av-empty' }, t('panel.selectHint'));
        }
        const data = detail.data;
        if (data.missing === true) {
          return h('div', { className: 'av-empty' }, t('panel.noLog'));
        }
        const messages = Array.isArray(data.messages) ? data.messages : [];
        if (messages.length === 0) {
          return h('div', { className: 'av-empty' }, t('panel.empty'));
        }
        const stats = data.stats ?? {};
        const subParts = [];
        if (data.cwd !== '') subParts.push(data.cwd);
        subParts.push(format(t('panel.messages'), { count: messages.length }));
        if (typeof stats.events === 'number') {
          subParts.push(
            format(t('panel.stats'), {
              events: stats.events,
              frames: stats.frames ?? 0,
              size: formatBytes(stats.bytes ?? 0),
            }),
          );
        }
        return h(
          React.Fragment,
          null,
          h('div', { className: 'av-detail-sub' }, subParts.join(' · ')),
          data.truncated === true
            ? h(
                'div',
                { className: 'av-banner', 'data-kind': 'error' },
                format(t('panel.truncated'), { count: messages.length }),
              )
            : null,
          h(
            'div',
            { className: 'av-stream av-scroll-thin' },
            messages.map((message, index) =>
              h(MessageBubble, { key: index + '-' + (message.role ?? 'x'), message, t }),
            ),
          ),
        );
      })();

      return h(
        'div',
        { className: 'av-root', 'data-plugin-panel': PANEL_ID },
        h(
          'header',
          { className: 'av-head' },
          h(
            'div',
            { className: 'av-head-main' },
            h('h1', { className: 'av-title' }, t('panel.title')),
            h('p', { className: 'av-subtitle' }, t('panel.subtitle')),
          ),
          h(
            'div',
            { className: 'av-head-actions' },
            h('span', { className: 'av-badge' }, format(t('panel.count'), { count: sessions.length })),
            h(
              'button',
              {
                type: 'button',
                className: 'av-btn',
                onClick: () => loadList(true),
                disabled: list.status === 'loading',
              },
              h(RefreshIcon, { spinning: list.status === 'loading' }),
              t('panel.refresh'),
            ),
          ),
        ),
        list.zstd === false
          ? h('div', { className: 'av-banner', 'data-kind': 'error' }, t('panel.zstdMissing'))
          : null,
        notice !== null
          ? h('div', { className: 'av-banner', 'data-kind': notice.kind }, notice.text)
          : null,
        h(
          'div',
          { className: 'av-body' },
          h(
            'div',
            { className: 'av-list-pane' },
            h('input', {
              className: 'av-search',
              type: 'search',
              value: query,
              placeholder: t('panel.search'),
              'aria-label': t('panel.search'),
              onChange: (event) => setQuery(event.target.value),
            }),
            h('div', { className: 'av-list av-scroll-thin' }, listBody),
          ),
          h(
            'div',
            { className: 'av-detail' },
            selected !== null
              ? h(
                  'div',
                  { className: 'av-detail-head' },
                  h(
                    'span',
                    { className: 'av-detail-title' },
                    selected.title !== '' ? selected.title : t('panel.untitled'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'av-btn av-btn-ghost',
                      onClick: () => copyId(selected.id),
                      title: selected.id,
                    },
                    t('panel.copyId'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'av-btn av-btn-primary',
                      disabled: busyId === selected.id,
                      onClick: () => restore(selected),
                    },
                    busyId === selected.id ? t('panel.restoring') : t('panel.restore'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className:
                        'av-btn av-btn-danger' +
                        (pendingDelete === selected.id ? ' av-btn-danger-armed' : ''),
                      disabled: busyId === selected.id || deletingId === selected.id,
                      onClick: () => requestDelete(selected),
                    },
                    deletingId === selected.id
                      ? t('panel.deleting')
                      : pendingDelete === selected.id
                        ? t('panel.confirmDelete')
                        : t('panel.delete'),
                  ),
                )
              : null,
            detailBody,
          ),
        ),
      );
    }

    // ── 生命周期 ────────────────────────────────────────────────────────────

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'archive-viewer: dictionaries');
        const t = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : fallbackTranslate;

        const tag = document.createElement('style');
        tag.dataset.pluginCss = 'dsh-plugin-archive-viewer';
        tag.textContent = CSS;
        document.head.appendChild(tag);
        ctx.effect(
          () => () => {
            tag.remove();
          },
          'archive-viewer: styles',
        );

        const unarchive = (sessionId) => {
          const uiWorkspace = ctx.uiWorkspace;
          if (!uiWorkspace || typeof uiWorkspace.unarchiveSession !== 'function') {
            return Promise.reject(new Error('uiWorkspace.unarchiveSession unavailable'));
          }
          return uiWorkspace.unarchiveSession(sessionId);
        };

        ctx.slots.inject('sidebar.panellist', function* () {
          yield ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 20,
              label: () => t('panel.label'),
              locale: NS,
            },
            (iconProps) => h(ArchiveIcon, { size: iconProps?.size }),
          );
        });

        ctx.slots.inject('main', function* () {
          yield ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              inject: () => ({ unarchiveSession: unarchive }),
            },
            ArchivePanel,
          );
        });
      },
    };
  },
});
