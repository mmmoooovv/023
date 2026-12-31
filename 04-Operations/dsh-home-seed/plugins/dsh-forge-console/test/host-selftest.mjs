// Host-half self-test: exercises the real data bridge (reads the live
// ~/.dsh/dsh-forge state, dynamically imports dsh-forge's own modules).
//
//   node test/host-selftest.mjs
import { snapshot, composePreview, forgeRoot, dshHome, profileDir } from '../lib/forge-bridge.js'

const t0 = Date.now()
console.log('dshHome    =', dshHome())
console.log('profileDir =', profileDir())
console.log('forgeRoot  =', forgeRoot({ forgeRoot: 'auto' }))

const snap = await snapshot({ forgeRoot: 'auto' })
console.log('\nsnapshot keys:', Object.keys(snap).join(', '))
console.log('forge.present =', snap.forge.present, '| versionHint =', snap.forge.versionHint)
console.log('config =', JSON.stringify({ mode: snap.config.mode, persona: snap.config.persona, budget: snap.config.budget, fileExists: snap.config.__exists }))
console.log('champion =', snap.champion && JSON.stringify({ v: snap.champion.version, score: snap.champion.score, chars: snap.champion.chars, tokens: snap.champion.tokens, ops: snap.champion.ops }))
console.log('stats =', JSON.stringify(snap.stats).slice(0, 200))
console.log('doctor.ok =', snap.doctor.ok, '| checks =', (snap.doctor.checks || []).length)
for (const c of snap.doctor.checks || []) console.log('   ', c.ok ? 'OK ' : 'NG ', c.name, '--', String(c.detail).slice(0, 90))
console.log('wire =', JSON.stringify({ rules: snap.wire.ruleCount, probe: snap.wire.probe }).slice(0, 240))
console.log('outcomes =', JSON.stringify({ turns: snap.outcomes.turns, refused: snap.outcomes.refused, learns: snap.outcomes.learns, domains: snap.outcomes.byDomain }))
console.log('history =', snap.history.length, JSON.stringify(snap.history.slice(0, 3)))
console.log('bank =', JSON.stringify({ available: snap.bank.available, seeds: snap.bank.seeds && snap.bank.seeds.count, core: snap.bank.core && snap.bank.core.chars, groups: (snap.bank.groups || []).map((g) => `${g.name}:${g.count}`), total: snap.bank.totalChars }))
console.log('promptInject =', JSON.stringify(snap.promptInject))

const preview = await composePreview({ forgeRoot: 'auto' })
console.log('\npreview =', JSON.stringify({ ok: preview.ok, source: preview.source, chars: preview.chars, tokens: preview.tokens, hasMark: preview.hasMark, meta: preview.meta }))
console.log('preview head:', String(preview.text || '').slice(0, 160).replace(/\n/g, ' / '))
console.log('\nelapsed ms =', Date.now() - t0)
