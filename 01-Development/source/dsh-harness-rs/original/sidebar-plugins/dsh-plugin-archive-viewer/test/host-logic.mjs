/**
 * Host 半自测：直接拿本机真实数据（~/.dsh）跑一遍索引、解压与消息提取。
 *
 *   node test/host-logic.mjs
 *
 * 只读，不写任何索引文件；找不到归档会话时会打印提示而不是失败。
 */
import {
  resolveDshHome,
  findZstdFrames,
  decompressSessionLog,
  parseJsonLines,
  extractMessages,
  archivedIdsFromWorkspaceDoc,
  workspaceNamesFromDoc,
  indexSessionFiles,
  buildList,
  buildSessionDetail,
} from '../index.js'

let failures = 0

function check(name, condition, detail) {
  if (condition) {
    console.log('  ok   ' + name)
  } else {
    failures += 1
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' — ' + detail))
  }
}

function section(title) {
  console.log('\n' + title)
}

// ── 纯函数 ──────────────────────────────────────────────────────────────────

section('纯函数')
check('resolveDshHome 找到数据根', typeof resolveDshHome() === 'string' && resolveDshHome().length > 0, resolveDshHome())

const doc = {
  global: { archivedSessionIds: ['session-a', 'bad id with space', '../escape'] },
  tables: {
    workspaces: {
      ws1: { title: 'Downloads', path: 'C:\\Users\\11\\Downloads', sessionIds: ['session-a'] },
    },
  },
}
const ids = archivedIdsFromWorkspaceDoc(doc)
check('归档 id 过滤掉非法串', ids.length === 1 && ids[0] === 'session-a', JSON.stringify(ids))
const names = workspaceNamesFromDoc(doc)
check('Workspace 反查命中', names.get('session-a')?.title === 'Downloads')

// 多帧 zstd：两帧独立压缩，解出来必须都在。
const zlib = await import('node:zlib')
if (typeof zlib.zstdCompressSync === 'function') {
  const frame1 = zlib.zstdCompressSync(Buffer.from('{"a":1}\n'))
  const frame2 = zlib.zstdCompressSync(Buffer.from('{"b":2}\n'))
  const joined = Buffer.concat([frame1, frame2])
  check('findZstdFrames 认出两帧', findZstdFrames(joined).length === 2, String(findZstdFrames(joined).length))
  const out = decompressSessionLog(joined)
  check('多帧解压拼回两行', out.text === '{"a":1}\n{"b":2}\n', JSON.stringify(out.text))
  const parsed = parseJsonLines(out.text)
  check('逐行 JSON 解析', parsed.events.length === 2 && parsed.broken === 0)
} else {
  console.log('  skip 当前 runtime 不能压缩 zstd，跳过构造用例')
}

const events = [
  { type: 'session', createdAt: 1, cwd: 'C:\\tmp' },
  { type: 'session/title', data: { title: '标题' } },
  { type: 'user/message', time: 10, data: { content: [{ type: 'text', text: '你好' }] } },
  {
    type: 'assistant/message',
    time: 20,
    data: { message: { content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '在' }] } },
  },
  { type: 'tool/call', time: 30, data: { name: 'read', arguments: '{"path":"a"}' } },
  { type: 'job/registered' },
]
const extracted = extractMessages(events)
check('消息条数（骨架事件被丢掉）', extracted.messages.length === 3, JSON.stringify(extracted.messages.map((m) => m.role)))
check('思考内容不进正文', extracted.messages[1].text === '在', extracted.messages[1].text)
check('标题与 cwd 提取', extracted.title === '标题' && extracted.cwd === 'C:\\tmp')

// ── 真实数据 ────────────────────────────────────────────────────────────────

section('真实数据')
const home = resolveDshHome()
console.log('  home: ' + home)
const files = await indexSessionFiles(home)
check('会话日志索引非空', files.size > 0, 'size=' + files.size)

const list = await buildList(home, null)
check('归档列表可读', Array.isArray(list.sessions), 'zstd=' + list.zstd)
console.log('  归档会话数: ' + list.sessions.length + ' / 会话文件: ' + files.size)
for (const session of list.sessions.slice(0, 5)) {
  console.log(
    '   - ' +
      (session.title === '' ? '(无标题)' : session.title) +
      ' | ' +
      (session.workspaceTitle || session.cwd) +
      ' | ' +
      session.id.slice(0, 12) +
      ' | ' +
      (session.hasLog ? '有日志 ' + session.bytes + 'B' : '缺日志'),
  )
}

const withLog = list.sessions.find((session) => session.hasLog)
if (withLog === undefined) {
  console.log('  skip 没有带日志的归档会话，跳过详情用例')
} else {
  const detail = await buildSessionDetail(home, withLog.id)
  check('详情能解出消息', detail.missing === false && detail.messages.length > 0, JSON.stringify(detail.stats))
  check('详情元数据完整', typeof detail.title === 'string' && typeof detail.cwd === 'string')
  console.log('  样例: ' + withLog.id)
  console.log('  统计: ' + JSON.stringify(detail.stats))
  const tail = detail.messages.slice(-2)
  for (const message of tail) {
    console.log('   · [' + message.role + '] ' + String(message.text).replace(/\s+/g, ' ').slice(0, 90))
  }
}

const missing = await buildSessionDetail(home, 'session-does-not-exist-xyz')
check('不存在的会话返回 missing', missing.missing === true)

console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'))
process.exit(failures === 0 ? 0 : 1)
