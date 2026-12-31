// Muse 本地版 — 独立重写的 Muse 桌面端（零外部依赖、无登录、不连接 Meta 后端）
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const icon = (name, cls = 'ico') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const state = {
  route: 'chat',
  panelHidden: false,
  profile: { name: '本地用户', color: '#7c6cff', agentName: 'Muse', agentColor: '#f2a65a' },
  settings: null,
  runtime: null,
  conversations: [],
  activeId: null,
  active: null,
  memory: [],
  spaces: [],
  goals: [],
  spaceTemplates: [],
  feed: [],
  feedStats: {},
  feedFilter: 'all',
  ideaCat: '全部',
  search: '',
  searchQ: '',
  searchResults: [],
  activeSpaceId: null,
  fileScope: 'workspace',
  fileKind: 'all',
  fileDir: '',
  fileEntries: [],
  openFile: null,
  attachments: [],
  streaming: null,
  drawerOpen: false,
  goalDraft: '',
  modalOpen: false,
  dsh: null,
  schedules: [],
  inbox: [],
  taskTab: 'schedules',
  schedDraft: { name: '', prompt: '', mode: 'interval', everyMinutes: 60, at: '09:00' },
};

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------
async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, init);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.error) || `请求失败 (${res.status})`);
  return data;
}

function toast(text, ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = text;
  $('#toast-root').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .2s'; setTimeout(() => t.remove(), 220); }, ms);
}

const fmtTime = (ts) => new Date(ts || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
function timeAgo(ts) {
  const d = Date.now() - (ts || 0);
  if (d < 60e3) return '刚刚';
  if (d < 3600e3) return `${Math.floor(d / 60e3)} 分钟前`;
  if (d < 86400e3) return `${Math.floor(d / 3600e3)} 小时前`;
  if (d < 7 * 86400e3) return `${Math.floor(d / 86400e3)} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}
function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function agentAvatar(cls = 'blob') {
  return `<img class="${cls} avatar-img" src="/avatar.png" alt="" draggable="false">`;
}

// ---------------------------------------------------------------------------
// Markdown 渲染（自研轻量实现）
// ---------------------------------------------------------------------------
const CODE_RE = /```([\w+.#-]*)[ \t]*\n?([\s\S]*?)```/g;
const HL_KW = {
  js: ['const','let','var','function','return','if','else','for','while','do','switch','case','break','continue','class','extends','new','this','super','import','export','from','default','async','await','try','catch','finally','throw','typeof','instanceof','null','undefined','true','false','yield','static','get','set','of','in'],
  py: ['def','class','return','if','elif','else','for','while','import','from','as','with','try','except','finally','raise','lambda','yield','pass','break','continue','and','or','not','in','is','None','True','False','self','async','await','global','nonlocal','assert'],
  rs: ['fn','let','mut','const','struct','enum','impl','trait','pub','use','mod','match','if','else','for','while','loop','return','break','continue','in','as','ref','move','where','async','await','dyn','Self','self','true','false','unsafe','extern','crate','super'],
  go: ['package','import','func','var','const','type','struct','interface','map','chan','go','defer','if','else','for','range','return','break','continue','switch','case','default','select','nil','true','false','make','len'],
  c: ['int','long','short','char','float','double','void','struct','typedef','enum','union','static','const','unsigned','signed','return','if','else','for','while','do','switch','case','break','continue','sizeof','include','define','class','public','private','protected','virtual','namespace','using','template','new','delete','true','false','nullptr','auto','bool','string','std'],
  java: ['public','private','protected','class','interface','extends','implements','static','final','void','int','long','double','float','boolean','char','String','new','return','if','else','for','while','do','switch','case','break','continue','try','catch','finally','throw','throws','import','package','this','super','null','true','false','abstract','synchronized'],
  sql: ['SELECT','FROM','WHERE','INSERT','INTO','VALUES','UPDATE','SET','DELETE','CREATE','TABLE','ALTER','DROP','INDEX','JOIN','LEFT','RIGHT','INNER','ON','AS','GROUP','BY','ORDER','HAVING','LIMIT','AND','OR','NOT','NULL','IS','IN','LIKE','DISTINCT','UNION'],
  sh: ['if','then','else','elif','fi','for','while','do','done','case','esac','function','return','export','local','echo','cd','exit','set','unset','source','readonly','in'],
};
const KW_ALIAS = { javascript: 'js', jsx: 'js', ts: 'js', typescript: 'js', tsx: 'js', mjs: 'js', cjs: 'js', json: 'js', python: 'py', py3: 'py', rust: 'rs', golang: 'go', 'c++': 'c', cpp: 'c', csharp: 'java', cs: 'java', bash: 'sh', zsh: 'sh', shell: 'sh', console: 'sh', postgres: 'sql', mysql: 'sql', postgresql: 'sql' };

function highlight(code, lang) {
  const key = KW_ALIAS[(lang || '').toLowerCase()] || (lang || '').toLowerCase();
  const kws = HL_KW[key];
  if (!kws) return esc(code);
  const kwRe = kws.map((k) => k.replace(/[.*+?^${}()|[\]\\$]/g, '\\$&')).join('|');
  const re = new RegExp(
    `(\\/\\/[^\\n]*|#[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)` +
    `|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)` +
    `|\\b(\\d+(?:\\.\\d+)?)\\b` +
    `|\\b(${kwRe})\\b` +
    `|([A-Za-z_$][\\w$]*)(?=\\s*\\()`,
    'g',
  );
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index));
    if (m[1]) out += `<span class="tok-com">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="tok-str">${esc(m[2])}</span>`;
    else if (m[3]) out += `<span class="tok-num">${esc(m[3])}</span>`;
    else if (m[4]) out += `<span class="tok-kw">${esc(m[4])}</span>`;
    else if (m[5]) out += `<span class="tok-fn">${esc(m[5])}</span>`;
    else out += esc(m[0]);
    last = m.index + m[0].length;
  }
  out += esc(code.slice(last));
  return out;
}

function inlineMd(text) {
  const codes = [];
  let t = esc(text);
  t = t.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0001${codes.length - 1}\u0001`; });
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  t = t.replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/__([\s\S]+?)__/g, '<strong>$1</strong>');
  t = t.replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s).,!?:;，。！？]|$)/g, '$1<em>$2</em>');
  t = t.replace(/~~([\s\S]+?)~~/g, '<del>$1</del>');
  t = t.replace(/\u0001(\d+)\u0001/g, (_, i) => `<code class="inline">${codes[Number(i)]}</code>`);
  return t;
}

function renderMarkdown(src) {
  let text = String(src ?? '').replace(/\r\n/g, '\n');
  const blocks = [];
  const fences = (text.match(/```/g) || []).length;
  if (fences % 2 === 1) text += '\n```';
  text = text.replace(CODE_RE, (_, lang, code) => {
    blocks.push({ lang: (lang || '').trim(), code: code.replace(/\n$/, '') });
    return `\n\u0000CB${blocks.length - 1}\u0000\n`;
  });
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  const isBlank = (l) => !l.trim();

  while (i < lines.length) {
    const line = lines[i];
    const cb = /^\u0000CB(\d+)\u0000$/.exec(line.trim());
    if (cb) {
      const { lang, code } = blocks[Number(cb[1])];
      out.push(`<div class="code-block"><div class="code-head"><span class="code-lang">${esc(lang || 'code')}</span><button class="code-copy" data-act="copy-code">${icon('copy')}复制</button></div><pre><code>${highlight(code, lang)}</code></pre></div>`);
      i++;
      continue;
    }
    if (isBlank(line)) { i++; continue; }
    let m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) { const lvl = Math.min(4, m[1].length); out.push(`<h${lvl}>${inlineMd(m[2].replace(/\s+#+\s*$/, ''))}</h${lvl}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<blockquote>${buf.map((l) => `<p>${inlineMd(l)}</p>`).join('')}</blockquote>`);
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const split = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const head = split(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) { rows.push(split(lines[i])); i++; }
      out.push(`<table><thead><tr>${head.map((h) => `<th>${inlineMd(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i])) { items[items.length - 1] += ' ' + lines[i].trim(); i++; }
      }
      out.push(`<ul>${items.map((it) => `<li>${inlineMd(it)}</li>`).join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i])) { items[items.length - 1] += ' ' + lines[i].trim(); i++; }
      }
      out.push(`<ol>${items.map((it) => `<li>${inlineMd(it)}</li>`).join('')}</ol>`);
      continue;
    }
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && !/^(#{1,6})\s+/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+[.)]\s+/.test(lines[i]) && !/^\s*>/.test(lines[i]) && !/^\u0000CB\d+\u0000$/.test(lines[i].trim()) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    if (!para.length) { para.push(lines[i]); i++; }
    out.push(`<p>${para.map((l) => inlineMd(l)).join('<br>')}</p>`);
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// 路由 / 渲染
// ---------------------------------------------------------------------------
const ROUTES = [
  { id: 'chat', icon: 'chat', label: '对话' },
  { id: 'search', icon: 'search', label: '搜索' },
  { id: 'feed', icon: 'feed', label: '动态' },
  { id: 'ideas', icon: 'bulb', label: '灵感' },
  { id: 'goals', icon: 'goal', label: '目标' },
  { id: 'spaces', icon: 'grid', label: '空间' },
  { id: 'files', icon: 'files', label: '文件' },
  { id: 'tasks', icon: 'clock', label: '任务与收件箱' },
  { id: 'dsh', icon: 'wrench', label: 'DSH 桥接' },
];

function providerLabel() {
  const s = state.settings || {};
  if (s.provider !== 'openai' || !s.baseUrl) return '离线模式';
  return s.model || '未选模型';
}

function renderRail() {
  const rail = $('#rail');
  rail.innerHTML = `
    <div class="rail-avatar" data-act="drawer" title="${esc(state.profile.agentName || 'Muse')} · 代理面板">${agentAvatar('blob')}</div>
    ${ROUTES.map((r) => `<button class="rail-btn ${state.route === r.id ? 'active' : ''}" data-act="route" data-route="${r.id}" title="${r.label}">${icon(r.icon)}</button>`).join('')}
    <div class="rail-spacer"></div>
    <button class="rail-btn" data-act="settings" title="设置 (Ctrl+,)">${icon('gear')}</button>
    <button class="rail-btn" data-act="menu-open" title="菜单">${icon('menu')}</button>`;
}

function renderPanel() {
  const panel = $('#panel');
  const show = !state.panelHidden && state.route !== 'search';
  panel.classList.toggle('hidden', !show);
  if (!show) { panel.innerHTML = ''; return; }
  let html = '';
  if (state.route === 'chat') html = panelChat();
  else if (state.route === 'feed') html = panelFeed();
  else if (state.route === 'ideas') html = panelIdeas();
  else if (state.route === 'goals') html = panelGoals();
  else if (state.route === 'spaces') html = panelSpaces();
  else if (state.route === 'files') html = panelFiles();
  else if (state.route === 'tasks') html = panelTasks();
  else if (state.route === 'dsh') html = panelDsh();
  panel.innerHTML = html;
}

function panelChat() {
  return `
    <div class="panel-head">
      <div class="panel-title">对话 <span class="count">${state.conversations.length}</span></div>
      <button class="icon-btn primary" data-act="new-chat" title="新对话 (Ctrl+N)">${icon('plus')}</button>
    </div>
    <div class="panel-search">
      <div class="box">${icon('search')}<input id="chat-search" data-bind="chat-search" placeholder="搜索对话" value="${esc(state.search)}" autocomplete="off"></div>
    </div>
    <div class="panel-list" id="panel-list">${chatListHtml()}</div>`;
}

function chatListHtml() {
  const q = state.search.trim().toLowerCase();
  const list = state.conversations.filter((c) => !q || (c.title || '').toLowerCase().includes(q) || (c.preview || '').toLowerCase().includes(q));
  if (!list.length) return `<div class="p-empty">${q ? '没有匹配的对话' : '还没有对话<br>点右上角 + 开始新的对话'}</div>`;
  const item = (c) => `
    <div class="p-item ${c.id === state.activeId ? 'active' : ''}" data-act="open-chat" data-id="${c.id}">
      <div class="p-text">
        <div class="p-title">${c.pinned ? '📌 ' : ''}${esc(c.title || '新对话')}</div>
        <div class="p-sub">${timeAgo(c.updatedAt)} · ${c.messageCount} 条消息</div>
      </div>
      <div class="p-actions">
        <button data-act="pin-chat" data-id="${c.id}" title="${c.pinned ? '取消置顶' : '置顶'}">${icon('pin')}</button>
        <button data-act="del-chat" data-id="${c.id}" title="删除">${icon('trash')}</button>
      </div>
    </div>`;
  return list.map(item).join('');
}

function panelFeed() {
  const filters = [['all', '全部动态'], ['chat', '对话'], ['goal', '目标'], ['space', '空间'], ['memory', '记忆']];
  return `
    <div class="panel-head"><div class="panel-title">动态</div></div>
    <div class="panel-list">
      ${filters.map(([k, l]) => `<div class="p-item ${state.feedFilter === k ? 'active' : ''}" data-act="feed-filter" data-filter="${k}"><div class="p-text"><div class="p-title">${l}</div></div></div>`).join('')}
    </div>`;
}

function panelIdeas() {
  const cats = ['全部', '效率', '生活', '工作', '学习', '编程'];
  return `
    <div class="panel-head"><div class="panel-title">灵感</div></div>
    <div class="panel-list">
      ${cats.map((c) => `<div class="p-item ${state.ideaCat === c ? 'active' : ''}" data-act="idea-cat" data-cat="${c}"><div class="p-text"><div class="p-title">${c}</div></div></div>`).join('')}
    </div>`;
}

function panelGoals() {
  return `
    <div class="panel-head">
      <div class="panel-title">目标 <span class="count">${state.goals.length}</span></div>
      <button class="icon-btn primary" data-act="goal-focus" title="新目标">${icon('plus')}</button>
    </div>
    <div class="panel-list">
      ${state.goals.length ? state.goals.map((g) => `
        <div class="p-item">
          <div class="p-emoji">${icon('goal')}</div>
          <div class="p-text"><div class="p-title">${esc(g.title)}</div><div class="p-sub">${esc(g.category)} · 进度 ${g.progress}%</div></div>
        </div>`).join('') : `<div class="p-empty">还没有目标<br>点右上角 + 添加第一个目标</div>`}
    </div>`;
}

function panelSpaces() {
  return `
    <div class="panel-head">
      <div class="panel-title">空间 <span class="count">${state.spaces.length}</span></div>
      <button class="icon-btn primary" data-act="space-new" title="新建空间">${icon('plus')}</button>
    </div>
    <div class="panel-list">
      ${state.spaces.length ? state.spaces.map((s) => `
        <div class="p-item ${s.id === state.activeSpaceId ? 'active' : ''}" data-act="open-space" data-id="${s.id}">
          <div class="p-emoji">${esc(s.emoji || '🧩')}</div>
          <div class="p-text"><div class="p-title">${esc(s.name)}</div><div class="p-sub">${esc((state.spaceTemplates.find((t) => t.id === s.template) || {}).label || '空间')}</div></div>
          <div class="p-actions"><button data-act="del-space" data-id="${s.id}" title="删除空间">${icon('trash')}</button></div>
        </div>`).join('') : `<div class="p-empty">还没有空间<br>点右上角 + 创建一个</div>`}
    </div>
    <div class="panel-foot"><div class="p-item" data-act="route" data-route="files"><div class="p-emoji">${icon('files')}</div><div class="p-text"><div class="p-title">系统文件</div></div></div></div>`;
}

function panelFiles() {
  const scopes = [['workspace', '工作区文件', 'files'], ['uploads', '对话附件', 'note']];
  return `
    <div class="panel-head">
      <div class="panel-title">文件</div>
      <button class="icon-btn primary" data-act="file-new" title="新建文件">${icon('plus')}</button>
    </div>
    <div class="panel-list">
      <div class="panel-section">${icon('files')}位置</div>
      ${scopes.map(([k, l, ic]) => `<div class="p-item ${state.fileScope === k ? 'active' : ''}" data-act="files-scope" data-scope="${k}"><div class="p-emoji">${icon(ic)}</div><div class="p-text"><div class="p-title">${l}</div></div></div>`).join('')}
      <div class="panel-section">${icon('info')}说明</div>
      <div class="p-empty" style="text-align:left;padding:4px 8px">这里是本机目录，不联网。模型可通过本地工具读取/写入工作区文件。</div>
    </div>`;
}

function renderMain() {
  const inner = $('#main-inner');
  if (state.route === 'chat') inner.innerHTML = chatViewHtml();
  else if (state.route === 'feed') inner.innerHTML = feedViewHtml();
  else if (state.route === 'ideas') inner.innerHTML = ideasViewHtml();
  else if (state.route === 'goals') inner.innerHTML = goalsViewHtml();
  else if (state.route === 'spaces') inner.innerHTML = spacesViewHtml();
  else if (state.route === 'files') inner.innerHTML = filesViewHtml();
  else if (state.route === 'search') inner.innerHTML = searchViewHtml();
  else if (state.route === 'tasks') inner.innerHTML = tasksViewHtml();
  else if (state.route === 'dsh') inner.innerHTML = dshViewHtml();
  afterMainRender();
}

function renderDrawer() {
  const drawer = $('#drawer');
  drawer.classList.toggle('open', state.drawerOpen);
  if (!state.drawerOpen) { drawer.innerHTML = ''; return; }
  const stats = state.feedStats || {};
  drawer.innerHTML = `
    <button class="icon-btn drawer-close" title="关闭" style="position:absolute;top:10px;right:10px">${icon('x')}</button>
    <div class="drawer-hero">
      <div>${agentAvatar('blob')}</div>
      <div class="drawer-name">${esc(state.profile.agentName || 'Muse')}</div>
      <div class="drawer-status">本地就绪</div>
    </div>
    <div class="drawer-section">
      <h4>${icon('chip')}当前模型</h4>
      <div class="row" style="gap:6px">
        <span class="chip accent">${icon('chip')}${esc(providerLabel())}</span>
        <button class="btn small ghost" data-act="settings-model">更换</button>
      </div>
    </div>
    <div class="drawer-section">
      <h4>${icon('feed')}概况</h4>
      <div class="stat-grid">
        <div class="stat-box"><div class="stat-num">${stats.conversations ?? state.conversations.length}</div><div class="stat-lbl">对话</div></div>
        <div class="stat-box"><div class="stat-num">${stats.messages ?? '—'}</div><div class="stat-lbl">消息</div></div>
        <div class="stat-box"><div class="stat-num">${stats.spaces ?? state.spaces.length}</div><div class="stat-lbl">空间</div></div>
        <div class="stat-box"><div class="stat-num">${stats.goals ?? state.goals.length}</div><div class="stat-lbl">目标</div></div>
        <div class="stat-box"><div class="stat-num">${state.memory.length}</div><div class="stat-lbl">记忆</div></div>
        <div class="stat-box"><div class="stat-num">0</div><div class="stat-lbl">外部连接</div></div>
      </div>
    </div>
    <div class="drawer-section">
      <h4>${icon('note')}人格与记忆</h4>
      <div class="soul-cards">
        <button class="soul-card" data-act="settings-tab" data-tab="persona"><div><b>SOUL</b>人格设定</div><div>✎</div></button>
        <button class="soul-card memory" data-act="settings-tab" data-tab="persona"><div><b>MEMORY</b>${state.memory.length} 条记忆</div><div>✎</div></button>
      </div>
    </div>
    <div class="drawer-section">
      <h4>${icon('spark')}记住的事</h4>
      ${state.memory.length ? state.memory.map((n) => `<div class="drawer-mem-item"><span>${esc(n.text)}</span><button data-act="mem-del" data-id="${n.id}" title="删除">${icon('x')}</button></div>`).join('') : '<div class="hint-row" style="padding:4px 2px;text-align:left">还没有记忆。在对话里说「记住：…」或在这里添加。</div>'}
      <div class="inline-add" style="margin-top:8px">
        <input class="input flat" id="drawer-mem-input" placeholder="添加一条记忆…" data-bind="drawer-mem">
        <button class="btn small primary" data-act="mem-add">添加</button>
      </div>
    </div>
    <div class="drawer-section">
      <h4>${icon('shield')}安全边界</h4>
      <div class="hint-row" style="text-align:left;padding:0">已跳过 Meta 登录；已阻断 muse.ai / meta.ai / meta.com 等官方后端。当前只有你配置的模型端点会收到请求。</div>
    </div>`;
}

function renderAll() {
  renderRail();
  renderPanel();
  renderMain();
  renderDrawer();
}

function navigate(route) {
  if (state.route === route && route !== 'files') { renderRail(); return; }
  state.route = route;
  if (route === 'feed') loadFeed();
  if (route === 'files') loadFiles();
  if (route === 'dsh') loadDsh(true);
  if (route === 'tasks') refreshTasks();
  if (route === 'search') { state.searchQ = ''; state.searchResults = []; }
  renderAll();
  if (route === 'chat') { const ta = $('#input'); if (ta) ta.focus(); }
}

function describeSched(sc) {
  if (sc.mode === 'daily') return `每天 ${sc.at || '09:00'}`;
  const m = Number(sc.everyMinutes) || 60;
  return m >= 60 ? `每 ${Math.round(m / 60)} 小时` : `每 ${m} 分钟`;
}
function fmtDateTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

function panelTasks() {
  const unread = state.inbox.filter((i) => !i.read).length;
  return `
    <div class="panel-head">
      <div class="panel-title">任务与收件箱</div>
    </div>
    <div class="panel-list">
      <div class="panel-section">${icon('clock')}视图</div>
      <div class="p-item ${state.taskTab === 'schedules' ? 'active' : ''}" data-act="task-tab" data-tab="schedules">
        <div class="p-emoji">${icon('clock')}</div>
        <div class="p-text"><div class="p-title">定时任务</div><div class="p-sub">${state.schedules.length} 个任务</div></div>
      </div>
      <div class="p-item ${state.taskTab === 'inbox' ? 'active' : ''}" data-act="task-tab" data-tab="inbox">
        <div class="p-emoji">${icon('bell')}</div>
        <div class="p-text"><div class="p-title">收件箱</div><div class="p-sub">${unread ? unread + ' 条未读' : '全部已读'}</div></div>
      </div>
      ${state.taskTab === 'schedules' ? `<div class="panel-section">${icon('list')}任务列表</div>` : ''}
      ${state.taskTab === 'schedules' ? (state.schedules.length ? state.schedules.map((sc) => `
        <div class="p-item" data-act="task-tab" data-tab="schedules">
          <div class="p-emoji">${icon('clock')}</div>
          <div class="p-text"><div class="p-title">${esc(sc.name)}</div><div class="p-sub">${sc.enabled ? describeSched(sc) : '已暂停'}${sc.lastRunAt ? ' · 上次 ' + fmtDateTime(sc.lastRunAt) : ''}</div></div>
        </div>`).join('') : '<div class="p-empty">还没有定时任务</div>') : ''}
    </div>`;
}

function tasksViewHtml() {
  if (state.taskTab === 'inbox') return inboxViewHtml();
  return schedulesViewHtml();
}

function schedulesViewHtml() {
  const d = state.schedDraft;
  return `
    <div class="page-head">
      <h1 class="page-title">定时任务</h1>
      <div class="page-actions"><button class="chip" data-act="tasks-refresh">${icon('refresh')}刷新</button></div>
    </div>
    <div class="view"><div class="view-center">
      <div class="card add-card" style="flex-direction:column;align-items:stretch;gap:8px">
        <div class="row">
          <input class="input flat" data-bind="sched-name" placeholder="任务名称，例如：每日简报" value="${esc(d.name)}">
          <select class="input" data-bind="sched-mode" style="max-width:150px">
            <option value="interval" ${d.mode === 'interval' ? 'selected' : ''}>按间隔重复</option>
            <option value="daily" ${d.mode === 'daily' ? 'selected' : ''}>每天定时</option>
          </select>
          ${d.mode === 'daily'
            ? `<input class="input" type="time" data-bind="sched-at" value="${esc(d.at)}" style="max-width:130px">`
            : `<input class="input" type="number" min="1" max="1440" data-bind="sched-every" value="${d.everyMinutes}" style="max-width:120px" title="间隔分钟数"><span class="hint" style="margin:0">分钟一次</span>`}
        </div>
        <div class="row">
          <input class="input flat" data-bind="sched-prompt" placeholder="到点时让 Muse 做什么？例如：总结我最近的对话和待办" value="${esc(d.prompt)}">
          <button class="btn primary" data-act="sched-add">${icon('plus')}添加任务</button>
        </div>
        <div class="hint">任务到点后会在本地自动执行（接入模型用模型，否则用离线指令），结果写进「收件箱」并生成一条对话。</div>
      </div>
      ${state.schedules.length ? state.schedules.map((sc) => `
        <div class="card goal-card">
          <div class="goal-top">
            <span class="goal-cat">${esc(describeSched(sc))}</span>
            <div class="goal-title">${esc(sc.name)}</div>
            <label class="switch" title="启用/暂停"><input type="checkbox" data-act="sched-toggle" data-id="${sc.id}" ${sc.enabled ? 'checked' : ''}><span class="slider"></span></label>
            <button class="btn small ghost" data-act="sched-run" data-id="${sc.id}">${icon('send')}立即运行</button>
            <button class="icon-btn" data-act="sched-del" data-id="${sc.id}" title="删除任务">${icon('trash')}</button>
          </div>
          <div class="goal-note" style="margin-bottom:6px">${esc(sc.prompt)}</div>
          <div class="sched-meta">
            <span>下次：${sc.enabled ? fmtDateTime(sc.nextRunAt) : '已暂停'}</span>
            <span>上次：${sc.lastRunAt ? fmtDateTime(sc.lastRunAt) : '还没运行过'}</span>
          </div>
          ${sc.lastResult ? `<div class="status-line" style="margin-top:6px">上次结果：${esc(sc.lastResult)}</div>` : ''}
        </div>`).join('') : `
      <div class="empty-hero">
        <div class="eh-icon">${icon('clock')}</div>
        <h3>还没有定时任务</h3>
        <p>定时任务 = 本地替你自动跑的 Muse：每隔一段时间或每天固定时间执行一句话任务，结果进收件箱。</p>
      </div>`}
    </div></div>`;
}

function inboxViewHtml() {
  return `
    <div class="page-head">
      <h1 class="page-title">收件箱</h1>
      <div class="page-actions">
        <button class="chip" data-act="notify-permit">${icon('bell')}桌面通知</button>
        <button class="chip" data-act="inbox-read-all">${icon('check')}全部已读</button>
        <button class="chip" data-act="inbox-clear">${icon('trash')}清空</button>
      </div>
    </div>
    <div class="view"><div class="view-center">
      ${state.inbox.length ? state.inbox.map((it) => `
        <div class="card inbox-item ${it.read ? 'read' : ''}">
          <div class="inbox-top">
            <span class="inbox-dot"></span>
            <div class="inbox-title">${esc(it.title)}</div>
            <span class="feed-meta">${timeAgo(it.at)}</span>
          </div>
          <div class="inbox-text">${esc(it.text || '')}</div>
          <div class="row" style="margin-top:8px">
            ${it.conversationId ? `<button class="btn small ghost" data-act="inbox-open" data-id="${it.id}" data-conv="${it.conversationId}">${icon('chat')}打开对话</button>` : ''}
            ${!it.read ? `<button class="btn small ghost" data-act="inbox-read" data-id="${it.id}">${icon('check')}标记已读</button>` : ''}
            <button class="btn small ghost" data-act="inbox-del" data-id="${it.id}">${icon('trash')}删除</button>
          </div>
        </div>`).join('') : `
      <div class="empty-hero">
        <div class="eh-icon">${icon('bell')}</div>
        <h3>收件箱是空的</h3>
        <p>定时任务的结果、需要你处理的通知会出现在这里。</p>
      </div>`}
    </div></div>`;
}

async function refreshTasks() {
  try {
    const [a, b] = await Promise.all([api('/api/schedules'), api('/api/inbox')]);
    state.schedules = a.schedules || [];
    state.inbox = b.inbox || [];
    if (state.route === 'tasks') renderMain();
    renderPanel();
  } catch {}
}

function panelDsh() {
  const d = state.dsh;
  return `
    <div class="panel-head">
      <div class="panel-title">DSH 桥接</div>
      <button class="icon-btn" data-act="dsh-refresh" title="刷新状态">${icon('refresh')}</button>
    </div>
    <div class="panel-list">
      <div class="panel-section">${icon('wrench')}023 Rust DSH</div>
      <div class="p-item ${state.route === 'dsh' ? 'active' : ''}" data-act="route" data-route="dsh"><div class="p-emoji">${icon('wrench')}</div><div class="p-text"><div class="p-title">内核与插件总览</div><div class="p-sub">${d ? (d.installed ? (d.running ? `运行中 · 端口 ${d.shellPort}` : '已安装 · 未启动') : '未检测到 DSH') : '加载中…'}</div></div></div>
      <div class="panel-section">${icon('info')}说明</div>
      <div class="p-empty" style="text-align:left;padding:4px 8px">从本机 DeepSeekHarnessRust 数据目录读取内核提示词与全部插件；开启内核注入后接入模型时会一起发送。</div>
    </div>`;
}

function dshStatusBadge(d) {
  if (!d) return '<span class="chip">加载中…</span>';
  if (!d.installed) return '<span class="chip" style="color:var(--red)">未检测到</span>';
  if (d.running && d.phase === 'ready') return `<span class="chip" style="color:var(--green);background:var(--green-soft)">${icon('check')}运行中 · ready</span>`;
  if (d.running) return `<span class="chip accent">${icon('refresh')}运行中 · ${esc(d.phase || 'starting')}</span>`;
  return '<span class="chip">已安装 · 未启动</span>';
}

function dshViewHtml() {
  const d = state.dsh;
  if (!d) return `<div class="page-head"><h1 class="page-title">DSH 桥接</h1></div><div class="view"><div class="hint-row">正在读取 DSH 状态…</div></div>`;
  const kernelReady = d.kernel?.installed;
  const enabledCount = d.plugins.filter((p) => p.enabled).length;
  const installedCount = d.plugins.filter((p) => p.installedOnly).length;
  return `
    <div class="page-head">
      <h1 class="page-title">DSH 桥接</h1>
      <div class="page-actions">
        <button class="chip" data-act="dsh-refresh">${icon('refresh')}刷新</button>
        ${d.shellUrl && d.running ? `<button class="btn primary" data-act="dsh-open">${icon('external')}打开 DSH 界面</button>` : (d.installed ? `<button class="btn primary" data-act="dsh-launch">${icon('send')}启动 DSH-Rust</button>` : '')}
      </div>
    </div>
    <div class="view"><div class="view-center">
      <div class="card goal-card">
        <div class="goal-top">
          <span class="goal-cat">DSH-Rust</span>
          <div class="goal-title">023 Rust DeepSeek Harness</div>
          ${dshStatusBadge(d)}
        </div>
        <dl class="about-list" style="margin:4px 0 0">
          <dt>数据目录</dt><dd>${esc(d.home)}</dd>
          <dt>Profile</dt><dd>${esc(d.profile)} · ${esc(d.profileDir)}</dd>
          <dt>Shell 端口</dt><dd>${d.shellPort ? esc(String(d.shellPort)) : '—'}</dd>
          <dt>Host 地址</dt><dd>${d.hostUrl ? esc(d.hostUrl) : '—'}</dd>
          <dt>版本</dt><dd>${d.shellVersion ? 'v' + esc(d.shellVersion) : '—'}${d.unifiedHubInstalled ? ' · 统一中枢已安装' : ''}</dd>
        </dl>
      </div>

      <div class="card goal-card">
        <div class="goal-top">
          <span class="goal-cat">内核</span>
          <div class="goal-title">FORGE CORE 内核提示词</div>
          ${kernelReady ? `<span class="pill">${icon('check')}已装载 ${d.kernel.chars} 字符</span>` : '<span class="chip" style="color:var(--red)">未找到</span>'}
        </div>
        <div class="goal-note">来自 DSH profile 的 AGENTS.md 托管块（每次对话都会随 system 指令发送给模型，附带已装载插件与 MCP 清单）。</div>
        <div class="switch-row" style="border:0;padding:4px 0">
          <div><div class="sw-title">对话时注入 DSH 内核</div><div class="sw-desc">${d.useKernel ? '当前已开启' : '当前已关闭'} · ${kernelReady ? '接入模型后生效' : '未找到内核文件'}</div></div>
          <label class="switch"><input type="checkbox" data-act="dsh-toggle-kernel" ${d.useKernel ? 'checked' : ''} ${kernelReady ? '' : 'disabled'}><span class="slider"></span></label>
        </div>
        ${kernelReady ? `<div class="row" style="margin-top:8px"><button class="btn small ghost" data-act="dsh-preview-kernel">${icon('note')}预览内核提示词</button></div>` : ''}
      </div>

      <div class="card goal-card">
        <div class="goal-top">
          <span class="goal-cat">插件</span>
          <div class="goal-title">全部插件 ${enabledCount}/${d.plugins.length}</div>
          ${installedCount ? `<span class="chip">另有 ${installedCount} 个已安装未启用</span>` : ''}
        </div>
        <div class="dsh-plugins">
          ${d.plugins.map((p) => `
            <div class="dsh-plugin ${p.enabled ? '' : 'off'}">
              <div class="dsh-plugin-top">
                <span class="dsh-plugin-name">${esc(p.name)}</span>
                ${p.version ? `<span class="dsh-plugin-ver">v${esc(p.version)}</span>` : ''}
                ${p.enabled ? `<span class="pill">${icon('check')}${p.core ? '核心' : '已启用'}</span>` : '<span class="chip">未启用</span>'}
              </div>
              ${p.description ? `<div class="dsh-plugin-desc">${esc(p.description)}</div>` : ''}
            </div>`).join('')}
        </div>
      </div>

      <div class="card goal-card">
        <div class="goal-top">
          <span class="goal-cat">MCP</span>
          <div class="goal-title">MCP 服务 ${d.mcp.length}</div>
        </div>
        ${d.mcp.length ? d.mcp.map((m) => `
          <div class="dsh-mcp-row">
            <span class="dsh-plugin-name">${esc(m.serverName)}</span>
            <span class="dsh-plugin-desc" style="font-family:var(--mono)">${esc(m.command)}${m.args?.length ? ' ' + esc(m.args.join(' ')) : ''}</span>
          </div>`).join('') : '<div class="hint-row" style="padding:6px 0">没有配置 MCP 服务。</div>'}
      </div>
    </div></div>`;
}

async function loadDsh(force = false) {
  try {
    const r = await api(`/api/dsh/info${force ? '?force=1' : ''}`);
    state.dsh = r.dsh;
    if (state.route === 'dsh') { renderMain(); renderPanel(); }
  } catch (e) { /* 静默 */ }
}

async function toggleDshKernel(enable) {
  try {
    const dsh = { ...(state.settings.dsh || {}), useKernel: !!enable };
    const r = await api('/api/settings', { method: 'PUT', body: { dsh } });
    state.settings = r.settings;
    if (state.dsh) state.dsh.useKernel = !!enable;
    renderMain();
    toast(enable ? '已开启 DSH 内核注入' : '已关闭 DSH 内核注入');
  } catch (e) { toast(e.message); }
}

async function openKernelPreview() {
  try {
    const r = await api('/api/dsh/kernel');
    openModal(`
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <div class="modal-title">${icon('wrench')}DSH 内核提示词 · ${r.chars} 字符</div>
          <button class="icon-btn" data-close>${icon('x')}</button>
        </div>
        <div class="modal-body"><pre class="kernel-pre">${esc(r.text)}</pre></div>
        <div class="modal-foot"><button class="btn primary" data-close>关闭</button></div>
      </div>`);
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------------------
// 对话视图
// ---------------------------------------------------------------------------
function toolsHtml(tools) {
  return (tools || []).map((t) => `
    <div class="tool-card">
      <div class="tool-head">${icon('wrench')}<span>本地工具</span><span class="tool-name">${esc(t.name)}</span></div>
      <div class="tool-body">
        <div class="tool-row"><span class="tool-label">参数</span><span class="tool-val">${esc(JSON.stringify(t.arguments || {}))}</span></div>
        <div class="tool-row"><span class="tool-label">结果</span><span class="tool-val">${esc(t.result ?? '')}</span></div>
      </div>
    </div>`).join('');
}

function approvalsHtml(list) {
  if (!list || !list.length) return '';
  return list.map((a) => `
    <div class="approval-card ${a.status || 'pending'}">
      <div class="approval-head">${icon('shield')}<span>需要你的批准</span><span class="tool-name">${esc(a.name)}</span></div>
      <div class="approval-body">
        <div class="tool-row"><span class="tool-label">参数</span><span class="tool-val">${esc(JSON.stringify(a.arguments || {}).slice(0, 400))}</span></div>
        ${a.status === 'pending' ? `<div class="row" style="margin-top:8px">
          <button class="btn small primary" data-act="approval-allow" data-id="${a.id}">${icon('check')}允许</button>
          <button class="btn small danger" data-act="approval-deny" data-id="${a.id}">${icon('x')}拒绝</button>
        </div>` : `<div class="approval-status">${a.status === 'allowed' ? '已允许' : '已拒绝'}</div>`}
      </div>
    </div>`).join('');
}

function messageHtml(msg, streaming) {
  const isUser = msg.role === 'user';
  const name = isUser ? state.profile.name || '本地用户' : state.profile.agentName || 'Muse';
  const time = state.settings?.showTimestamps ? fmtTime(msg.createdAt) : '';
  const modelTag = !isUser && msg.model ? `<span class="msg-model">${esc(msg.model)}</span>` : '';
  const attHtml = isUser && msg.attachments?.length
    ? `<div class="msg-attachments">${msg.attachments.map((a) => `<span class="attachment-chip">${icon('clip')}${esc(a.name)}</span>`).join('')}</div>` : '';
  const content = isUser
    ? esc(msg.content).replace(/\n/g, '<br>')
    : `${renderMarkdown(msg.content)}${streaming ? '<span class="cursor"></span>' : ''}`;
  const actions = isUser && !streaming ? `
    <div class="msg-actions">
      <button data-act="edit-msg" data-id="${msg.id}">${icon('edit')}编辑并重新发送</button>
    </div>` : (!isUser && !streaming ? `
    <div class="msg-actions">
      <button data-act="copy-msg" data-id="${msg.id}">${icon('copy')}复制</button>
      <button data-act="speak-msg" data-id="${msg.id}">${icon('volume')}朗读</button>
      <button data-act="regen">${icon('refresh')}重新生成</button>
    </div>` : '');
  return `
    <div class="msg ${isUser ? 'user' : 'assistant'} ${msg.error ? 'error' : ''}" data-id="${esc(msg.id || '')}">
      <div class="msg-meta">${!isUser ? `<img class="msg-avatar-img" src="/avatar.png" alt="">` : ''}<span class="msg-name">${esc(name)}</span>${modelTag}<span>${time}</span></div>
      ${attHtml}
      <div class="msg-approvals">${approvalsHtml(msg.approvals)}</div>
      <div class="msg-tools">${toolsHtml(msg.tools)}</div>
      <div class="msg-content ${isUser ? '' : 'md'}">${content}</div>
      ${actions}
    </div>`;
}

function chatMessagesHtml() {
  const msgs = state.active ? state.active.messages : [];
  const streamingId = state.streaming?.msg?.id;
  return msgs.map((m) => messageHtml(m, m.id === streamingId)).join('');
}

function chatViewHtml() {
  const active = state.active;
  const msgs = active ? active.messages : [];
  const busy = !!state.streaming;
  const hasContent = msgs.length > 0;
  return `
    <div class="chat-wrap">
      <div class="chat-head">
        <div class="chat-head-title">${esc(active?.title || (hasContent ? '' : '对话'))}</div>
        <div class="chat-head-right">
          <button class="chip" data-act="settings-model" title="模型设置">${icon('chip')}${esc(providerLabel())}</button>
          ${state.settings?.dsh?.useKernel && state.dsh?.kernel?.installed ? `<button class="chip accent" data-act="route" data-route="dsh" title="DSH 内核已注入对话">${icon('wrench')}DSH 内核</button>` : ''}
          <span class="chip safe" title="不连接 muse.ai / meta.ai / meta.com">${icon('shield')}离线 · 无登录</span>
          <button class="chip" data-act="drawer" title="代理解面板">${icon('spark')}代理</button>
        </div>
      </div>
      <div id="messages-scroll">
        ${hasContent ? `<div class="msgs" id="msgs">${chatMessagesHtml()}</div>` : welcomeHtml()}
      </div>
      <div class="composer-wrap">
        <div class="composer">
          <div class="composer-attachments" id="composer-atts">${attachmentsHtml()}</div>
          <div class="composer-box">
            <button class="composer-btn" data-act="attach" title="附加文本文件">${icon('plus')}</button>
            <textarea id="input" rows="1" placeholder="和 ${esc(state.profile.agentName || 'Muse')} 说点什么…"></textarea>
            <button class="composer-btn" data-act="voice-input" title="语音输入">${icon('mic')}</button>
            <button class="composer-btn ${busy ? 'stop' : 'send'}" id="btn-send" data-act="send-toggle" title="${busy ? '停止生成' : '发送'}">${busy ? icon('stop') : icon('send')}</button>
          </div>
          <div class="composer-foot">本地保存 · 不连接 Meta 服务器 · Enter 发送，Shift+Enter 换行</div>
        </div>
      </div>
    </div>`;
}

function welcomeHtml() {
  const sug = [
    { t: '可以帮我做什么？', d: '输入 /帮助 查看全部本地能力', prompt: '/帮助', icon: 'spark' },
    { t: '算个表达式', d: '比如 (3+4) * 2^3', prompt: '计算 (3+4)*2^3', icon: 'goal' },
    { t: '现在几点？', d: '本地时间，不需要联网', prompt: '现在几点？', icon: 'bulb' },
    { t: '记住一件事', d: '保存到本地记忆笔记', prompt: '记住：明天上午十点开周会', icon: 'note' },
  ];
  return `
    <div class="welcome">
      ${agentAvatar('blob blob-big')}
      <h1>你好，我是 ${esc(state.profile.agentName || 'Muse')}</h1>
      <p>你的本地 AI 助手：<strong>不用登录</strong>、<strong>不连 Meta 服务器</strong>，对话和记忆都存在这台电脑上。当前是离线模式，也可以接入本地模型。</p>
      <div class="suggestions">
        ${sug.map((s) => `<button class="suggestion" data-act="suggest" data-prompt="${esc(s.prompt)}"><div class="sg-title">${icon(s.icon)}${esc(s.t)}</div><div class="sg-desc">${esc(s.d)}</div></button>`).join('')}
      </div>
    </div>`;
}

function attachmentsHtml() {
  return state.attachments.map((a, i) => `<span class="attachment-chip">${icon('clip')}${esc(a.name)}<button data-act="att-remove" data-idx="${i}" title="移除">${icon('x')}</button></span>`).join('');
}

function autoResize() {
  const ta = $('#input');
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.min(200, ta.scrollHeight) + 'px';
}

function updateSendButton() {
  const btn = $('#btn-send');
  if (!btn) return;
  const busy = !!state.streaming;
  btn.classList.toggle('stop', busy);
  btn.classList.toggle('send', !busy);
  btn.title = busy ? '停止生成' : '发送';
  btn.innerHTML = busy ? icon('stop') : icon('send');
  const ta = $('#input');
  const empty = !ta || !ta.value.trim();
  btn.disabled = !busy && empty && !state.attachments.length;
}

function afterMainRender() {
  if (state.route === 'chat') {
    const ta = $('#input');
    if (ta) {
      autoResize();
      const stick = () => { const sc = $('#messages-scroll'); if (sc) sc.scrollTop = sc.scrollHeight; };
      requestAnimationFrame(stick);
    }
    updateSendButton();
  }
}

function scrollChatToBottom() {
  const sc = $('#messages-scroll');
  if (sc) sc.scrollTop = sc.scrollHeight;
}

// ---------------------------------------------------------------------------
// 对话操作
// ---------------------------------------------------------------------------
async function refreshConversations() {
  try {
    const r = await api('/api/conversations');
    state.conversations = r.conversations;
  } catch {}
}

async function openConversation(id) {
  try {
    const r = await api(`/api/conversations/${id}`);
    state.route = 'chat';
    state.activeId = id;
    state.active = r.conversation;
    localStorage.setItem('muse-local:lastId', id);
    renderAll();
    scrollChatToBottom();
  } catch (e) { toast(e.message); }
}

async function startNewConversation() {
  if (state.streaming) stopStreaming();
  if (state.route === 'chat' && state.active && state.active.messages.length === 0) {
    const ta = $('#input'); if (ta) ta.focus();
    return;
  }
  const r = await api('/api/conversations', { method: 'POST', body: {} });
  state.route = 'chat';
  state.activeId = r.conversation.id;
  state.active = r.conversation;
  state.conversations = r.conversations;
  localStorage.setItem('muse-local:lastId', r.conversation.id);
  renderAll();
  const ta = $('#input'); if (ta) ta.focus();
}

async function startWithPrompt(prompt) {
  await startNewConversation();
  const ta = $('#input');
  if (ta) { ta.value = prompt; autoResize(); }
  sendMessage(prompt);
}

function stopStreaming() {
  if (state.streaming?.controller) {
    state.streaming.stopRequested = true;
    state.streaming.controller.abort();
  }
}

let streamRaf = 0;
function scheduleStreamRender() {
  if (streamRaf) return;
  streamRaf = requestAnimationFrame(() => {
    streamRaf = 0;
    const s = state.streaming;
    if (!s) return;
    const sc = $('#messages-scroll');
    const stick = !sc || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160;
    const el = document.querySelector(`.msg[data-id="${s.msg.id}"]`);
    if (!el) { renderMain(); return; }
    const contentEl = el.querySelector('.msg-content');
    if (contentEl) contentEl.innerHTML = `${renderMarkdown(s.msg.content)}<span class="cursor"></span>`;
    const toolsEl = el.querySelector('.msg-tools');
    if (toolsEl) toolsEl.innerHTML = toolsHtml(s.msg.tools);
    const apEl = el.querySelector('.msg-approvals');
    if (apEl) apEl.innerHTML = approvalsHtml(s.msg.approvals);
    if (stick && sc) sc.scrollTop = sc.scrollHeight;
  });
}

async function sendMessage(textArg, opts = {}) {
  if (state.streaming) return;
  const text = (textArg ?? ($('#input')?.value || '')).trim();
  const regenerate = !!opts.regenerate;
  if (!regenerate && !text) return;
  if (!regenerate && !state.active) await startNewConversation();

  const convId = state.activeId;
  const atts = regenerate ? [] : state.attachments.slice();
  if (!regenerate) {
    const ta = $('#input'); if (ta) ta.value = '';
    state.attachments = [];
  }
  if (!regenerate) {
    state.active.messages.push({ id: `local-${Date.now()}`, role: 'user', content: text, attachments: atts, createdAt: Date.now() });
  } else {
    while (state.active.messages.length && state.active.messages[state.active.messages.length - 1].role === 'assistant') state.active.messages.pop();
  }
  const streamingMsg = { id: `stream-${Date.now()}`, role: 'assistant', content: '', tools: [], approvals: [], model: providerLabel(), createdAt: Date.now() };
  state.active.messages.push(streamingMsg);
  state.streaming = { msg: streamingMsg, controller: new AbortController() };
  renderMain();
  scrollChatToBottom();

  const payload = regenerate ? { conversationId: convId, regenerate: true } : { conversationId: convId, text, attachments: atts };
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      signal: state.streaming.controller.signal,
    });
    if (!res.ok || !res.body) {
      let msg = '';
      try { msg = (await res.json()).error; } catch {}
      throw new Error(msg || `请求失败 (${res.status})`);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const handleEvent = (evt) => {
      if (evt.type === 'delta') { streamingMsg.content += evt.text; scheduleStreamRender(); }
      else if (evt.type === 'tool') {
        streamingMsg.tools.push({ name: evt.name, arguments: evt.arguments, result: evt.result });
        scheduleStreamRender();
      } else if (evt.type === 'approval') {
        if (!streamingMsg.approvals) streamingMsg.approvals = [];
        streamingMsg.approvals.push({ id: evt.id, name: evt.name, arguments: evt.arguments, status: 'pending' });
        scheduleStreamRender();
        toast('模型请求执行敏感操作，请在对话中批准', 3200);
      } else if (evt.type === 'error') {
        toast(`生成失败：${evt.message}`, 4200);
      } else if (evt.type === 'done' && evt.conversation) {
        state.active = evt.conversation;
        state.activeId = evt.conversation.id;
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 2);
        for (const line of raw.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try { handleEvent(JSON.parse(line.slice(5).trim())); } catch {}
        }
      }
    }
    state.streaming = null;
    await refreshConversations();
    try { const r = await api(`/api/conversations/${state.activeId}`); state.active = r.conversation; } catch {}
    renderAll();
    scrollChatToBottom();
  } catch (e) {
    const wasStop = e.name === 'AbortError' || state.streaming?.stopRequested;
    state.streaming = null;
    await new Promise((r) => setTimeout(r, wasStop ? 240 : 0));
    try { const r = await api(`/api/conversations/${convId}`); state.active = r.conversation; state.activeId = r.conversation.id; } catch {}
    await refreshConversations();
    renderAll();
    if (!wasStop) toast(`请求失败：${e.message}`, 4200);
  }
}

async function addFiles(fileList) {
  for (const f of fileList) {
    try {
      if (f.size > 400 * 1024) { toast(`「${f.name}」超过 400KB，仅支持较小的文本附件`); continue; }
      const content = await f.text();
      if (content.includes('\u0000')) { toast(`「${f.name}」看起来是二进制文件，已跳过`); continue; }
      state.attachments.push({ name: f.name, size: f.size, content });
    } catch { toast(`读取「${f.name}」失败`); }
  }
  const box = $('#composer-atts');
  if (box) box.innerHTML = attachmentsHtml();
  updateSendButton();
}

// ---------------------------------------------------------------------------
// 动态 Feed
// ---------------------------------------------------------------------------
async function loadFeed() {
  try {
    const r = await api('/api/feed');
    state.feed = r.feed || [];
    state.feedStats = r.stats || {};
    if (state.route === 'feed') renderMain();
    if (state.drawerOpen) renderDrawer();
  } catch {}
}

const FEED_ICON = { chat: 'chat', goal: 'goal', space: 'grid', memory: 'note' };
const FEED_ICON_CLS = { chat: '', goal: 'green', space: 'amber', memory: 'pink' };

function feedViewHtml() {
  const items = state.feed.filter((f) => state.feedFilter === 'all' || f.type === state.feedFilter);
  return `
    <div class="page-head">
      <h1 class="page-title">动态</h1>
      <div class="page-actions">
        <button class="chip" data-act="feed-refresh">${icon('refresh')}刷新</button>
      </div>
    </div>
    <div class="view">
      ${items.length ? `<div class="card view-center">${items.map((f) => `
        <div class="feed-card" data-act="feed-open" data-kind="${f.ref?.kind || ''}" data-id="${f.ref?.id || ''}">
          <div class="feed-icon ${FEED_ICON_CLS[f.type] || ''}">${icon(FEED_ICON[f.type] || 'feed')}</div>
          <div class="feed-body">
            <div class="feed-title">${esc(f.title)}</div>
            <div class="feed-text">${esc(f.text)}</div>
          </div>
          <div class="feed-meta">${timeAgo(f.at)}</div>
        </div>`).join('')}</div>` : `
      <div class="empty-hero view-center">
        <div class="eh-icon">${icon('feed')}</div>
        <h3>你的动态还没有准备好</h3>
        <p>你的对话、目标进度、空间更新和记忆都会汇总到这里。先去和 ${esc(state.profile.agentName || 'Muse')} 聊点什么吧。</p>
        <button class="btn primary" data-act="route" data-route="chat">${icon('chat')}开始对话</button>
      </div>`}
    </div>`;
}

// ---------------------------------------------------------------------------
// 灵感 Ideas
// ---------------------------------------------------------------------------
const IDEAS = [
  { cat: '效率', icon: 'goal', title: '今日待办清单', desc: '让 Muse 帮你梳理今天最重要的三件事，并按优先级排序。', prompt: '帮我把今天要做的事整理成一份待办清单，并按优先级排序。' },
  { cat: '效率', icon: 'note', title: '一键周报', desc: '把这一周的工作和收获总结成一份简洁的周报。', prompt: '帮我写一份本周工作周报的模板，并提醒我填入关键成果。' },
  { cat: '生活', icon: 'bulb', title: '周末计划', desc: '根据空闲时间和预算，安排一个轻松的周末。', prompt: '帮我制定一个周末计划：周六上午有空，预算 200 元，想放松一下。' },
  { cat: '生活', icon: 'note', title: '购物清单', desc: '整理一份健康饮食的采购清单。', prompt: '帮我列一份一周健康饮食的购物清单。' },
  { cat: '工作', icon: 'chat', title: '邮件润色', desc: '把要说的话改成得体、专业的邮件。', prompt: '帮我写一封请假邮件：下周一因个人事务请假一天。' },
  { cat: '工作', icon: 'feed', title: '会议纪要', desc: '把零散的会议记录整理成结构化的纪要。', prompt: '给我一个会议纪要模板，包括结论、待办和负责人。' },
  { cat: '学习', icon: 'bulb', title: '概念讲解', desc: '用通俗的例子理解一个复杂概念。', prompt: '用简单的例子解释一下什么是递归。' },
  { cat: '学习', icon: 'goal', title: '学习计划', desc: '为一个新技能制定 4 周学习路线。', prompt: '帮我制定一个 4 周学好 Python 基础的学习计划。' },
  { cat: '编程', icon: 'chat', title: '解释这段代码', desc: '粘贴代码，让 Muse 讲清楚它做了什么。', prompt: '帮我解释这段代码的作用：\n```js\nfunction debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }\n```' },
  { cat: '编程', icon: 'goal', title: '代码审查', desc: '检查潜在 bug 与可读性问题。', prompt: '帮我 code review 一段代码：请指出潜在 bug、可读性和性能问题。' },
  { cat: '编程', icon: 'note', title: '写单元测试', desc: '为一个函数生成测试用例。', prompt: '帮我为一个 add(a, b) 函数写几个单元测试用例。' },
  { cat: '效率', icon: 'feed', title: '每日总结', desc: '用 3 句话复盘今天。', prompt: '帮我用 3 句话复盘今天，并给出明天的 1 个改进点。' },
];

function ideasViewHtml() {
  const list = IDEAS.filter((x) => state.ideaCat === '全部' || x.cat === state.ideaCat);
  return `
    <div class="page-head"><h1 class="page-title">灵感</h1></div>
    <div class="view">
      <div class="ideas-grid">
        ${list.map((x) => `
          <button class="idea-card" data-act="idea-go" data-prompt="${esc(x.prompt)}">
            <div class="idea-top"><div class="idea-icon">${icon(x.icon)}</div><span class="idea-cat">${esc(x.cat)}</span></div>
            <div class="idea-title">${esc(x.title)}</div>
            <div class="idea-desc">${esc(x.desc)}</div>
            <div class="idea-go">和 Muse 一起做 ${icon('chevron')}</div>
          </button>`).join('')}
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// 目标 Goals
// ---------------------------------------------------------------------------
function goalsViewHtml() {
  return `
    <div class="page-head"><h1 class="page-title">目标</h1></div>
    <div class="view">
      <div class="view-center">
        <div class="card add-card">
          <input class="input flat" id="goal-new" data-bind="goal-draft" placeholder="想达成什么目标？例如：每周运动三次" value="${esc(state.goalDraft)}">
          <button class="btn primary" data-act="goal-add">${icon('plus')}添加目标</button>
        </div>
        ${state.goals.length ? state.goals.map(goalCardHtml).join('') : `
        <div class="empty-hero">
          <div class="eh-icon">${icon('goal')}</div>
          <h3>还没有目标</h3>
          <p>添加一个目标，把步骤拆出来，随时勾选完成；进度会自动汇总到「动态」。</p>
        </div>`}
      </div>
    </div>`;
}

function goalCardHtml(g) {
  return `
    <div class="card goal-card" data-goal="${g.id}">
      <div class="goal-top">
        <span class="goal-cat">${esc(g.category || '目标')}</span>
        <div class="goal-title">${esc(g.title)}</div>
        <button class="btn small ghost" data-act="goal-progress" data-id="${g.id}" data-delta="-10">-10%</button>
        <button class="btn small ghost" data-act="goal-progress" data-id="${g.id}" data-delta="10">+10%</button>
        <button class="icon-btn" data-act="goal-del" data-id="${g.id}" title="删除目标">${icon('trash')}</button>
      </div>
      ${g.note ? `<div class="goal-note">${esc(g.note)}</div>` : ''}
      <div class="progress-row">
        <div class="progress-track"><div class="progress-fill" style="width:${Math.max(0, Math.min(100, g.progress))}%"></div></div>
        <div class="progress-label">${g.progress}%</div>
      </div>
      <div class="goal-steps">
        ${(g.steps || []).map((s) => `
          <div class="goal-step ${s.done ? 'done' : ''}" data-act="goal-step-toggle" data-id="${g.id}" data-step="${s.id}">
            <span class="check">${icon('check')}</span><span>${esc(s.text)}</span>
            <button class="step-del" data-act="goal-step-del" data-id="${g.id}" data-step="${s.id}" title="删除步骤">${icon('x')}</button>
          </div>`).join('')}
      </div>
      <div class="inline-add">
        <input class="input flat" placeholder="添加一个步骤…" data-bind="goal-step-new" data-id="${g.id}">
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// 空间 Spaces
// ---------------------------------------------------------------------------
const EMOJI_CHOICES = ['🧩', '📋', '💡', '📝', '🎯', '💰', '🏃', '📚', '🗓️', '🌱'];

function spacesViewHtml() {
  const active = state.spaces.find((s) => s.id === state.activeSpaceId);
  return `
    <div class="page-head">
      <h1 class="page-title">空间</h1>
      <div class="page-actions">
        ${active ? `<button class="btn ghost" data-act="space-back">${icon('back')}返回</button>` : ''}
        <button class="btn primary" data-act="space-new">${icon('plus')}创建空间</button>
      </div>
    </div>
    <div class="view">
      <div class="space-wrap">
        ${active ? spaceBoardHtml(active) : spacesEmptyHtml()}
      </div>
    </div>`;
}

function spacesEmptyHtml() {
  if (state.spaces.length) {
    return `<div class="hint-row">从左侧选择一个空间，或点击右上角「创建空间」。</div>`;
  }
  return `
    <div class="empty-hero">
      <div class="eh-icon">${icon('grid')}</div>
      <h3>还没有空间</h3>
      <p>空间是 Muse 里可以自己「造」的小工具：清单、便签板、习惯追踪或记账本。选一个模板，马上开始用。</p>
      <div class="ideas-grid">
        ${state.spaceTemplates.map((t) => `
          <button class="idea-card" data-act="space-tpl" data-tpl="${t.id}">
            <div class="idea-top"><div class="idea-icon">${icon('grid')}</div><span class="idea-cat">模板</span></div>
            <div class="idea-title">${esc(t.label)}</div>
            <div class="idea-desc">${esc(t.desc)}</div>
            <div class="idea-go">用它创建 ${icon('chevron')}</div>
          </button>`).join('')}
      </div>
    </div>`;
}

function spaceBoardHtml(space) {
  const tplLabel = (state.spaceTemplates.find((t) => t.id === space.template) || {}).label || '空间';
  let body = '';
  if (space.template === 'checklist') body = checklistHtml(space);
  else if (space.template === 'notes') body = notesHtml(space);
  else if (space.template === 'tracker') body = trackerHtml(space);
  else if (space.template === 'budget') body = budgetHtml(space);
  return `
    <div class="space-head">
      <div class="space-emoji">${esc(space.emoji || '🧩')}</div>
      <div style="flex:1;min-width:0">
        <input class="space-name" style="border:0;background:transparent;outline:none;width:100%;padding:0;font-family:inherit" value="${esc(space.name)}" data-bind="space-name" data-id="${space.id}">
        <div class="space-sub">${esc(tplLabel)} · 更新于 ${timeAgo(space.updatedAt)} · 自动保存到本机</div>
      </div>
      <button class="btn ghost small" data-act="space-emoji-cycle" data-id="${space.id}" title="点击切换图标">${icon('spark')}换个图标</button>
    </div>
    <div class="card space-board">${body}</div>`;
}

function checklistHtml(space) {
  const items = space.data?.items || [];
  return `
    ${items.map((it) => `
      <div class="todo-row ${it.done ? 'done' : ''}">
        <button class="todo-check" data-act="todo-toggle" data-id="${space.id}" data-item="${it.id}">${icon('check')}</button>
        <input class="todo-text" value="${esc(it.text)}" data-bind="todo-text" data-id="${space.id}" data-item="${it.id}">
        <button class="row-del" data-act="todo-del" data-id="${space.id}" data-item="${it.id}" title="删除">${icon('trash')}</button>
      </div>`).join('') || '<div class="file-empty">清单是空的，添加第一项吧。</div>'}
    <div class="space-add-row">
      <input class="input flat" placeholder="添加一项待办…" data-bind="todo-new" data-id="${space.id}">
      <button class="btn primary small" data-act="todo-add" data-id="${space.id}">${icon('plus')}添加</button>
    </div>`;
}

function notesHtml(space) {
  const notes = space.data?.notes || [];
  const colors = ['yellow', 'pink', 'blue', 'green'];
  return `
    <div class="notes-board">
      ${notes.map((n) => `
        <div class="note-card" data-color="${esc(n.color || 'yellow')}">
          <textarea data-bind="note-text" data-id="${space.id}" data-note="${n.id}" placeholder="写点什么…">${esc(n.text)}</textarea>
          <div class="note-tools">
            <div class="note-swatches">
              ${colors.map((c) => `<button data-act="note-color" data-id="${space.id}" data-note="${n.id}" data-color="${c}" class="${c === (n.color || 'yellow') ? 'on' : ''}" style="background:${c === 'yellow' ? '#ffe98a' : c === 'pink' ? '#ffb8d4' : c === 'blue' ? '#a6d4ff' : '#a8e6bb'}"></button>`).join('')}
            </div>
            <button class="row-del" data-act="note-del" data-id="${space.id}" data-note="${n.id}" title="删除便签">${icon('trash')}</button>
          </div>
        </div>`).join('')}
    </div>
    <div class="space-add-row">
      <button class="btn primary small" data-act="note-add" data-id="${space.id}">${icon('plus')}添加便签</button>
    </div>`;
}

function trackerHtml(space) {
  const items = space.data?.items || [];
  return `
    ${items.map((t) => `
      <div class="tracker-row">
        <div class="tracker-info">
          <input class="tracker-label" value="${esc(t.label)}" data-bind="tracker-label" data-id="${space.id}" data-item="${t.id}">
          <div class="tracker-bar"><div class="fill" style="width:${Math.min(100, Math.round((t.value / Math.max(1, t.target)) * 100))}%"></div></div>
        </div>
        <div class="tracker-ctrl">
          <input class="input" style="width:46px;padding:4px 6px;text-align:center" type="number" min="1" value="${t.target}" data-bind="tracker-target" data-id="${space.id}" data-item="${t.id}">
          <button class="step-btn" data-act="tracker-step" data-id="${space.id}" data-item="${t.id}" data-delta="-1">−</button>
          <div class="tracker-count">${t.value}<span class="slash"> / ${t.target}</span></div>
          <button class="step-btn" data-act="tracker-step" data-id="${space.id}" data-item="${t.id}" data-delta="1">+</button>
          <button class="row-del" style="opacity:1" data-act="tracker-del" data-id="${space.id}" data-item="${t.id}" title="删除">${icon('trash')}</button>
        </div>
      </div>`).join('') || '<div class="file-empty">还没有追踪项，添加一个吧。</div>'}
    <div class="space-add-row">
      <input class="input flat" placeholder="新的习惯/追踪项，例如：每天喝水" data-bind="tracker-new" data-id="${space.id}">
      <button class="btn primary small" data-act="tracker-add" data-id="${space.id}">${icon('plus')}添加</button>
    </div>`;
}

function budgetHtml(space) {
  const entries = space.data?.entries || [];
  const total = entries.reduce((s, e) => s + Number(e.amount || 0), 0);
  return `
    <div class="budget-total">合计：<b>${total >= 0 ? '+' : ''}${total.toFixed(2)}</b> <span class="space-sub">（正数是收入，负数是支出）</span></div>
    ${entries.map((e) => `
      <div class="budget-row">
        <span class="b-label">${esc(e.label)}</span>
        <span class="b-amount ${Number(e.amount) < 0 ? 'neg' : 'pos'}">${Number(e.amount) >= 0 ? '+' : ''}${Number(e.amount).toFixed(2)}</span>
        <button class="row-del" style="opacity:1" data-act="budget-del" data-id="${space.id}" data-entry="${e.id}" title="删除">${icon('trash')}</button>
      </div>`).join('') || '<div class="file-empty">还没有记录，记一笔试试。</div>'}
    <div class="budget-form">
      <input class="input flat" placeholder="说明，例如：午饭" data-bind="budget-label" data-id="${space.id}">
      <input class="input flat amt" type="number" step="0.01" placeholder="金额" data-bind="budget-amt" data-id="${space.id}">
      <button class="btn primary small" data-act="budget-add" data-id="${space.id}">${icon('plus')}记一笔</button>
    </div>`;
}

// ---------------------------------------------------------------------------
// 文件 Files
// ---------------------------------------------------------------------------
async function loadFiles() {
  try {
    const r = await api(`/api/files?scope=${state.fileScope}&dir=${encodeURIComponent(state.fileDir)}`);
    state.fileEntries = r.entries || [];
    if (state.route === 'files') renderMain();
  } catch (e) { toast(e.message); }
}

const FILE_KINDS = [['all', '全部'], ['doc', '文档'], ['image', '图片'], ['audio', '音频'], ['video', '视频'], ['other', '其他']];

function filesViewHtml() {
  const scopeLabel = state.fileScope === 'uploads' ? '对话附件' : '工作区文件';
  const crumbs = state.fileDir ? state.fileDir.split('/').filter(Boolean) : [];
  const kindFilter = state.fileKind || 'all';
  const entries = state.fileEntries.filter((f) => f.isDir || kindFilter === 'all' || f.kind === kindFilter);
  const baseHtml = state.openFile ? fileEditorHtml() : `
    <div class="file-tabs">
      <button class="${state.fileScope === 'workspace' ? 'active' : ''}" data-act="files-scope" data-scope="workspace">工作区</button>
      <button class="${state.fileScope === 'uploads' ? 'active' : ''}" data-act="files-scope" data-scope="uploads">对话附件</button>
    </div>
    <div class="file-kinds">
      ${FILE_KINDS.map(([k, l]) => `<button class="chip ${kindFilter === k ? 'accent' : ''}" data-act="files-kind" data-kind="${k}">${l}</button>`).join('')}
    </div>
    <div class="crumbs">
      <button data-act="files-crumb" data-dir="">${scopeLabel}</button>
      ${crumbs.map((c, i) => `${icon('chevron')}<button data-act="files-crumb" data-dir="${esc(crumbs.slice(0, i + 1).join('/'))}">${esc(c)}</button>`).join('')}
    </div>
    <div class="card" style="padding:8px">
      ${entries.length ? entries.map((f) => `
        <div class="file-row" data-act="files-open" data-path="${esc(f.path)}" data-dir="${f.isDir ? '1' : '0'}" data-kind="${esc(f.kind || '')}">
          ${icon(f.isDir ? 'files' : f.kind === 'image' ? 'bulb' : f.kind === 'audio' || f.kind === 'video' ? 'feed' : 'note')}
          <span class="f-name">${esc(f.name)}</span>
          <span class="f-size">${f.isDir ? '文件夹' : fmtSize(f.size)}</span>
        </div>`).join('') : '<div class="file-empty">这个目录还没有文件。点左侧「+」新建一个文件。</div>'}
    </div>
    <div class="hint-row" style="text-align:left;padding:12px 4px">这些文件保存在本机数据目录里，模型通过本地工具可读写工作区文件（限制在工作区内）。</div>`;
  return `
    <div class="page-head">
      <h1 class="page-title">文件</h1>
      <div class="page-actions">
        <button class="btn primary" data-act="file-new">${icon('plus')}新建文件</button>
      </div>
    </div>
    <div class="view"><div class="view-center">${baseHtml}</div></div>`;
}

function fileEditorHtml() {
  const f = state.openFile;
  return `
    <div class="row" style="margin-bottom:10px">
      <button class="btn ghost" data-act="file-back">${icon('back')}返回列表</button>
    </div>
    <div class="file-editor">
      <div class="fe-head">${icon('note')}<span class="fe-name">${esc(f.path)}</span>
        <button class="btn small primary" data-act="file-save">${icon('check')}保存</button>
        <button class="btn small danger" data-act="file-del-open">${icon('trash')}删除</button>
      </div>
      <textarea id="file-content" data-bind="file-content" spellcheck="false">${esc(f.content)}</textarea>
      <div class="fe-hint">${f.truncated ? '文件较大，仅显示前 200KB。保存会覆盖整个文件。' : '纯文本编辑，保存到本机数据目录。'}</div>
    </div>`;
}

// ---------------------------------------------------------------------------
// 搜索视图
// ---------------------------------------------------------------------------
function searchViewHtml() {
  return `
    <div class="page-head"><h1 class="page-title">搜索</h1></div>
    <div class="view">
      <div class="search-hero">
        <div class="search-big">${icon('search')}<input id="search-big" data-bind="search-big" placeholder="搜索对话、消息、记忆、空间、目标…" value="${esc(state.searchQ)}" autocomplete="off"></div>
        <div id="search-results" class="search-results">${searchResultsHtml()}</div>
      </div>
    </div>`;
}

function searchResultsHtml() {
  if (!state.searchQ.trim()) {
    return `<div class="hint-row">输入关键词，搜索本机保存的全部内容：对话、消息正文、记忆笔记、空间与目标。<br>所有搜索都在本机完成，不会发到任何服务器。</div>`;
  }
  if (!state.searchResults.length) return `<div class="hint-row">没有找到与「${esc(state.searchQ)}」相关的内容。</div>`;
  const kindLabel = { conversation: '对话', message: '消息', memory: '记忆', space: '空间', goal: '目标' };
  return state.searchResults.map((r) => `
    <div class="sr-item" data-act="search-hit" data-kind="${r.kind}" data-id="${r.id}">
      <span class="sr-kind">${kindLabel[r.kind] || r.kind}</span>
      <div style="flex:1;min-width:0"><div class="sr-title">${esc(r.title)}</div>${r.snippet ? `<div class="sr-snip">${esc(r.snippet)}</div>` : ''}</div>
      <span class="feed-meta">${timeAgo(r.at)}</span>
    </div>`).join('');
}

let searchTimer = 0;
function onSearchInput(val) {
  state.searchQ = val;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = state.searchQ.trim();
    if (!q) { state.searchResults = []; const box = $('#search-results'); if (box) box.innerHTML = searchResultsHtml(); return; }
    try {
      const r = await api(`/api/search?q=${encodeURIComponent(q)}`);
      state.searchResults = r.results || [];
    } catch { state.searchResults = []; }
    const box = $('#search-results');
    if (box) box.innerHTML = searchResultsHtml();
  }, 160);
}

// ---------------------------------------------------------------------------
// 空间数据变更
// ---------------------------------------------------------------------------
const spaceSaveTimers = new Map();
function scheduleSpaceSave(space) {
  space.updatedAt = Date.now();
  clearTimeout(spaceSaveTimers.get(space.id));
  spaceSaveTimers.set(space.id, setTimeout(async () => {
    spaceSaveTimers.delete(space.id);
    try {
      const r = await api(`/api/spaces/${space.id}`, { method: 'PATCH', body: { name: space.name, emoji: space.emoji, data: space.data } });
      space.updatedAt = r.space.updatedAt;
    } catch (e) { toast(`保存失败：${e.message}`); }
  }, 350));
}

function getSpace(id) { return state.spaces.find((s) => s.id === id); }

async function createSpace(template, name) {
  try {
    const r = await api('/api/spaces', { method: 'POST', body: { template, name } });
    state.spaces = r.spaces;
    state.activeSpaceId = r.space.id;
    state.route = 'spaces';
    closeModal();
    renderAll();
  } catch (e) { toast(e.message); }
}

function openSpaceNewModal() {
  const cards = state.spaceTemplates.map((t) => `
    <button class="provider-card" data-act="space-tpl-modal" data-tpl="${t.id}" style="text-align:left">
      <div class="pc-name">${esc(t.label)}</div><div class="pc-desc">${esc(t.desc)}</div>
    </button>`).join('');
  openModal(`
    <div class="modal narrow">
      <div class="modal-head"><div class="modal-title">${icon('grid')}创建空间</div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="modal-body">
        <div class="field"><label>名称（可留空，稍后也能改）</label><input class="input" id="new-space-name" placeholder="例如：本周待办"></div>
        <div class="field"><label>选择模板</label><div class="provider-cards" style="grid-template-columns:1fr 1fr">${cards}</div></div>
      </div>
      <div class="modal-foot"><button class="btn ghost" data-close>取消</button></div>
    </div>`);
  $$('[data-act="space-tpl-modal"]').forEach((b) => b.addEventListener('click', () => {
    const name = $('#new-space-name')?.value.trim() || '';
    createSpace(b.dataset.tpl, name);
  }));
}

// ---------------------------------------------------------------------------
// 弹窗
// ---------------------------------------------------------------------------
function openModal(html) {
  closeModal();
  state.modalOpen = true;
  $('#modal-root').innerHTML = `<div class="modal-backdrop" data-backdrop>${html}</div>`;
  const bd = $('#modal-root [data-backdrop]');
  bd.addEventListener('click', (e) => { if (e.target === bd) closeModal(); });
  $$('[data-close]', $('#modal-root')).forEach((b) => b.addEventListener('click', closeModal));
}
function closeModal() { $('#modal-root').innerHTML = ''; state.modalOpen = false; }

function uiConfirm(message) {
  return new Promise((resolve) => {
    openModal(`
      <div class="modal narrow" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">${icon('info')}请确认</div><button class="icon-btn" data-close>${icon('x')}</button></div>
        <div class="modal-body"><p style="font-size:14px;line-height:1.75;margin:0;white-space:pre-wrap">${esc(message)}</p></div>
        <div class="modal-foot"><button class="btn ghost" data-close>取消</button><button class="btn primary" data-confirm>确定</button></div>
      </div>`);
    const root = $('#modal-root');
    let settled = false;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      closeModal();
      resolve(val);
    };
    document.addEventListener('keydown', onKey, true);
    root.querySelector('[data-confirm]')?.addEventListener('click', () => finish(true));
    root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => finish(false)));
    root.querySelector('[data-backdrop]')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) finish(false); });
  });
}

function uiPrompt(message, defaultValue = '') {
  return new Promise((resolve) => {
    openModal(`
      <div class="modal narrow" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">${icon('edit')}${esc(message)}</div><button class="icon-btn" data-close>${icon('x')}</button></div>
        <div class="modal-body"><input class="input" id="ui-prompt-input" value="${esc(defaultValue)}" autocomplete="off"></div>
        <div class="modal-foot"><button class="btn ghost" data-close>取消</button><button class="btn primary" data-confirm>确定</button></div>
      </div>`);
    const root = $('#modal-root');
    const input = root.querySelector('#ui-prompt-input');
    let settled = false;
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); finish(null); }
      if (e.key === 'Enter' && e.target === input) { e.preventDefault(); e.stopPropagation(); finish(input.value.trim()); }
    };
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      closeModal();
      resolve(val);
    };
    document.addEventListener('keydown', onKey, true);
    root.querySelector('[data-confirm]')?.addEventListener('click', () => finish(input.value.trim()));
    root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => finish(null)));
    root.querySelector('[data-backdrop]')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) finish(null); });
    setTimeout(() => { input?.focus(); input?.select(); }, 30);
  });
}

function openMediaModal(entry) {
  const src = `/api/files/raw?scope=${state.fileScope}&path=${encodeURIComponent(entry.path)}`;
  let body = '';
  if (entry.kind === 'image') body = `<img src="${src}" alt="${esc(entry.name)}" style="max-width:100%;border-radius:12px;display:block;margin:0 auto">`;
  else if (entry.kind === 'video') body = `<video src="${src}" controls style="width:100%;border-radius:12px"></video>`;
  else if (entry.kind === 'audio') body = `<audio src="${src}" controls style="width:100%"></audio>`;
  openModal(`
    <div class="modal narrow" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">${icon('note')}${esc(entry.name)}</div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="modal-body">${body}</div>
    </div>`);
}

const SHORTCUTS = [
  ['Ctrl + N', '新建对话'],
  ['Ctrl + K', '全局搜索'],
  ['Ctrl + B', '收起 / 展开侧栏面板'],
  ['Ctrl + ,', '打开设置'],
  ['Enter', '发送消息（Shift + Enter 换行）'],
  ['Esc', '关闭弹窗 / 清空搜索框'],
  ['Ctrl + Enter', '发送快捷键设为 Ctrl+Enter 时使用'],
];

function openMainMenu() {
  openModal(`
    <div class="modal narrow" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">${icon('menu')}菜单</div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:6px">
        <button class="menu-item" data-act="settings">${icon('gear')}设置</button>
        <button class="menu-item" data-act="shortcuts">${icon('chip')}键盘快捷键</button>
        <button class="menu-item" data-act="onboarding-open">${icon('spark')}重新查看新手引导</button>
        <button class="menu-item" data-act="open-help">${icon('info')}帮助与支持</button>
      </div>
    </div>`);
}

function openShortcutsModal() {
  openModal(`
    <div class="modal narrow" role="dialog" aria-modal="true">
      <div class="modal-head"><div class="modal-title">${icon('chip')}键盘快捷键</div><button class="icon-btn" data-close>${icon('x')}</button></div>
      <div class="modal-body">
        ${SHORTCUTS.map(([k, d]) => `<div class="shortcut-row"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join('')}
      </div>
    </div>`);
}

const AGENT_NAMES = ['Muse', 'Mabel', 'Morty', '小缪'];
let onboardStep = 1;
let onboardName = '';
function openOnboarding() {
  onboardStep = 1;
  onboardName = state.profile.agentName || 'Muse';
  renderOnboarding();
}

function renderOnboarding() {
  const step = onboardStep;
  if (step === 1) {
    openModal(`
      <div class="modal narrow" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">${icon('spark')}欢迎使用 Muse</div><button class="icon-btn" data-act="onboarding-skip" title="跳过">${icon('x')}</button></div>
        <div class="modal-body">
          <div class="ob-hero">${agentAvatar('blob blob-big')}</div>
          <p style="font-size:14.5px;color:var(--text-2);line-height:1.7;margin:0 0 14px">嗨，我是你的私人 AI 助理——不是普通的聊天机器人，我能帮你把杂事接过去。<br>你想叫我什么？以后随时可以改。</p>
          <div class="ob-names">
            ${AGENT_NAMES.map((n) => `<button class="provider-card ${onboardName === n ? 'active' : ''}" data-act="ob-pick-name" data-name="${esc(n)}"><div class="pc-name">${esc(n)}${onboardName === n ? ' ✓' : ''}</div></button>`).join('')}
          </div>
          <input class="input" id="ob-name" placeholder="或者输入自定义名字" value="${esc(onboardName)}">
        </div>
        <div class="modal-foot">
          <button class="btn ghost" data-act="onboarding-skip">跳过</button>
          <button class="btn primary" data-act="ob-next">继续</button>
        </div>
      </div>`);
  } else if (step === 2) {
    openModal(`
      <div class="modal narrow" role="dialog" aria-modal="true">
        <div class="modal-head"><div class="modal-title">${icon('spark')}认识一下 ${esc(onboardName)}</div><button class="icon-btn" data-act="onboarding-skip" title="跳过">${icon('x')}</button></div>
        <div class="modal-body">
          <div class="ob-hero">${agentAvatar('blob blob-big')}</div>
          <p style="font-size:14.5px;font-weight:600;margin:0 0 6px">${esc(onboardName)} 在这里。</p>
          <div class="hint-row" style="text-align:left;padding:0 0 12px;color:var(--text-2);font-size:13.5px">先告诉你关于我的几件事：</div>
          <ul class="ob-list">
            <li>我住在这台电脑里，所有对话、记忆和文件都只存在本机，不需要登录。</li>
            <li>我完全离线也能干活：算数、记笔记、做清单/便签/习惯追踪/记账。</li>
            <li>你可以在设置里给我接上本地模型（Ollama / LM Studio）或任意 OpenAI 兼容端点，我就能自由对话并使用本地工具。</li>
            <li>我还可以读取 023 Rust DSH 的内核（FORGE CORE）和它的插件、MCP 清单。</li>
          </ul>
          <div class="field" style="margin-top:14px">
            <label>连接器（离线版不会连接元账号或外部服务）</label>
            <div class="ob-connectors">
              <div class="ob-connector"><b>Gmail</b><span>需要联网与授权 · 不可用</span></div>
              <div class="ob-connector"><b>Google Calendar</b><span>需要联网与授权 · 不可用</span></div>
              <div class="ob-connector"><b>Outlook</b><span>需要联网与授权 · 不可用</span></div>
            </div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn ghost" data-act="onboarding-skip">跳过</button>
          <button class="btn primary" data-act="onboarding-finish">开始使用</button>
        </div>
      </div>`);
  }
}

async function finishOnboarding(onboarded) {
  try {
    const r = await api('/api/profile', { method: 'POST', body: { agentName: onboardName || 'Muse', onboarded: true } });
    state.profile = r.profile;
  } catch {}
  closeModal();
  renderAll();
}

function openSettings(tab = 'general') {
  state.settingsTab = tab;
  state.draftSettings = structuredClone(state.settings);
  state.draftProfile = { ...state.profile };
  state.modelsCache = [];
  renderSettingsModal();
}

function renderSettingsModal() {
  const tabs = [
    { id: 'general', label: '通用', icon: 'gear' },
    { id: 'model', label: '模型', icon: 'chip' },
    { id: 'persona', label: '人格与记忆', icon: 'spark' },
    { id: 'permissions', label: '权限', icon: 'shield' },
    { id: 'connectors', label: '连接器', icon: 'globe' },
    { id: 'data', label: '数据', icon: 'note' },
    { id: 'help', label: '帮助与支持', icon: 'info' },
    { id: 'about', label: '关于', icon: 'info' },
  ];
  openModal(`
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div class="modal-title">${icon('gear')}设置</div>
        <button class="icon-btn" data-close>${icon('x')}</button>
      </div>
      <div class="settings-layout">
        <div class="settings-nav">
          ${tabs.map((t) => `<button class="snav-item ${t.id === state.settingsTab ? 'active' : ''}" data-tab="${t.id}">${icon(t.icon)}${t.label}</button>`).join('')}
        </div>
        <div class="settings-pane" id="settings-pane"></div>
      </div>
      <div class="modal-foot">
        <button class="btn ghost" data-close>取消</button>
        <button class="btn primary" data-save>保存</button>
      </div>
    </div>`);
  const modal = $('.modal');
  $$('[data-tab]', modal).forEach((b) => b.addEventListener('click', () => {
    state.settingsTab = b.dataset.tab;
    $$('[data-tab]', modal).forEach((x) => x.classList.toggle('active', x === b));
    renderSettingsPane();
  }));
  $('[data-save]', modal).addEventListener('click', saveSettingsFromModal);
  renderSettingsPane();
}

function renderSettingsPane() {
  const pane = $('#settings-pane');
  if (!pane) return;
  const tab = state.settingsTab;
  if (tab === 'general') pane.innerHTML = generalPaneHtml();
  else if (tab === 'model') pane.innerHTML = modelPaneHtml();
  else if (tab === 'persona') pane.innerHTML = personaPaneHtml();
  else if (tab === 'permissions') pane.innerHTML = permissionsPaneHtml();
  else if (tab === 'connectors') { pane.innerHTML = connectorsPaneHtml(); }
  else if (tab === 'data') pane.innerHTML = dataPaneHtml();
  else if (tab === 'help') pane.innerHTML = helpPaneHtml();
  else pane.innerHTML = aboutPaneHtml();
    bindPaneEvents(pane);
  if (tab === 'connectors') loadConnectorsPane();
}

function connectorsPaneHtml() {
  return `
    <div class="field">
      <label>本机连接器（离线可用）</label>
      <div id="connectors-local" class="conn-list"><div class="hint">加载中…</div></div>
    </div>
    <div class="field">
      <label>外部账号连接器</label>
      <div id="connectors-ext" class="conn-list"></div>
      <div class="hint">Gmail / Google Calendar / Outlook / Instagram 等需要 Meta 云端授权，本地版不连接它们，所以标为不可用。</div>
    </div>`;
}

async function loadConnectorsPane() {
  try {
    const r = await api('/api/connectors');
    const loc = r.connectors.filter((c) => c.kind === 'local');
    const ext = r.connectors.filter((c) => c.kind === 'external');
    const row = (c) => `
      <div class="conn-row ${c.status}">
        <div class="conn-name">${esc(c.name)}</div>
        <div class="conn-desc">${esc(c.desc)}</div>
        <span class="pill ${c.status === 'active' ? '' : c.status === 'idle' ? 'idle' : 'off'}">${c.status === 'active' ? '已启用' : c.status === 'idle' ? '待接入' : '不可用'}</span>
      </div>`;
    const l = $('#connectors-local'), e = $('#connectors-ext');
    if (l) l.innerHTML = loc.map(row).join('');
    if (e) e.innerHTML = ext.map(row).join('');
  } catch {}
}

function generalPaneHtml() {
  const d = state.draftSettings;
  return `
    <div class="field">
      <label>外观主题</label>
      <select class="input" data-k="theme">
        <option value="light" ${d.theme === 'light' ? 'selected' : ''}>浅色（Muse 默认）</option>
        <option value="dark" ${d.theme === 'dark' ? 'selected' : ''}>深色</option>
      </select>
    </div>
    <div class="field">
      <label>字号</label>
      <select class="input" data-k="fontSize" data-num>
        ${[13, 14, 15, 16, 17].map((n) => `<option value="${n}" ${Number(d.fontSize) === n ? 'selected' : ''}>${n}px</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label>发送快捷键</label>
      <select class="input" data-k="sendKey">
        <option value="enter" ${d.sendKey === 'enter' ? 'selected' : ''}>Enter 发送（Shift+Enter 换行）</option>
        <option value="ctrl-enter" ${d.sendKey === 'ctrl-enter' ? 'selected' : ''}>Ctrl+Enter 发送（Enter 换行）</option>
      </select>
    </div>
    <div class="switch-row">
      <div><div class="sw-title">显示消息时间</div><div class="sw-desc">在每条消息上方显示时间</div></div>
      <label class="switch"><input type="checkbox" data-k="showTimestamps" ${d.showTimestamps ? 'checked' : ''}><span class="slider"></span></label>
    </div>
    <div class="field" style="margin-top:16px">
      <label>你的名字（本地显示）</label>
      <div class="row">
        <input class="input" data-pk="name" value="${esc(state.draftProfile.name)}" maxlength="24">
        <input type="color" data-pk="color" value="${esc(state.draftProfile.color)}" style="width:44px;height:38px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg);padding:2px">
      </div>
    </div>`;
}

function modelPaneHtml() {
  const d = state.draftSettings;
  const presetKey = d.provider === 'offline' ? 'offline' : (() => {
    const u = (d.baseUrl || '').toLowerCase();
    if (u.includes('127.0.0.1:11434') || u.includes('localhost:11434')) return 'ollama';
    if (u.includes('127.0.0.1:1234') || u.includes('localhost:1234')) return 'lmstudio';
    return 'custom';
  })();
  const cards = Object.entries(PROVIDER_PRESETS).map(([k, p]) => `
    <button type="button" class="provider-card ${presetKey === k ? 'active' : ''}" data-preset="${k}">
      <div class="pc-name">${p.title}${presetKey === k ? ' ✓' : ''}</div>
      <div class="pc-desc">${p.desc}</div>
    </button>`).join('');
  const offline = d.provider === 'offline';
  return `
    <div class="provider-cards">${cards}</div>
    ${offline ? `<div class="status-line">当前为离线模式：无需网络和密钥，可直接使用本地指令。选择上方任一模型预设即可接入语言模型。</div>` : `
    <div class="field">
      <label>模型端点（OpenAI 兼容 Base URL）</label>
      <input class="input" data-k="baseUrl" value="${esc(d.baseUrl)}" placeholder="例如 http://127.0.0.1:11434/v1" spellcheck="false">
      <div class="hint">直连你填写的地址；muse.ai / meta.ai / meta.com 等 Meta 官方域名已被内置阻断。</div>
    </div>
    <div class="field">
      <label>API Key（本地模型可留空）</label>
      <input class="input" type="password" data-k="apiKey" value="${esc(d.apiKey)}" placeholder="sk-..." spellcheck="false" autocomplete="off">
    </div>
    <div class="field">
      <label>模型名称</label>
      <div class="row">
        <input class="input" data-k="model" list="model-list" value="${esc(d.model)}" placeholder="例如 qwen2.5:7b" spellcheck="false">
        <datalist id="model-list">${(state.modelsCache || []).map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>
        <button type="button" class="btn small ghost" data-refresh-models>${icon('refresh')}刷新模型</button>
        <button type="button" class="btn small ghost" data-test-provider>${icon('shield')}测试连接</button>
      </div>
      <div id="provider-status" class="status-line" style="display:none"></div>
    </div>`}
    <div class="field">
      <label>温度（${Number(d.temperature).toFixed(2)}）</label>
      <input type="range" min="0" max="2" step="0.05" value="${d.temperature}" data-k="temperature" data-num style="width:100%">
    </div>
    <div class="field">
      <label>系统提示词</label>
      <textarea class="input" rows="4" data-k="systemPrompt">${esc(d.systemPrompt)}</textarea>
    </div>
    <div class="switch-row">
      <div><div class="sw-title">本地工具调用</div><div class="sw-desc">允许模型调用时间、计算、记忆与本地工作区文件读写（仅限工作区目录）</div></div>
      <label class="switch"><input type="checkbox" data-k="enableTools" ${d.enableTools ? 'checked' : ''}><span class="slider"></span></label>
    </div>`;
}

function personaPaneHtml() {
  const p = state.draftProfile;
  return `
    <div class="field">
      <label>代理名字</label>
      <div class="row">
        <input class="input" data-pk="agentName" value="${esc(p.agentName || 'Muse')}" maxlength="24">
        <input type="color" data-pk="agentColor" value="${esc(p.agentColor || '#f2a65a')}" style="width:44px;height:38px;border:1px solid var(--border-strong);border-radius:9px;background:var(--bg);padding:2px">
      </div>
      <div class="hint">显示在对话气泡和左侧头像上。</div>
    </div>
    <div class="field">
      <label>人格 / 系统提示词</label>
      <textarea class="input" rows="4" data-k="systemPrompt">${esc(state.draftSettings.systemPrompt)}</textarea>
      <div class="hint">接入模型后作为 system 指令发送。</div>
    </div>
    <div class="switch-row">
      <div><div class="sw-title">注入 023 Rust DSH 内核（FORGE CORE）</div><div class="sw-desc">对话时把 DSH 内核提示词 + 已装载插件/MCP 清单一起发给模型</div></div>
      <label class="switch"><input type="checkbox" data-dsh-kernel ${state.draftSettings.dsh?.useKernel ? 'checked' : ''}><span class="slider"></span></label>
    </div>
    <div class="field" style="margin-top:16px">
      <label>记忆笔记（${state.memory.length} 条，会附加到系统提示词中）</label>
      <div class="memory-list">
        ${state.memory.length ? state.memory.map((n) => `<div class="memory-item"><span>${esc(n.text)}</span><button class="icon-btn" data-del-memory="${n.id}" title="删除">${icon('trash')}</button></div>`).join('') : '<div class="hint">还没有记忆。在对话里说「记住：…」或在代理面板里添加。</div>'}
      </div>
      <div class="inline-add">
        <input class="input flat" id="new-memory" placeholder="添加一条记忆笔记…">
        <button type="button" class="btn small primary" data-add-memory>${icon('plus')}添加</button>
      </div>
    </div>`;
}

function permissionsPaneHtml() {
  const p = state.draftSettings.permissions || {};
  const row = (key, title, desc) => `
    <div class="switch-row">
      <div><div class="sw-title">${title}</div><div class="sw-desc">${desc}</div></div>
      <label class="switch"><input type="checkbox" data-perm="${key}" ${p[key] !== false ? 'checked' : ''}><span class="slider"></span></label>
    </div>`;
  return `
    <div class="hint-row" style="text-align:left;padding:0 0 8px">控制 ${esc(state.profile.agentName || 'Muse')} 在这台电脑上可以做什么；关闭后对应工具会直接返回「权限已关闭」。</div>
    ${row('files', '文件访问', '列出 / 读取本地工作区中的文件')}
    ${row('writeFiles', '文件写入与笔记', '写入本地工作区文件、保存记忆笔记（执行前还会请求批准）')}
    ${row('browser', '本地浏览器', '启动 Edge 无头实例：打开网页、点击、填写、截图')}
    ${row('clipboard', '系统剪贴板', '读取和写入本机剪贴板文本')}
    ${row('calendar', '本地日历', '读取工作区里的 .ics 日历日程')}
    <div class="switch-row">
      <div><div class="sw-title">外部账号与网络连接</div><div class="sw-desc">离线版不连接 muse.ai / meta.ai / meta.com；外部 OAuth 连接器始终不可用</div></div>
      <span class="pill off">已阻断</span>
    </div>`;
}

function dataPaneHtml() {
  const rt = state.runtime || {};
  return `
    <div class="field">
      <label>数据目录（全部保存在本机）</label>
      <input class="input" readonly value="${esc(rt.dataDir || '')}">
      <div class="hint">本地工作区：${esc(rt.workspaceDir || '')}</div>
    </div>
    <div class="field">
      <label>备份与恢复</label>
      <div class="row">
        <a class="btn small ghost" href="/api/export" download>${icon('download')}导出全部数据</a>
        <button type="button" class="btn small ghost" data-import>${icon('upload')}导入备份</button>
        <input type="file" id="import-file" accept="application/json" hidden>
      </div>
    </div>
    <div class="field">
      <label>清除数据</label>
      <div class="row">
        <button type="button" class="btn small danger" data-wipe="conversations">清空全部对话</button>
        <button type="button" class="btn small danger" data-wipe="all">恢复出厂设置</button>
      </div>
      <div class="hint">操作立即生效且不可撤销，请先导出备份。</div>
    </div>`;
}

function helpPaneHtml() {
  return `
    <div class="field">
      <label>离线命令（在对话里直接输入）</label>
      <div class="about-list" style="grid-template-columns:auto 1fr">
        <dt><code class="inline">/帮助</code></dt><dd>查看全部本地指令</dd>
        <dt><code class="inline">/时间</code></dt><dd>本机当前时间</dd>
        <dt><code class="inline">/算 (3+4)*2^3</code></dt><dd>本地数学计算</dd>
        <dt><code class="inline">/记住 内容</code></dt><dd>保存一条记忆笔记</dd>
        <dt><code class="inline">/笔记</code></dt><dd>查看全部记忆笔记</dd>
        <dt><code class="inline">/文件</code></dt><dd>查看本地工作区文件</dd>
        <dt><code class="inline">/dsh</code></dt><dd>查看 023 Rust DSH 内核与插件状态</dd>
      </div>
    </div>
    <div class="field">
      <label>接入模型</label>
      <div class="hint" style="font-size:13px;line-height:1.7">设置 → 模型里可选 Ollama（<code class="inline">http://127.0.0.1:11434/v1</code>）、LM Studio（<code class="inline">http://127.0.0.1:1234/v1</code>）或自定义 OpenAI 兼容端点。点「刷新模型」可列出模型，点「测试连接」确认连通。</div>
    </div>
    <div class="field">
      <label>键盘快捷键</label>
      <div class="row"><button class="btn small ghost" data-act="shortcuts">${icon('chip')}查看快捷键</button></div>
    </div>
    <div class="field">
      <label>数据与隐私</label>
      <div class="hint" style="font-size:13px;line-height:1.7">所有数据只保存在 <code class="inline">%USERPROFILE%\.muse-local\</code>；不登录、不访问 muse.ai / meta.ai / meta.com。</div>
    </div>`;
}

function aboutPaneHtml() {
  const rt = state.runtime || {};
  return `
    <div class="about-hero">
      ${agentAvatar('blob')}
      <div>
        <div style="font-size:16px;font-weight:700">Muse 本地版 <span class="pill">${icon('shield')}无登录 · 不连后端</span></div>
        <div style="font-size:12.5px;color:var(--text-3);margin-top:2px">独立重写的本地优先桌面 AI 助手 · v${esc(rt.version || '1.0.0')}</div>
      </div>
    </div>
    <p style="font-size:13.5px;color:var(--text-2);line-height:1.75;margin:0 0 6px">
      这是对 Meta Muse 桌面端行为的独立重写：没有登录流程，不会访问 muse.ai / meta.ai / meta.com 等官方后端，所有会话、空间、目标、笔记与设置只写入本机数据目录。你可以在「模型」里自行接入本地模型（Ollama、LM Studio）或任何你选择的 OpenAI 兼容端点。
    </p>
    <dl class="about-list">
      <dt>版本</dt><dd>${esc(rt.version || '1.0.0')}</dd>
      <dt>数据目录</dt><dd>${esc(rt.dataDir || '')}</dd>
      <dt>工作区</dt><dd>${esc(rt.workspaceDir || '')}</dd>
      <dt>运行环境</dt><dd>${esc(rt.platform || '')} · Node ${esc(rt.node || '')}</dd>
      <dt>已阻断域名</dt><dd>${esc((rt.blockedHosts || []).join(', '))}</dd>
    </dl>
    <div class="row" style="margin-top:6px">
      <span class="pill">${icon('shield')}离线可用</span>
      <span class="pill">${icon('shield')}无账号</span>
      <span class="pill">${icon('shield')}本地存储</span>
    </div>
    <div class="hint" style="margin-top:12px">头像素材：DiceBear “Fun Emoji” by Davis Uche（CC BY 4.0），通过 api.dicebear.com 生成。</div>`;
}

const PROVIDER_PRESETS = {
  offline: { title: '离线内置', desc: '无需任何模型，时间/计算/笔记/文件等本地指令', provider: 'offline', baseUrl: '' },
  ollama: { title: 'Ollama', desc: '本机 11434 端口的本地模型', provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1' },
  lmstudio: { title: 'LM Studio', desc: '本机 1234 端口的本地模型', provider: 'openai', baseUrl: 'http://127.0.0.1:1234/v1' },
  custom: { title: '自定义端点', desc: '任意 OpenAI 兼容接口（可选云端/自建）', provider: 'openai', baseUrl: '' },
};

function statusLine(el, kind, text) {
  if (!el) return;
  el.className = `status-line ${kind}`;
  el.textContent = text;
  el.style.display = text ? 'block' : 'none';
}

function bindPaneEvents(pane) {
  $$('[data-k]', pane).forEach((inp) => {
    const key = inp.dataset.k;
    const isNum = inp.hasAttribute('data-num');
    const isCheck = inp.type === 'checkbox';
    const handler = () => {
      const v = isCheck ? inp.checked : isNum ? Number(inp.value) : inp.value;
      state.draftSettings[key] = v;
      if (key === 'temperature') {
        const lbl = inp.closest('.field')?.querySelector('label');
        if (lbl) lbl.textContent = `温度（${Number(v).toFixed(2)}）`;
      }
    };
    inp.addEventListener('input', handler);
    inp.addEventListener('change', handler);
  });
  $$('[data-perm]', pane).forEach((inp) => {
    inp.addEventListener('change', () => { state.draftSettings.permissions = { ...(state.draftSettings.permissions || {}), [inp.dataset.perm]: inp.checked }; });
  });
  $$('[data-dsh-kernel]', pane).forEach((inp) => {
    inp.addEventListener('change', () => { state.draftSettings.dsh = { ...(state.draftSettings.dsh || {}), useKernel: inp.checked }; });
  });
  $$('[data-pk]', pane).forEach((inp) => {
    const h = () => { state.draftProfile[inp.dataset.pk] = inp.value; };
    inp.addEventListener('input', h);
    inp.addEventListener('change', h);
  });
  $$('[data-preset]', pane).forEach((btn) => btn.addEventListener('click', () => {
    const p = PROVIDER_PRESETS[btn.dataset.preset];
    state.draftSettings.provider = p.provider;
    if (p.provider === 'offline') { state.draftSettings.baseUrl = ''; state.draftSettings.model = ''; }
    else {
      if (p.baseUrl) state.draftSettings.baseUrl = p.baseUrl;
      else if (!state.draftSettings.baseUrl) state.draftSettings.baseUrl = 'http://127.0.0.1:11434/v1';
    }
    renderSettingsPane();
  }));
  const refreshBtn = $('[data-refresh-models]', pane);
  const testBtn = $('[data-test-provider]', pane);
  const status = $('#provider-status', pane);
  const runProviderCheck = async (label) => {
    const d = state.draftSettings;
    statusLine(status, '', label === 'models' ? '正在获取模型列表…' : '正在测试连接…');
    try {
      const r = await api(label === 'models' ? '/api/provider/models' : '/api/provider/test', { method: 'POST', body: { baseUrl: d.baseUrl, apiKey: d.apiKey } });
      if (r.ok) {
        if (label === 'models') {
          state.modelsCache = r.models || [];
          const dl = $('#model-list', pane);
          if (dl) dl.innerHTML = state.modelsCache.map((m) => `<option value="${esc(m)}"></option>`).join('');
          statusLine(status, 'ok', state.modelsCache.length ? `已连接，发现 ${state.modelsCache.length} 个模型：${state.modelsCache.slice(0, 12).join('、')}${state.modelsCache.length > 12 ? '…' : ''}` : '连接成功（端点未返回模型列表，请手动填写模型名称）');
        } else statusLine(status, 'ok', `连接成功 ✓${r.models?.length ? `（${r.models.length} 个模型可用）` : ''}`);
      } else statusLine(status, 'err', `连接失败：${r.error || '未知错误'}`);
    } catch (e) { statusLine(status, 'err', `连接失败：${e.message}`); }
  };
  if (refreshBtn) refreshBtn.addEventListener('click', () => runProviderCheck('models'));
  if (testBtn) testBtn.addEventListener('click', () => runProviderCheck('test'));

  const addMem = $('[data-add-memory]', pane);
  if (addMem) addMem.addEventListener('click', async () => {
    const inp = $('#new-memory', pane);
    const text = inp.value.trim();
    if (!text) return;
    try { const r = await api('/api/memory', { method: 'POST', body: { text } }); state.memory = r.memory; renderSettingsPane(); if (state.drawerOpen) renderDrawer(); } catch (e) { toast(e.message); }
  });
  $$('[data-del-memory]', pane).forEach((b) => b.addEventListener('click', async () => {
    try { const r = await api(`/api/memory/${b.dataset.delMemory}`, { method: 'DELETE' }); state.memory = r.memory; renderSettingsPane(); if (state.drawerOpen) renderDrawer(); } catch (e) { toast(e.message); }
  }));

  const importBtn = $('[data-import]', pane);
  if (importBtn) {
    importBtn.addEventListener('click', () => $('#import-file', pane).click());
    $('#import-file', pane).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        await api('/api/import', { method: 'POST', body: JSON.parse(await file.text()) });
        await bootData();
        toast('导入成功');
        renderAll();
        renderSettingsPane();
      } catch (err) { toast(`导入失败：${err.message}`); }
    });
  }
  $$('[data-wipe]', pane).forEach((b) => b.addEventListener('click', async () => {
    const scope = b.dataset.wipe;
    if (!(await uiConfirm(scope === 'all' ? '确定恢复出厂设置吗？所有对话、空间、目标、笔记和设置都会被清空。' : '确定清空全部对话吗？'))) return;
    try {
      const r = await api('/api/wipe', { method: 'POST', body: { scope } });
      state.conversations = r.conversations;
      state.memory = r.memory;
      if (scope === 'all') {
        state.settings = r.settings;
        state.active = null; state.activeId = null; state.spaces = []; state.goals = []; state.activeSpaceId = null;
        state.draftSettings = structuredClone(r.settings);
        state.draftProfile = { ...state.profile };
        applySettingsToDOM();
      } else { state.active = null; state.activeId = null; }
      renderAll();
      if (state.modalOpen) renderSettingsPane();
      toast('已清除');
    } catch (e) { toast(e.message); }
  }));
}

async function saveSettingsFromModal() {
  try {
    const r = await api('/api/settings', { method: 'PUT', body: state.draftSettings });
    state.settings = r.settings;
    const pr = await api('/api/profile', { method: 'POST', body: state.draftProfile });
    state.profile = pr.profile;
    applySettingsToDOM();
    closeModal();
    renderAll();
    toast('设置已保存');
  } catch (e) { toast(`保存失败：${e.message}`); }
}

function applySettingsToDOM() {
  const s = state.settings || {};
  const theme = s.theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  document.body.style.fontSize = `${s.fontSize || 14}px`;
}

// ---------------------------------------------------------------------------
// 数据操作
// ---------------------------------------------------------------------------
async function addGoal() {
  const title = (state.goalDraft || '').trim();
  if (!title) { toast('先写一个目标名称'); return; }
  try {
    const r = await api('/api/goals', { method: 'POST', body: { title } });
    state.goals = r.goals;
    state.goalDraft = '';
    renderAll();
  } catch (e) { toast(e.message); }
}

async function patchGoal(id, body) {
  try {
    const r = await api(`/api/goals/${id}`, { method: 'PATCH', body });
    state.goals = r.goals;
    renderAll();
  } catch (e) { toast(e.message); }
}

async function deleteGoal(id) {
  try {
    const r = await api(`/api/goals/${id}`, { method: 'DELETE' });
    state.goals = r.goals;
    renderAll();
  } catch (e) { toast(e.message); }
}

async function deleteSpace(id) {
  if (!(await uiConfirm('确定删除这个空间吗？其中的内容会被清空。'))) return;
  try {
    const r = await api(`/api/spaces/${id}`, { method: 'DELETE' });
    state.spaces = r.spaces;
    if (state.activeSpaceId === id) state.activeSpaceId = null;
    renderAll();
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------------------
// 事件委托
// ---------------------------------------------------------------------------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;

  // 嵌套按钮（卡片里的操作）优先处理
  switch (act) {
    case 'route': e.stopPropagation(); navigate(el.dataset.route); return;
    case 'settings': openSettings('general'); return;
    case 'settings-model': openSettings('model'); return;
    case 'settings-tab': openSettings(el.dataset.tab || 'general'); return;
    case 'sidebar-toggle': state.panelHidden = !state.panelHidden; renderPanel(); return;
    case 'drawer': state.drawerOpen = !state.drawerOpen; renderDrawer(); if (state.drawerOpen) loadFeed(); return;
    case 'new-chat': startNewConversation(); return;
    case 'open-chat': openConversation(el.dataset.id); return;
    case 'pin-chat': {
      e.stopPropagation();
      const conv = state.conversations.find((c) => c.id === el.dataset.id);
      if (conv) { const r = await api(`/api/conversations/${conv.id}`, { method: 'PATCH', body: { pinned: !conv.pinned } }); state.conversations = r.conversations; renderPanel(); }
      return;
    }
    case 'del-chat': {
      e.stopPropagation();
      if (!(await uiConfirm('确定删除这个对话吗？'))) return;
      const r = await api(`/api/conversations/${el.dataset.id}`, { method: 'DELETE' });
      state.conversations = r.conversations;
      if (state.activeId === el.dataset.id) {
        state.activeId = null; state.active = null;
        const next = state.conversations[0];
        if (next) { await openConversation(next.id); return; }
      }
      renderAll();
      return;
    }
    case 'suggest': sendMessage(el.dataset.prompt); return;
    case 'send-toggle': if (state.streaming) stopStreaming(); else sendMessage(); return;
    case 'copy-code': {
      const code = el.closest('.code-block')?.querySelector('code')?.innerText ?? '';
      try { await navigator.clipboard.writeText(code); toast('代码已复制'); } catch { toast('复制失败'); }
      return;
    }
    case 'copy-msg': {
      const msg = state.active?.messages.find((m) => m.id === el.dataset.id);
      if (msg) { try { await navigator.clipboard.writeText(msg.content); toast('已复制'); } catch { toast('复制失败'); } }
      return;
    }
    case 'regen': sendMessage('', { regenerate: true }); return;
    case 'edit-msg': {
      if (state.streaming) return;
      const msg = state.active?.messages.find((m) => m.id === el.dataset.id);
      if (!msg) return;
      try {
        const r = await api(`/api/conversations/${state.activeId}/truncate`, { method: 'POST', body: { messageId: msg.id } });
        state.active = r.conversation;
        renderMain();
        const ta = $('#input');
        if (ta) { ta.value = msg.content; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); }
        autoResize();
      } catch (err) { toast(err.message); }
      return;
    }
    case 'attach': $('#file-input').click(); return;
    case 'menu-open': openMainMenu(); return;
    case 'voice-input': {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { toast('当前环境的浏览器不支持语音识别'); return; }
      if (state._rec && state._rec.recognizing) { try { state._rec.stop(); } catch {} return; }
      try {
        const rec = new SR();
        rec.lang = 'zh-CN'; rec.interimResults = false; rec.maxAlternatives = 1;
        rec.recognizing = true;
        rec.onresult = (ev) => {
          const text = [...ev.results].map((r) => r[0].transcript).join('');
          const ta = $('#input');
          if (ta) { ta.value = (ta.value ? ta.value + ' ' : '') + text; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); }
        };
        rec.onerror = (ev) => { rec.recognizing = false; toast(`语音识别失败：${ev.error || '未知错误'}`); };
        rec.onend = () => { rec.recognizing = false; };
        state._rec = rec;
        rec.start();
        toast('正在听…再点一次麦克风结束');
      } catch (e) { toast(`语音输入不可用：${e.message}`); }
      return;
    }
    case 'task-tab': state.taskTab = el.dataset.tab; renderPanel(); renderMain(); return;
    case 'tasks-refresh': await refreshTasks(); toast('已刷新'); return;
    case 'sched-add': {
      const d = state.schedDraft;
      if (!d.prompt.trim()) { toast('请填写任务内容'); return; }
      try {
        const r = await api('/api/schedules', { method: 'POST', body: { name: d.name || '定时任务', prompt: d.prompt, mode: d.mode, everyMinutes: d.everyMinutes, at: d.at } });
        state.schedules = r.schedules;
        state.schedDraft = { name: '', prompt: '', mode: d.mode, everyMinutes: d.everyMinutes, at: d.at };
        renderPanel(); renderMain();
        toast('任务已添加');
      } catch (e) { toast(e.message); }
      return;
    }
    case 'sched-toggle': {
      const id = el.dataset.id;
      try {
        const r = await api(`/api/schedules/${id}`, { method: 'PATCH', body: { enabled: el.checked } });
        state.schedules = r.schedules;
        renderPanel(); renderMain();
      } catch (e) { toast(e.message); }
      return;
    }
    case 'sched-run': {
      toast('正在执行任务…');
      try {
        const r = await api(`/api/schedules/${el.dataset.id}/run`, { method: 'POST', body: {} });
        state.schedules = r.schedules; state.inbox = r.inbox;
        renderPanel(); renderMain();
        toast('任务已执行，结果已写入收件箱');
      } catch (e) { toast(`执行失败：${e.message}`); }
      return;
    }
    case 'sched-del': {
      if (!(await uiConfirm('确定删除这个定时任务吗？'))) return;
      try {
        const r = await api(`/api/schedules/${el.dataset.id}`, { method: 'DELETE' });
        state.schedules = r.schedules;
        renderPanel(); renderMain();
      } catch (e) { toast(e.message); }
      return;
    }
    case 'inbox-read': {
      try { const r = await api('/api/inbox/read', { method: 'POST', body: { id: el.dataset.id } }); state.inbox = r.inbox; renderPanel(); renderMain(); } catch {}
      return;
    }
    case 'notify-permit': {
      if (!('Notification' in window)) { toast('当前环境不支持桌面通知'); return; }
      if (Notification.permission === 'granted') { toast('桌面通知已开启'); return; }
      try {
        const p = await Notification.requestPermission();
        toast(p === 'granted' ? '桌面通知已开启' : '未获得通知权限');
      } catch { toast('请求通知权限失败'); }
      return;
    }
    case 'inbox-read-all': {
      try { const r = await api('/api/inbox/read', { method: 'POST', body: { all: true } }); state.inbox = r.inbox; renderPanel(); renderMain(); } catch {}
      return;
    }
    case 'inbox-clear': {
      if (!(await uiConfirm('清空整个收件箱？'))) return;
      try { const r = await api('/api/inbox/clear', { method: 'POST', body: {} }); state.inbox = r.inbox; renderPanel(); renderMain(); } catch {}
      return;
    }
    case 'inbox-del': {
      try { const r = await api('/api/inbox/delete', { method: 'POST', body: { id: el.dataset.id } }); state.inbox = r.inbox; renderPanel(); renderMain(); } catch {}
      return;
    }
    case 'inbox-open': {
      const conv = el.dataset.conv;
      try { const r = await api('/api/inbox/read', { method: 'POST', body: { id: el.dataset.id } }); state.inbox = r.inbox; } catch {}
      await openConversation(conv);
      return;
    }
    case 'approval-allow': case 'approval-deny': {
      if (!state.streaming?.msg?.approvals) return;
      const ap = state.streaming.msg.approvals.find((x) => x.id === el.dataset.id);
      if (ap) { ap.status = act === 'approval-allow' ? 'allowed' : 'denied'; }
      try { await api(`/api/approvals/${el.dataset.id}`, { method: 'POST', body: { approve: act === 'approval-allow' } }); } catch {}
      scheduleStreamRender();
      return;
    }
    case 'speak-msg': {
      const msg = state.active?.messages.find((m) => m.id === el.dataset.id);
      if (!msg) return;
      if (!('speechSynthesis' in window)) { toast('当前环境不支持本地语音朗读'); return; }
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); toast('已停止朗读'); return; }
      const text = String(msg.content || '').replace(/```[\s\S]*?```/g, '（代码块）').replace(/[#*`>_~|-]/g, '').slice(0, 2000);
      const u = new SpeechSynthesisUtterance(text);
      u.lang = /[\u4e00-\u9fa5]/.test(text) ? 'zh-CN' : 'en-US';
      speechSynthesis.speak(u);
      toast('正在朗读（本机语音）');
      return;
    }
    case 'shortcuts': openShortcutsModal(); return;
    case 'open-help': closeModal(); openSettings('help'); return;
    case 'onboarding-open': closeModal(); openOnboarding(); return;
    case 'onboarding-skip': finishOnboarding(true); return;
    case 'onboarding-finish': finishOnboarding(true); return;
    case 'ob-pick-name': onboardName = el.dataset.name; renderOnboarding(); return;
    case 'ob-next': {
      const inp = $('#ob-name');
      onboardName = (inp && inp.value.trim()) || onboardName || 'Muse';
      onboardStep = 2; renderOnboarding(); return;
    }
    case 'dsh-refresh': await loadDsh(true); toast('已刷新 DSH 状态'); return;
    case 'dsh-open': if (state.dsh?.shellUrl) { try { window.open(state.dsh.shellUrl, '_blank', 'noopener'); } catch {} } return;
    case 'dsh-launch': {
      toast('正在启动 DSH-Rust…');
      try {
        const r = await api('/api/dsh/launch', { method: 'POST', body: {} });
        if (r.ok) { toast(r.already ? 'DSH 已在运行' : '已启动 DSH-Rust，等待其就绪…'); setTimeout(() => loadDsh(true), 2500); setTimeout(() => loadDsh(true), 6000); }
        else toast(`启动失败：${r.error || '未知错误'}`);
      } catch (e) { toast(e.message); }
      return;
    }
    case 'dsh-preview-kernel': openKernelPreview(); return;
    case 'att-remove': state.attachments.splice(Number(el.dataset.idx), 1); { const b = $('#composer-atts'); if (b) b.innerHTML = attachmentsHtml(); updateSendButton(); } return;
    case 'feed-filter': state.feedFilter = el.dataset.filter; renderPanel(); renderMain(); return;
    case 'feed-refresh': await loadFeed(); toast('已刷新'); return;
    case 'feed-open': {
      const kind = el.dataset.kind, id = el.dataset.id;
      if (kind === 'conversation') { await openConversation(id); }
      else if (kind === 'goal') { navigate('goals'); }
      else if (kind === 'space') { state.activeSpaceId = id; navigate('spaces'); }
      else if (kind === 'memory') { openSettings('persona'); }
      return;
    }
    case 'idea-cat': state.ideaCat = el.dataset.cat; renderPanel(); renderMain(); return;
    case 'idea-go': startWithPrompt(el.dataset.prompt); return;
    case 'goal-focus': { const inp = $('#goal-new'); if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); } return; }
    case 'goal-add': addGoal(); return;
    case 'goal-del': deleteGoal(el.dataset.id); return;
    case 'goal-progress': {
      const g = state.goals.find((x) => x.id === el.dataset.id);
      if (g) patchGoal(g.id, { progress: Math.min(100, Math.max(0, g.progress + Number(el.dataset.delta))) });
      return;
    }
    case 'goal-step-toggle': {
      e.stopPropagation();
      const g = state.goals.find((x) => x.id === el.dataset.id);
      if (g) { const steps = g.steps.map((s) => s.id === el.dataset.step ? { ...s, done: !s.done } : s); patchGoal(g.id, { steps }); }
      return;
    }
    case 'goal-step-del': {
      e.stopPropagation();
      const g = state.goals.find((x) => x.id === el.dataset.id);
      if (g) { const steps = g.steps.filter((s) => s.id !== el.dataset.step); patchGoal(g.id, { steps }); }
      return;
    }
    case 'space-new': openSpaceNewModal(); return;
    case 'space-tpl': createSpace(el.dataset.tpl, ''); return;
    case 'space-back': state.activeSpaceId = null; renderAll(); return;
    case 'open-space': state.activeSpaceId = el.dataset.id; renderAll(); return;
    case 'del-space': e.stopPropagation(); deleteSpace(el.dataset.id); return;
    case 'space-emoji-cycle': {
      const sp = getSpace(el.dataset.id);
      if (sp) {
        const i = Math.max(0, EMOJI_CHOICES.indexOf(sp.emoji));
        sp.emoji = EMOJI_CHOICES[(i + 1) % EMOJI_CHOICES.length];
        scheduleSpaceSave(sp);
        renderAll();
      }
      return;
    }
    case 'todo-toggle': {
      const sp = getSpace(el.dataset.id);
      if (sp) { const it = sp.data.items.find((x) => x.id === el.dataset.item); if (it) { it.done = !it.done; scheduleSpaceSave(sp); renderMain(); } }
      return;
    }
    case 'todo-del': {
      const sp = getSpace(el.dataset.id);
      if (sp) { sp.data.items = sp.data.items.filter((x) => x.id !== el.dataset.item); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'todo-add': {
      const sp = getSpace(el.dataset.id);
      const inp = document.querySelector(`[data-bind="todo-new"][data-id="${el.dataset.id}"]`);
      const text = inp?.value.trim();
      if (sp && text) { sp.data.items.push({ id: uid(), text, done: false }); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'note-add': {
      const sp = getSpace(el.dataset.id);
      if (sp) { const colors = ['yellow', 'pink', 'blue', 'green']; sp.data.notes.push({ id: uid(), text: '', color: colors[sp.data.notes.length % colors.length] }); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'note-del': {
      const sp = getSpace(el.dataset.id);
      if (sp) { sp.data.notes = sp.data.notes.filter((x) => x.id !== el.dataset.note); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'note-color': {
      const sp = getSpace(el.dataset.id);
      const n = sp?.data?.notes?.find((x) => x.id === el.dataset.note);
      if (n) { n.color = el.dataset.color; scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'tracker-step': {
      const sp = getSpace(el.dataset.id);
      const it = sp?.data?.items?.find((x) => x.id === el.dataset.item);
      if (it) { it.value = Math.max(0, (it.value || 0) + Number(el.dataset.delta)); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'tracker-del': {
      const sp = getSpace(el.dataset.id);
      if (sp) { sp.data.items = sp.data.items.filter((x) => x.id !== el.dataset.item); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'tracker-add': {
      const sp = getSpace(el.dataset.id);
      const inp = document.querySelector(`[data-bind="tracker-new"][data-id="${el.dataset.id}"]`);
      const label = inp?.value.trim();
      if (sp && label) { sp.data.items.push({ id: uid(), label, value: 0, target: 7 }); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'budget-add': {
      const sp = getSpace(el.dataset.id);
      const label = document.querySelector(`[data-bind="budget-label"][data-id="${el.dataset.id}"]`)?.value.trim();
      const amtRaw = document.querySelector(`[data-bind="budget-amt"][data-id="${el.dataset.id}"]`)?.value;
      const amount = Number(amtRaw);
      if (!label || !Number.isFinite(amount) || amtRaw === '') { toast('请输入说明和金额'); return; }
      if (!sp.data.entries) sp.data.entries = [];
      sp.data.entries.push({ id: uid(), label, amount });
      scheduleSpaceSave(sp);
      renderMain();
      return;
    }
    case 'budget-del': {
      const sp = getSpace(el.dataset.id);
      if (sp) { sp.data.entries = sp.data.entries.filter((x) => x.id !== el.dataset.entry); scheduleSpaceSave(sp); renderMain(); }
      return;
    }
    case 'files-scope': state.fileScope = el.dataset.scope; state.fileDir = ''; state.openFile = null; await loadFiles(); renderPanel(); return;
    case 'files-crumb': state.fileDir = el.dataset.dir; state.openFile = null; await loadFiles(); return;
    case 'files-kind': state.fileKind = el.dataset.kind; renderMain(); return;
    case 'files-open': {
      const p = el.dataset.path, isDir = el.dataset.dir === '1';
      if (isDir) { state.fileDir = p; state.openFile = null; await loadFiles(); return; }
      const entry = state.fileEntries.find((f) => f.path === p);
      if (entry && ['image', 'audio', 'video'].includes(entry.kind)) { openMediaModal(entry); return; }
      try {
        const r = await api(`/api/files/read?scope=${state.fileScope}&path=${encodeURIComponent(p)}`);
        state.openFile = { path: r.path, content: r.content, truncated: r.truncated };
        renderMain();
      } catch (err) { toast(err.message); }
      return;
    }
    case 'file-back': state.openFile = null; renderMain(); return;
    case 'file-save': {
      const content = $('#file-content')?.value ?? '';
      const path = state.openFile?.path;
      try { await api('/api/files/write', { method: 'POST', body: { scope: state.fileScope, path, content } }); state.openFile.content = content; toast('已保存'); await loadFiles(); } catch (err) { toast(err.message); }
      return;
    }
    case 'file-del-open': {
      const path = state.openFile?.path;
      if (!path || !(await uiConfirm(`确定删除 ${path} 吗？`))) return;
      try { await api('/api/files/delete', { method: 'POST', body: { scope: state.fileScope, path } }); state.openFile = null; await loadFiles(); } catch (err) { toast(err.message); }
      return;
    }
    case 'file-new': {
      const name = await uiPrompt('新文件名（可带子目录，例如 notes/todo.md）', 'new-file.md');
      if (!name || !name.trim()) return;
      try {
        await api('/api/files/write', { method: 'POST', body: { scope: state.fileScope, path: name.trim(), content: '' } });
        state.route = 'files';
        await loadFiles();
        renderAll();
        const r = await api(`/api/files/read?scope=${state.fileScope}&path=${encodeURIComponent(name.trim())}`);
        state.openFile = { path: r.path, content: r.content, truncated: r.truncated };
        renderMain();
      } catch (err) { toast(err.message); }
      return;
    }
    case 'search-hit': {
      const k = el.dataset.kind, id = el.dataset.id;
      if (k === 'conversation' || k === 'message') await openConversation(id);
      else if (k === 'memory') openSettings('persona');
      else if (k === 'space') { state.activeSpaceId = id; navigate('spaces'); }
      else if (k === 'goal') navigate('goals');
      return;
    }
    case 'mem-add': {
      const inp = $('#drawer-mem-input');
      const text = inp?.value.trim();
      if (!text) return;
      try { const r = await api('/api/memory', { method: 'POST', body: { text } }); state.memory = r.memory; renderDrawer(); } catch (err) { toast(err.message); }
      return;
    }
    case 'mem-del': {
      try { const r = await api(`/api/memory/${el.dataset.id}`, { method: 'DELETE' }); state.memory = r.memory; renderDrawer(); } catch (err) { toast(err.message); }
      return;
    }
    default:
      return;
  }
});

// 点击卡片空白 = 打开对话 / 空间
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-act]')) return;
});

// 输入事件委托
let savePromptTimer = null;
document.addEventListener('input', (e) => {
  const t = e.target;
  const bind = t.dataset?.bind;
  if (!bind) return;
  if (bind === 'chat-search') {
    state.search = t.value;
    const list = $('#panel-list');
    if (list) list.innerHTML = chatListHtml();
  } else if (bind === 'search-big') {
    onSearchInput(t.value);
  } else if (bind === 'goal-draft') {
    state.goalDraft = t.value;
  } else if (bind === 'sched-name') {
    state.schedDraft.name = t.value;
  } else if (bind === 'sched-prompt') {
    state.schedDraft.prompt = t.value;
  } else if (bind === 'sched-every') {
    state.schedDraft.everyMinutes = Number(t.value) || 60;
  } else if (bind === 'sched-at') {
    state.schedDraft.at = t.value;
  } else if (bind === 'todo-text') {
    const sp = getSpace(t.dataset.id);
    const it = sp?.data?.items?.find((x) => x.id === t.dataset.item);
    if (it) { it.text = t.value; scheduleSpaceSave(sp); }
  } else if (bind === 'note-text') {
    const sp = getSpace(t.dataset.id);
    const n = sp?.data?.notes?.find((x) => x.id === t.dataset.note);
    if (n) { n.text = t.value; scheduleSpaceSave(sp); }
  } else if (bind === 'tracker-label') {
    const sp = getSpace(t.dataset.id);
    const it = sp?.data?.items?.find((x) => x.id === t.dataset.item);
    if (it) { it.label = t.value; scheduleSpaceSave(sp); }
  } else if (bind === 'tracker-target') {
    const sp = getSpace(t.dataset.id);
    const it = sp?.data?.items?.find((x) => x.id === t.dataset.item);
    if (it) { it.target = Math.max(1, Number(t.value) || 1); scheduleSpaceSave(sp); }
  } else if (bind === 'space-name') {
    const sp = getSpace(t.dataset.id);
    if (sp) { sp.name = t.value; scheduleSpaceSave(sp); }
  } else if (bind === 'file-content') {
    if (state.openFile) state.openFile.content = t.value;
  } else if (bind === 'drawer-prompt') {
    // 人格提示词在抽屉里编辑时直接保存
    clearTimeout(savePromptTimer);
    savePromptTimer = setTimeout(async () => {
      try { const r = await api('/api/settings', { method: 'PUT', body: { systemPrompt: t.value } }); state.settings = r.settings; } catch {}
    }, 500);
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'input') {
    autoResize();
    updateSendButton();
  }
});

// keydown 委托
document.addEventListener('keydown', (e) => {
  const t = e.target;
  const bind = t.dataset?.bind;
  if (e.isComposing) return;

  if (t.id === 'input' && e.key === 'Enter') {
    const sendKey = state.settings?.sendKey || 'enter';
    if (sendKey === 'enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); sendMessage(); }
    else if (sendKey === 'ctrl-enter' && e.ctrlKey) { e.preventDefault(); sendMessage(); }
    return;
  }
  if (bind === 'goal-draft' && e.key === 'Enter') { e.preventDefault(); addGoal(); return; }
  if (bind === 'todo-new' && e.key === 'Enter') { document.querySelector(`[data-act="todo-add"][data-id="${t.dataset.id}"]`)?.click(); return; }
  if (bind === 'tracker-new' && e.key === 'Enter') { document.querySelector(`[data-act="tracker-add"][data-id="${t.dataset.id}"]`)?.click(); return; }
  if (bind === 'goal-step-new' && e.key === 'Enter') {
    const g = state.goals.find((x) => x.id === t.dataset.id);
    const text = t.value.trim();
    if (g && text) patchGoal(g.id, { steps: [...(g.steps || []), { id: uid(), text, done: false }] });
    return;
  }
  if (bind === 'drawer-mem' && e.key === 'Enter') { document.querySelector('[data-act="mem-add"]')?.click(); return; }
  if (e.key === 'Escape' && state.modalOpen) { closeModal(); return; }
  if (e.key === 'Escape' && t === $('#chat-search')) { t.value = ''; state.search = ''; const list = $('#panel-list'); if (list) list.innerHTML = chatListHtml(); return; }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); startNewConversation(); }
  if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); openSettings('general'); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); state.panelHidden = !state.panelHidden; renderPanel(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); navigate('search'); setTimeout(() => $('#search-big')?.focus(), 60); }
});

// 删除键：goal 步骤输入框清空后不处理
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'file-input') { addFiles([...t.files]); t.value = ''; return; }
  if (t.dataset && t.dataset.act === 'dsh-toggle-kernel') { toggleDshKernel(t.checked); return; }
  if (t.dataset && t.dataset.act === 'sched-toggle') { return; }
  if (t.dataset && t.dataset.bind === 'sched-mode') { state.schedDraft.mode = t.value; renderMain(); }
});

// 点击代理面板的关闭按钮
document.addEventListener('click', (e) => {
  if (e.target.closest('.drawer-close')) { state.drawerOpen = false; renderDrawer(); }
});

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
async function bootData() {
  const r = await api('/api/state');
  state.profile = r.profile;
  state.settings = r.settings;
  state.conversations = r.conversations;
  state.memory = r.memory;
  state.spaces = r.spaces || [];
  state.goals = r.goals || [];
  state.spaceTemplates = r.spaceTemplates || [];
  state.schedules = r.schedules || [];
  state.inbox = r.inbox || [];
  state.runtime = r.runtime;
  applySettingsToDOM();
}

async function init() {
  try {
    await bootData();
    renderAll();
    const last = localStorage.getItem('muse-local:lastId');
    const target = state.conversations.find((c) => c.id === last) || state.conversations[0];
    if (target) await openConversation(target.id);
    loadFeed();
    loadDsh();
    if (!state.profile.onboarded) setTimeout(openOnboarding, 250);
    setInterval(async () => {
      try {
        const r = await api('/api/inbox');
        const before = state.inbox.length;
        state.inbox = r.inbox || [];
        if (state.inbox.length > before) {
          toast('收件箱有新消息');
          if (state.route === 'tasks') renderMain();
          renderPanel();
          try {
            if ('Notification' in window && Notification.permission === 'granted') {
              const latest = state.inbox[0];
              new Notification(latest.title || 'Muse 通知', { body: (latest.text || '').slice(0, 120) });
            }
          } catch {}
        }
      } catch {}
    }, 15000);
  } catch (e) {
    document.body.insertAdjacentHTML('beforeend', `<div style="padding:20px;color:#e5484d">启动失败：${esc(e.message)}</div>`);
  }
}

init();
