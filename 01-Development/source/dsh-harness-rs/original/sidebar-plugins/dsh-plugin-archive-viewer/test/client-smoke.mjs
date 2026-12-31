/**
 * Client 半冒烟测试：不启浏览器，用最小 React/mock slot 宿主把 client.js 跑一遍。
 *
 *   node test/client-smoke.mjs
 *
 * 覆盖三件事：bundle 能被 __ModuleLoader__ 接收、apply 注册了两个槽位、
 * 两个组件在"加载中"状态下都能渲染成树而不抛错。真实数据加载靠 host-logic 测试
 * 和 /archive-viewer/api/* 的接口自检。
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bundlePath = join(here, '..', 'client.js')

let failures = 0
function check(name, condition, detail) {
  if (condition) console.log('  ok   ' + name)
  else {
    failures += 1
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' — ' + String(detail)))
  }
}

// ── 极简 React ──────────────────────────────────────────────────────────────

const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect() {},
  useCallback(fn) {
    return fn
  },
  useMemo(fn) {
    return fn()
  },
}

// ── 浏览器环境桩 ────────────────────────────────────────────────────────────

const appendedStyles = []
// Node 自带只读的 navigator，覆盖它才能让 client.js 走中文兜底字典。
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { language: 'zh-CN', clipboard: { writeText: async () => {} } },
})
globalThis.document = {
  createElement: () => {
    const node = { dataset: {}, style: {}, textContent: '', removed: false }
    node.setAttribute = () => {}
    node.remove = () => {
      node.removed = true
    }
    return node
  },
  head: {
    appendChild: (node) => {
      appendedStyles.push(node)
    },
  },
}

let captured = null
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      captured = spec
    },
  },
}

const requested = []
globalThis.fetch = async (url) => {
  requested.push(url)
  return {
    ok: true,
    status: 200,
    async json() {
      return { ok: true, data: { sessions: [], zstd: true, home: 'C:\\fake', scannedAt: Date.now() } }
    },
  }
}

// 执行 bundle（client.js 只有一条 window.__ModuleLoader__.load 调用）
const source = await readFile(bundlePath, 'utf8')
// eslint-disable-next-line no-new-func
new Function('window', 'document', 'navigator', 'fetch', source)(
  globalThis.window,
  globalThis.document,
  globalThis.navigator,
  globalThis.fetch,
)

console.log('bundle')
check('__ModuleLoader__.load 被调用', captured !== null)
check('bundle id 正确', captured?.id === 'dsh-plugin-archive-viewer', captured?.id)
check('factory 是函数', typeof captured?.factory === 'function')

const mod = captured.factory((name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
})

check('导出 inject 列表', Array.isArray(mod.inject) && mod.inject.includes('slots') && mod.inject.includes('uiWorkspace'), JSON.stringify(mod.inject))
check('导出 apply', typeof mod.apply === 'function')

// ── mock cordis ctx ────────────────────────────────────────────────────────

const registered = []
const disposers = []
const unarchived = []

const ctx = {
  effect(fn, label) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push({ label, dispose })
    return dispose
  },
  locale: {
    register: () => () => {},
    bind: () => (key) => key,
  },
  slots: {
    inject(_slot, generator) {
      const iterator = generator()
      const first = iterator.next()
      if (!first.done) iterator.next()
    },
    register(spec, component) {
      registered.push({ spec, component })
      return () => {}
    },
  },
  uiWorkspace: {
    async unarchiveSession(sessionId) {
      unarchived.push(sessionId)
    },
  },
}

console.log('\napply')
mod.apply(ctx)
check('注入了 <style>', appendedStyles.length === 1)
check('注册了两个槽位', registered.length === 2, JSON.stringify(registered.map((r) => r.spec.name)))
const panellist = registered.find((r) => r.spec.name === 'sidebar.panellist')
const main = registered.find((r) => r.spec.name === 'main')
check('panellist 带 id/order/label', panellist?.spec.id === 'archive-viewer' && typeof panellist.spec.order === 'number' && typeof panellist.spec.label === 'function')
check('panellist label 可取值', typeof panellist?.spec.label() === 'string')
check('main 用同一个 key', main?.spec.key === 'archive-viewer')

console.log('\nrender')
const iconTree = panellist.component({ size: 18, active: false })
// 槽位组件返回的是 <ArchiveIcon size/>，mock createElement 不展开函数组件，手动落一层。
const iconNode = typeof iconTree?.type === 'function' ? iconTree.type(iconTree.props) : iconTree
check('图标渲染出 svg', iconNode?.type === 'svg' && iconNode.props.width === 18, iconNode?.type)

const injected = main.spec.inject()
check('main 注入了 unarchiveSession', typeof injected.unarchiveSession === 'function')

const panelTree = main.component({ ...injected, t: undefined })
check('面板渲染出根节点', panelTree?.props?.className === 'av-root', panelTree?.props?.className)
const header = panelTree.children[0]
check('面板有标题栏', header?.props?.className === 'av-head')
// 第一帧是 loading：列表区应该出现加载文案，不应该是空的。
const body = panelTree.children.find((child) => child?.props?.className === 'av-body')
check('面板有主体两栏', body !== undefined)
const listPane = body?.children?.[0]
check('左栏有搜索框', listPane?.children?.[0]?.props?.className === 'av-search')

// 触发一次恢复，验证写到 uiWorkspace 而不是别处
await injected.unarchiveSession('session-x')
check('恢复走 uiWorkspace', unarchived[0] === 'session-x', JSON.stringify(unarchived))

console.log('\n' + (failures === 0 ? '全部通过' : failures + ' 项失败'))
process.exit(failures === 0 ? 0 : 1)
