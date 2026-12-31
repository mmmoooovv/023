/**
 * 归档对话查看器 · Host 半。
 *
 * DSH 的「归档」是一次软隐藏：会话从侧栏消失，但日志与索引都还在。侧栏只在
 * 「显示归档」过滤器打开时才列它们，而且归档行点开会被拒绝（archivedNotOpenable），
 * 所以归档之后实际上没有地方能读回内容。
 *
 * 这个插件补上那一块：在 loopback web 服务器上挂 /archive-viewer/api/*，直接读
 *   - <home>/storages/workspace.json               归档会话 id 集合 + Workspace 归属
 *   - <home>/storages/session_projcache/sessions/*  标题、cwd、首条输入、token 统计
 *   - <home>/sessions/<bucket>/<id>/session.v*.jsonl.zstd   会话正文（多帧 zstd）
 * 把「归档了哪些对话、每个对话里说过什么」原样交给 Client 半渲染。
 *
 * 为什么放在 Host：浏览器端拿不到磁盘上的归档索引，也解不了 zstd；会话正文里
 * 还有工具调用参数，只有 Host 侧的 node:zlib 能读。写操作（恢复归档）不在这里
 * 做——Client 半直接调官方的 ctx.uiWorkspace.unarchiveSession，避免自己改
 * workspace.json 把 registry 的内存状态改脏。
 *
 * 零第三方依赖：本地插件经 link 装进 profile 后裸包名解析不到 profile 的依赖树，
 * 所以这里只用 node: 内置模块和宿主注入的 ctx.webServer。
 */

import { readFile, readdir, stat, rename, rm, writeFile, mkdir, appendFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import * as zlib from 'node:zlib'

const ROUTE_PREFIX = '/archive-viewer'
const ROUTE_LIST = '/archive-viewer/api/list'
const ROUTE_SESSION = '/archive-viewer/api/session'
const ROUTE_STATE = '/archive-viewer/api/state'
const ROUTE_DIAG = '/archive-viewer/api/diag'
const ROUTE_DELETE = '/archive-viewer/api/delete'

/** 会话 id 只允许 url-safe 片段，避免拿路径穿越去读别的文件。 */
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** 单次详情返回的消息条数与字符上限，防止把 2 MB 的会话整段塞进浏览器。 */
const MAX_MESSAGES = 600
const MAX_MESSAGE_CHARS = 20_000
const MAX_TOOL_CHARS = 1_200
const MAX_ATTACHMENT_CHARS = 4_000

/** 列表缓存：归档页刷新很频繁，而磁盘索引变化很慢。 */
const LIST_CACHE_MS = 4_000

/** zstd 帧魔数 28 B5 2F FD。会话日志是 append-only 的多帧拼接，必须逐帧解。 */
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd]

// ── 小工具 ──────────────────────────────────────────────────────────────────

function zstdAvailable() {
  return typeof zlib.zstdDecompressSync === 'function'
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function fail(res, status, message, extra) {
  sendJson(res, status, { ok: false, error: { message, ...(extra || {}) } })
}

/** 读 JSON，缺失/坏文件都当成 null，不让一个坏索引毁掉整个列表。 */
async function readJsonSafe(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

async function statSafe(path) {
  try {
    return await stat(path)
  } catch {
    return null
  }
}

async function readdirSafe(path) {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch {
    return []
  }
}

function expandHome(input) {
  if (typeof input !== 'string') return ''
  const trimmed = input.trim()
  if (trimmed === '') return ''
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return trimmed
}

/**
 * 解析 DSH 数据根。
 *
 * 顺序刻意和 @deepseek-ai/dsh-home-paths 一致（显式配置 → $DSH_HOME → ~/.dsh），
 * 但本插件拿不到那个包（裸包名在 profile 里解析不到），所以额外加一条最可靠的
 * 线索：自己就装在 <home>/plugins/<name>/ 下面，从插件路径向上找 `plugins` 的父目录。
 */
export function resolveDshHome(env = process.env) {
  const explicit = expandHome(env.DSH_HOME)
  if (explicit !== '' && existsSync(join(explicit, 'sessions'))) return explicit

  try {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (let depth = 0; depth < 8; depth += 1) {
      if (basename(dir).toLowerCase() === 'plugins') {
        const candidate = dirname(dir)
        if (existsSync(join(candidate, 'sessions')) || existsSync(join(candidate, 'profiles'))) {
          return candidate
        }
      }
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch {
    /* import.meta.url 拿不到就走下面的兜底 */
  }

  for (const name of ['.dsh', '.dsh-beta']) {
    const candidate = join(homedir(), name)
    if (existsSync(join(candidate, 'sessions')) || existsSync(join(candidate, 'storages'))) {
      return candidate
    }
  }
  return join(homedir(), '.dsh')
}

// ── zstd 多帧解压 ────────────────────────────────────────────────────────────

/** 找出 buffer 里所有 zstd 帧的起始偏移。 */
export function findZstdFrames(buffer) {
  const offsets = []
  const limit = buffer.length - 3
  for (let i = 0; i < limit; i += 1) {
    if (
      buffer[i] === ZSTD_MAGIC[0] &&
      buffer[i + 1] === ZSTD_MAGIC[1] &&
      buffer[i + 2] === ZSTD_MAGIC[2] &&
      buffer[i + 3] === ZSTD_MAGIC[3]
    ) {
      offsets.push(i)
      i += 3
    }
  }
  return offsets
}

/**
 * 解压 append-only 的 zstd 日志。
 *
 * 会话日志每次落盘追加一帧，所以整份文件是一串独立帧；只调一次
 * zstdDecompressSync 只会拿到第一帧（正好是那行 session 头），必须按魔数切开
 * 逐帧解。坏帧跳过而不中断——归档会话里丢掉半条消息，也比整页空白好。
 */
export function decompressSessionLog(buffer) {
  const frames = findZstdFrames(buffer)
  if (frames.length === 0) return { text: '', frames: 0, broken: 0 }
  const chunks = []
  let broken = 0
  for (let index = 0; index < frames.length; index += 1) {
    const start = frames[index]
    const end = index + 1 < frames.length ? frames[index + 1] : buffer.length
    try {
      chunks.push(zlib.zstdDecompressSync(buffer.subarray(start, end)).toString('utf8'))
    } catch {
      broken += 1
    }
  }
  return { text: chunks.join(''), frames: frames.length, broken }
}

/** 逐行 JSON，坏行丢掉（日志尾部可能被截断）。 */
export function parseJsonLines(text) {
  const events = []
  let broken = 0
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      events.push(JSON.parse(trimmed))
    } catch {
      broken += 1
    }
  }
  return { events, broken }
}

// ── 会话事件 → 可读消息 ──────────────────────────────────────────────────────

function textFromContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    // 图片/附件只保留一个可读占位，正文留在 Host 上不往浏览器搬。
    else if (block.type === 'image') parts.push('[图片]')
    else if (block.type === 'file' || block.type === 'document') {
      const name = typeof block.name === 'string' ? block.name : typeof block.filename === 'string' ? block.filename : ''
      parts.push(name === '' ? '[文件]' : '[文件 ' + name + ']')
    }
  }
  return parts.join('\n').trim()
}

function clip(text, max) {
  if (text.length <= max) return text
  return text.slice(0, max) + '\n…（已截断，原长 ' + text.length + ' 字符）'
}

function firstLine(text, max) {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= max ? line : line.slice(0, max) + '…'
}

/**
 * 把 v4 事件流压成「用户 / 助手 / 工具」三色消息。
 *
 * 有意只看这几种：step/*、job/*、request/* 是运行时骨架，读归档的人不需要；
 * assistant/message 里的 reasoning 属于思考过程，混进正文会盖掉真正的回答。
 */
export function extractMessages(events, options = {}) {
  const maxMessages = options.maxMessages ?? MAX_MESSAGES
  const messages = []
  let title = ''
  let truncated = false
  let createdAt = null
  let cwd = ''

  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    const time = typeof event.time === 'number' ? event.time : null
    switch (event.type) {
      case 'session': {
        if (typeof event.createdAt === 'number') createdAt = event.createdAt
        if (typeof event.cwd === 'string') cwd = event.cwd
        break
      }
      case 'session/title': {
        if (typeof event.data?.title === 'string') title = event.data.title
        break
      }
      case 'user/message': {
        const text = textFromContent(event.data?.content)
        if (text === '') break
        messages.push({ role: 'user', text: clip(text, MAX_MESSAGE_CHARS), at: time })
        break
      }
      case 'assistant/message': {
        const text = textFromContent(event.data?.message?.content)
        if (text === '') break
        messages.push({ role: 'assistant', text: clip(text, MAX_MESSAGE_CHARS), at: time })
        break
      }
      case 'tool/call': {
        const name = typeof event.data?.name === 'string' ? event.data.name : 'tool'
        let args = ''
        const raw = event.data?.arguments
        if (typeof raw === 'string') args = raw
        else if (raw !== undefined) {
          try {
            args = JSON.stringify(raw)
          } catch {
            args = String(raw)
          }
        }
        messages.push({
          role: 'tool',
          name,
          text: clip(args, MAX_TOOL_CHARS),
          at: time,
        })
        break
      }
      case 'system/message': {
        const text = textFromContent(event.data?.content)
        if (text === '') break
        messages.push({ role: 'system', text: clip(text, MAX_ATTACHMENT_CHARS), at: time })
        break
      }
      default:
        break
    }
    if (messages.length >= maxMessages) {
      truncated = true
      break
    }
  }

  return { messages, title, createdAt, cwd, truncated }
}

// ── 磁盘索引 ────────────────────────────────────────────────────────────────

/** archivedSessionIds：先用 registry 的活状态，落盘索引只当兜底。 */
export function archivedIdsFromWorkspaceDoc(doc) {
  const ids = doc?.global?.archivedSessionIds
  if (!Array.isArray(ids)) return []
  return ids.filter((id) => typeof id === 'string' && SESSION_ID_PATTERN.test(id))
}

/** 会话 id → Workspace 展示名（Workspaces table 里 sessionIds 反查）。 */
export function workspaceNamesFromDoc(doc) {
  const map = new Map()
  const table = doc?.tables?.workspaces
  if (table === null || typeof table !== 'object') return map
  for (const [workspaceId, record] of Object.entries(table)) {
    if (record === null || typeof record !== 'object') continue
    const title =
      typeof record.title === 'string' && record.title.trim() !== ''
        ? record.title.trim()
        : typeof record.path === 'string'
          ? basename(record.path) || workspaceId
          : workspaceId
    const sessionIds = Array.isArray(record.sessionIds) ? record.sessionIds : []
    for (const sessionId of sessionIds) {
      if (typeof sessionId === 'string' && !map.has(sessionId)) {
        map.set(sessionId, { workspaceId, title, path: typeof record.path === 'string' ? record.path : '' })
      }
    }
  }
  return map
}

/**
 * 读 projection 缓存：标题、cwd、首条输入、token。
 *
 * 这是列表页的主要元数据来源——它已经是解好的 JSON，不必为每一行去解压上百 KB 的
 * zstd 日志。缓存缺项时列表仍然能用，只是少了标题。
 */
export async function readProjection(home, sessionId) {
  const doc = await readJsonSafe(join(home, 'storages', 'session_projcache', 'sessions', sessionId + '.json'))
  if (doc === null) return null
  const identity = doc?.record?.identity
  const rows = doc?.record?.rows
  const title = typeof rows?.title?.val === 'string' ? rows.title.val : ''
  const firstInput = typeof rows?.titleInput?.val?.first?.text === 'string' ? rows.titleInput.val.first.text : ''
  const totals = rows?.tokenUsage?.val?.totals
  return {
    title,
    firstInput,
    cwd: typeof identity?.cwd === 'string' ? identity.cwd : '',
    createdAt: typeof identity?.createdAt === 'number' ? identity.createdAt : null,
    tokens:
      totals === null || typeof totals !== 'object'
        ? null
        : {
            input: Number(totals.uncachedInputTokens) || 0,
            output: Number(totals.outputTokens) || 0,
            cacheRead: Number(totals.cacheReadTokens) || 0,
          },
  }
}

/**
 * projection 缓存丢了（比如会话被清理过）时的兜底：直接从日志首段抓标题。
 * 结果进内存 Map，列表刷新不会反复解压同一个会话。
 */
const projectionFallback = new Map()

async function projectionOrFallback(home, sessionId, file) {
  const cached = await readProjection(home, sessionId)
  if (cached !== null) return cached
  if (projectionFallback.has(sessionId)) return projectionFallback.get(sessionId)
  if (file === undefined) return null
  try {
    const buf = await readFile(file.path)
    const { text } = decompressSessionLog(buf)
    const extracted = extractMessages(parseJsonLines(text).events, { maxMessages: 30 })
    const firstUser = extracted.messages.find((message) => message.role === 'user')
    const value = {
      title: extracted.title,
      firstInput: firstUser === undefined ? '' : firstUser.text,
      cwd: extracted.cwd,
      createdAt: extracted.createdAt,
      tokens: null,
    }
    projectionFallback.set(sessionId, value)
    return value
  } catch {
    return null
  }
}

/**
 * 会话 id → 日志文件绝对路径。
 *
 * 目录名就是 session id，但外层 bucket 名是按 cwd 编码出来的，不同 profile 之间
 * 还会变，所以不猜编码，直接扫一层 buckets。30 个会话的量级下这比维护编码规则稳。
 */
export async function indexSessionFiles(home) {
  const map = new Map()
  const root = join(home, 'sessions')
  for (const bucket of await readdirSafe(root)) {
    if (!bucket.isDirectory()) continue
    const bucketPath = join(root, bucket.name)
    for (const entry of await readdirSafe(bucketPath)) {
      if (!entry.isDirectory()) continue
      if (!SESSION_ID_PATTERN.test(entry.name)) continue
      const sessionDir = join(bucketPath, entry.name)
      const files = await readdirSafe(sessionDir)
      const log = files.find(
        (file) => file.isFile() && file.name.startsWith('session.') && file.name.endsWith('.jsonl.zstd'),
      )
      if (log === undefined) continue
      map.set(entry.name, { path: join(sessionDir, log.name), bucket: bucket.name })
    }
  }
  return map
}

// ── 组装列表 ────────────────────────────────────────────────────────────────

async function loadArchiveIndex(home, ctx) {
  const workspaceDoc = await readJsonSafe(join(home, 'storages', 'workspace.json'))
  const fromDoc = archivedIdsFromWorkspaceDoc(workspaceDoc)
  const workspaceNames = workspaceNamesFromDoc(workspaceDoc)

  // registry 是当前进程里的权威状态：刚归档还没落盘时会话只在这里。
  const fromRegistry = []
  try {
    const ids = ctx?.workspaceRegistry?.archivedSessionIds
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (typeof id === 'string' && SESSION_ID_PATTERN.test(id)) fromRegistry.push(id)
      }
    }
  } catch {
    /* registry 未就绪时退回文件索引 */
  }

  const merged = []
  const seen = new Set()
  for (const id of [...fromRegistry, ...fromDoc]) {
    if (seen.has(id)) continue
    seen.add(id)
    merged.push(id)
  }
  return { ids: merged, workspaceNames, docFound: workspaceDoc !== null }
}

export async function buildList(home, ctx) {
  const { ids, workspaceNames, docFound } = await loadArchiveIndex(home, ctx)
  const files = await indexSessionFiles(home)

  const sessions = []
  for (const sessionId of ids) {
    const file = files.get(sessionId)
    const fileStat = file === undefined ? null : await statSafe(file.path)
    const projection = await projectionOrFallback(home, sessionId, file)
    // 索引里有、磁盘上没有的重建残留不要渲染成空行。
    if (projection === null && fileStat === null) continue
    const workspace = workspaceNames.get(sessionId) ?? null
    const cwd = projection?.cwd ?? ''
    sessions.push({
      id: sessionId,
      title: projection?.title ?? '',
      firstInput: projection?.firstInput ?? '',
      cwd,
      workspaceTitle: workspace?.title ?? (cwd === '' ? '' : basename(cwd)),
      workspacePath: workspace?.path ?? cwd,
      createdAt: projection?.createdAt ?? null,
      updatedAt: fileStat === null ? null : fileStat.mtimeMs,
      bytes: fileStat === null ? 0 : fileStat.size,
      tokens: projection?.tokens ?? null,
      bucket: file?.bucket ?? '',
      hasLog: fileStat !== null,
    })
  }

  sessions.sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))

  return {
    sessions,
    docFound,
    zstd: zstdAvailable(),
    home,
    scannedAt: Date.now(),
  }
}

export async function buildSessionDetail(home, sessionId) {
  const files = await indexSessionFiles(home)
  const file = files.get(sessionId)
  if (file === undefined) {
    return { sessionId, missing: true, messages: [], title: '', cwd: '', stats: null }
  }
  const buffer = await readFile(file.path)
  const { text, frames, broken } = decompressSessionLog(buffer)
  const parsed = parseJsonLines(text)
  const extracted = extractMessages(parsed.events)
  const projection = await readProjection(home, sessionId)
  return {
    sessionId,
    missing: false,
    path: file.path,
    title: extracted.title !== '' ? extracted.title : (projection?.title ?? ''),
    cwd: extracted.cwd !== '' ? extracted.cwd : (projection?.cwd ?? ''),
    createdAt: extracted.createdAt ?? projection?.createdAt ?? null,
    messages: extracted.messages,
    truncated: extracted.truncated,
    stats: {
      bytes: buffer.length,
      frames,
      brokenFrames: broken,
      brokenLines: parsed.broken,
      events: parsed.events.length,
      messages: extracted.messages.length,
    },
  }
}

// ── 删除 ────────────────────────────────────────────────────────────────────

/** 读完整个请求体（上限 8 KB；删除请求只带一个 id）。 */
async function readBody(req, limit = 8192) {
  return await new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 先写临时文件再 rename：别让半截 JSON 毁掉 workspace 索引。 */
async function writeJsonAtomic(path, value) {
  const tmp = path + '.av-tmp-' + process.pid
  await writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
  await rename(tmp, path)
}

/**
 * 删除一个「已归档」会话。
 *
 * 只认归档集合里的 id —— 活跃会话一律拒绝，避免手滑删掉正在用的对话。
 * 会话目录整体 rename 进 <home>/trash/archive-viewer/：同盘瞬时完成、不额外占空间，
 * 真需要还能捞回来。索引 id、workspace 归属、projection 缓存一并清掉。
 */
export async function deleteArchivedSession(home, ctx, sessionId) {
  if (!SESSION_ID_PATTERN.test(sessionId)) throw new Error('会话 id 不合法')
  const index = await loadArchiveIndex(home, ctx)
  if (!index.ids.includes(sessionId)) throw new Error('该会话不在归档列表里，已拒绝删除')

  const files = await indexSessionFiles(home)
  const file = files.get(sessionId)
  const sessionDir = file === undefined ? '' : dirname(file.path)
  const trashRoot = join(home, 'trash', 'archive-viewer')
  let trashedTo = ''
  let removedLog = false

  if (sessionDir !== '' && existsSync(sessionDir)) {
    await mkdir(trashRoot, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    trashedTo = join(trashRoot, stamp + '-' + sessionId)
    await rename(sessionDir, trashedTo)
    removedLog = true
  }

  await rm(join(home, 'storages', 'session_projcache', 'sessions', sessionId + '.json'), { force: true })

  const wsPath = join(home, 'storages', 'workspace.json')
  const doc = await readJsonSafe(wsPath)
  if (doc !== null) {
    let touched = false
    if (doc.global !== null && typeof doc.global === 'object' && Array.isArray(doc.global.archivedSessionIds)) {
      const next = doc.global.archivedSessionIds.filter((id) => id !== sessionId)
      if (next.length !== doc.global.archivedSessionIds.length) {
        doc.global.archivedSessionIds = next
        touched = true
      }
    }
    const table = doc?.tables?.workspaces
    if (table !== null && typeof table === 'object') {
      for (const record of Object.values(table)) {
        if (record === null || typeof record !== 'object' || !Array.isArray(record.sessionIds)) continue
        const next = record.sessionIds.filter((id) => id !== sessionId)
        if (next.length !== record.sessionIds.length) {
          record.sessionIds = next
          touched = true
        }
      }
    }
    if (touched) await writeJsonAtomic(wsPath, doc)
  }

  // 进程内 registry 也摘掉，否则列表会从内存里把它读回来。
  try {
    const ids = ctx?.workspaceRegistry?.archivedSessionIds
    if (Array.isArray(ids)) {
      const at = ids.indexOf(sessionId)
      if (at >= 0) ids.splice(at, 1)
    }
  } catch {
    /* registry 不是可写数组时忽略：磁盘已经清干净 */
  }

  return { sessionId, trashedTo, removedLog }
}

// ── 路由 ────────────────────────────────────────────────────────────────────

/**
 * 安装体检：Host 半能跑起来不代表 Client 半进了组合（两者由不同的 loader 装配）。
 * 面板没出现时，先打这个路由分辨「装漏了」和「前端脚本报错」。
 */
export async function buildDiag(home) {
  const selfDir = dirname(fileURLToPath(import.meta.url))
  let name = 'dsh-plugin-archive-viewer'
  let bundlePatch = ''
  let clientDecl = null
  let clientFile = null
  try {
    const pkg = JSON.parse(await readFile(join(selfDir, 'package.json'), 'utf8'))
    name = pkg.name ?? name
    bundlePatch = pkg.dsh?.bundle?.patch ?? ''
    clientDecl = pkg.dsh?.client ?? null
  } catch {
    /* 包清单坏了也要能返回体检结果 */
  }
  const clientStat = await statSafe(join(selfDir, 'client.js'))
  clientFile = clientStat === null ? null : { bytes: clientStat.size, mtimeMs: clientStat.mtimeMs }

  const profiles = []
  const profilesDir = join(home, 'profiles')
  for (const entry of await readdirSafe(profilesDir)) {
    if (!entry.isDirectory()) continue
    const manifest = await readJsonSafe(join(profilesDir, entry.name, 'package.json'))
    if (manifest === null) continue
    const bundles = Array.isArray(manifest.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
    const deps = manifest.dependencies ?? {}
    profiles.push({
      profile: entry.name,
      registered: bundles.includes(name),
      linked: Object.hasOwn(deps, name),
      dependencySpec: typeof deps[name] === 'string' ? deps[name] : null,
      linkExists: existsSync(join(profilesDir, entry.name, 'node_modules', name)),
    })
  }

  return { name, selfDir, bundlePatch, clientDecl, clientFile, profiles, zstd: zstdAvailable(), home }
}

function createRoutes(ctx, state) {
  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname.replace(/\/+$/, '') || ROUTE_PREFIX
    const home = state.home ?? resolveDshHome()
    state.home = home

    try {
      if (req.method === 'GET' && (pathname === ROUTE_PREFIX || pathname === ROUTE_PREFIX + '/api')) {
        sendJson(res, 200, {
          ok: true,
          data: {
            plugin: 'archive-viewer',
            routes: [ROUTE_LIST, ROUTE_SESSION, ROUTE_STATE, ROUTE_DIAG, ROUTE_DELETE],
            zstd: zstdAvailable(),
          },
        })
        return
      }

      if (req.method === 'GET' && pathname === ROUTE_DIAG) {
        sendJson(res, 200, { ok: true, data: await buildDiag(home) })
        return
      }

      if (req.method === 'GET' && pathname === ROUTE_STATE) {
        sendJson(res, 200, {
          ok: true,
          data: { zstd: zstdAvailable(), home, cached: state.cache !== null },
        })
        return
      }

      if (req.method === 'GET' && pathname === ROUTE_LIST) {
        const now = Date.now()
        const fresh = state.cache !== null && now - state.cache.at < LIST_CACHE_MS
        if (!fresh || url.searchParams.get('refresh') === '1') {
          state.cache = { at: now, data: await buildList(home, ctx) }
        }
        sendJson(res, 200, { ok: true, data: state.cache.data })
        return
      }

      if (req.method === 'GET' && pathname === ROUTE_SESSION) {
        const sessionId = url.searchParams.get('id') ?? ''
        if (!SESSION_ID_PATTERN.test(sessionId)) {
          fail(res, 400, '会话 id 不合法')
          return
        }
        const data = await buildSessionDetail(home, sessionId)
        sendJson(res, 200, { ok: true, data })
        return
      }

      if (req.method === 'POST' && pathname === ROUTE_DELETE) {
        let body = ''
        try {
          body = await readBody(req)
        } catch (error) {
          fail(res, 413, error instanceof Error ? error.message : String(error))
          return
        }
        let payload = null
        try {
          payload = JSON.parse(body === '' ? '{}' : body)
        } catch {
          fail(res, 400, '请求体不是合法 JSON')
          return
        }
        const sessionId = typeof payload?.id === 'string' ? payload.id : ''
        if (!SESSION_ID_PATTERN.test(sessionId)) {
          fail(res, 400, '会话 id 不合法')
          return
        }
        // 3 秒内只允许删一个：防止某处意外连环调用把整页归档一次清空。
        const now = Date.now()
        if (typeof state.lastDeleteAt === 'number' && now - state.lastDeleteAt < 3000) {
          fail(res, 429, '删除过于频繁，请稍后再试')
          return
        }
        state.lastDeleteAt = now
        try {
          await appendFile(
            join(home, 'logs', 'archive-delete.log'),
            `${new Date().toISOString()} id=${sessionId} ua=${req.headers['user-agent'] ?? ''} origin=${req.headers.origin ?? ''} ref=${req.headers.referer ?? ''}\n`,
            'utf8',
          )
        } catch {
          /* 日志失败不影响删除 */
        }
        const data = await deleteArchivedSession(home, ctx, sessionId).catch((error) => {
          fail(res, 400, error instanceof Error ? error.message : String(error))
          return null
        })
        if (data === null) return
        state.cache = null
        sendJson(res, 200, { ok: true, data })
        return
      }

      fail(res, 404, '未知路由 ' + pathname)
    } catch (error) {
      fail(res, 500, error instanceof Error ? error.message : String(error))
    }
  }
}

function mountRoutes(owner, webServer, state) {
  let unregister = null
  try {
    unregister = webServer.register({
      name: 'archive-viewer',
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: createRoutes(owner, state),
    })
  } catch (error) {
    owner.logger?.warn?.('[archive-viewer] 路由挂载失败：' + String(error?.message || error))
    return () => {}
  }
  const dispose = () => {
    try {
      if (typeof unregister === 'function') unregister()
    } catch (error) {
      owner.logger?.warn?.('[archive-viewer] 路由卸载失败：' + String(error?.message || error))
    }
  }
  const effect = owner.effect || owner.ctx?.effect
  if (typeof effect === 'function') effect(() => dispose)
  owner.logger?.info?.('[archive-viewer] routes mounted at ' + ROUTE_PREFIX)
  return dispose
}

export const name = 'archive-viewer'

export function apply(ctx, config = {}) {
  const state = { home: typeof config.home === 'string' && config.home.trim() !== '' ? expandHome(config.home) : null, cache: null }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (scope) => {
      mountRoutes(scope, scope.webServer, state)
    })
    return
  }
  const webServer = ctx.webServer
  if (!webServer || typeof webServer.register !== 'function') {
    ctx.logger?.warn?.('[archive-viewer] 当前组合没有 webServer，归档路由不会挂载')
    return
  }
  mountRoutes(ctx, webServer, state)
}
