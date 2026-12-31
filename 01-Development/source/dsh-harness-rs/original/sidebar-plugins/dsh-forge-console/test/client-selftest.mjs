// Client-half self-test: runs lib/client.js through the real module-loader shape,
// asserts the sidebar id and the main key match, and renders the panel when a
// React runtime happens to be resolvable.
//
//   node test/client-selftest.mjs
import { createRequire } from 'node:module'

const requireFromApp = createRequire('C:/Users/11/AppData/Local/Programs/DeepSeek Harness/resources/app/dsh/package.json')
let React = null
let ReactDOMServer = null
try {
  React = requireFromApp('react')
} catch {
  React = null
}
try {
  ReactDOMServer = requireFromApp('react-dom/server')
} catch {
  ReactDOMServer = null
}
console.log('react =', React ? React.version : 'unavailable', '| react-dom/server =', ReactDOMServer ? 'ok' : 'unavailable')

let captured = null
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      captured = spec
    },
  },
}

await import('../lib/client.js')
if (!captured) throw new Error('client.js never called __ModuleLoader__.load')
console.log('factory id =', captured.id)
if (captured.id !== 'dsh-forge-console') throw new Error(`factory id must equal the package name, got ${captured.id}`)

const stubReact = React || {
  version: 'stub',
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: (v) => ({ current: v }),
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
}

const impl = captured.factory((requested) => {
  if (requested === 'react') return stubReact
  throw new Error(`unexpected module request: ${requested}`)
})
console.log('exports keys =', Object.keys(impl).join(','), '| inject =', JSON.stringify(impl.inject))

const registrations = []
const injections = []
const ctx = {
  slots: {
    inject(key, callback) {
      injections.push(key)
      const effect = callback()
      return () => effect && effect()
    },
    register(options, component) {
      registrations.push({ options, component })
      return () => {}
    },
  },
  layout: { selectPanel() {} },
  effect(fn) {
    return fn
  },
}

impl.apply(ctx)
console.log('inject keys =', JSON.stringify(injections))
for (const r of registrations) {
  const o = r.options
  const which = o.name === 'main' ? 'main.key' : o.name === 'sidebar.panellist' ? 'panellist.id' : '?'
  console.log(' register', o.name, '->', which, '=', o.key || o.id, '| order =', o.order, '| label =', o.label, '| component =', typeof r.component)
}

const main = registrations.find((r) => r.options.name === 'main')
const side = registrations.find((r) => r.options.name === 'sidebar.panellist')
if (!main || !side) throw new Error('missing main or sidebar.panellist registration')
if (main.options.key !== side.options.id) throw new Error('main.key and sidebar.panellist.id differ')

// The sidebar passes { size, active } to the icon component.
const iconTree = side.component({ size: 18, active: true })
console.log('icon props accepted =', Boolean(iconTree))

if (ReactDOMServer) {
  const { renderToStaticMarkup } = ReactDOMServer
  const element = React.createElement(main.component, { ...(main.options.inject ? main.options.inject() : {}) })
  const html = renderToStaticMarkup(element)
  console.log('panel html length =', html.length)
  console.log('panel has title =', html.includes('熔炉控制台'))
  console.log('panel tabs =', ['概览', '提示词', '学习', '资产库'].every((t) => html.includes(t)))
  console.log('panel head =', html.slice(0, 240))
} else {
  console.log('panel render skipped: no React runtime resolvable from the dsh installation (the browser provides it)')
}
