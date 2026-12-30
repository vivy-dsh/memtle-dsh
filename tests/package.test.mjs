import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { writeFileSync } from 'node:fs'
import { localStorageKey } from '../_shared/local-storage.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openMemory } from 'dsh-memtle'
import { bindDiva } from 'dsh-memtle/diva'

test('all package entry points load without a DIVA installation', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  for (const key of Object.keys(pkg.exports)) {
    if (key !== './client') await import(pkg.name + key.slice(1))
  }
  assert.equal((await import('dsh-memtle/standalone')).openMemory, openMemory)
  await assert.rejects(import('dsh-memtle/wiki'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
})

test('standalone storage reopens and rejects a public DIVA binding', async () => {
  const home = mkdtempSync(join(tmpdir(), 'memtle-test-'))
  const m = await openMemory({ home })
  try {
    assert.throws(() => bindDiva(m, () => ({ owner: true, channel: 'qq', role: 'main' })), /Private binding/)
    await m.observe({ id: 'item1', text: '车次为 KT-31。', at: '2026-02-01' })
  } finally { m.close() }
  const reopened = await openMemory({ home })
  try {
    assert.equal((await reopened.recall({ entry: 'item1' })).evidence[0].text, '车次为 KT-31。')
  } finally { reopened.close() }
})

test('one memory panel opens on short-term and keeps the turn tail', () => {
  const modules = []
  const slots = []
  let Panel
  const window = { __ModuleLoader__: { load: m => modules.push(m) } }
  runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  assert.deepEqual(modules.map(m => m.id), ['dsh-memtle'])
  const plugin = modules[0].factory(id => {
    assert.equal(id, 'react')
    return {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useRef: current => ({ current }), useState: v => [typeof v === 'function' ? v() : v, () => {}],
      useMemo: fn => fn(), useCallback: fn => fn, useEffect: () => {},
    }
  })
  plugin.apply({ slots: {
    inject: (_, register) => register(),
    register(slot, component) {
      if (slot.name === 'main') Panel = component
      slots.push(slot.key ?? slot.id)
    },
  } })
  assert.deepEqual(slots.sort(), ['actmem-card', 'memory', 'memory'])
  const tabs = []
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node || typeof node !== 'object') return
    if (node.props?.role === 'tab') tabs.push([node.children.flat().find(t => typeof t === 'string'), node.props['aria-selected']])
    if (typeof node.type === 'function') visit(node.type(node.props ?? {}))
    else visit(node.children)
  }
  visit(Panel({}))
  assert.deepEqual(tabs, [['短期记忆', true], ['长期记忆', false]])
})

test('a clean home needs no user identity, survives restart and never switches stores', () => {
  const home = () => mkdtempSync(join(tmpdir(), 'memtle-home-'))
  const a = home(), b = home()
  const key = localStorageKey(a, {})
  assert.equal(localStorageKey(a, {}), key)
  assert.notEqual(localStorageKey(b, {}), key)
  assert.throws(() => localStorageKey(a, { DSH_SUBJECT_ID: localStorageKey(b, {}) }), /mismatch/)
  assert.throws(() => localStorageKey(a, { DIVA_SUBJECT_RUNTIME: '1' }), /managed/)
  writeFileSync(join(a, 'memtle/storage-key'), 'broken')
  assert.throws(() => localStorageKey(a, {}), /mismatch/)
})

test('unified panel reopens an unavailable archive before reloading status', async () => {
  const factory = runInNewContext(readFileSync(new URL('../memory/src/management.js', import.meta.url), 'utf8') + '\ncreateManagement')
  const calls = [], state = [], effects = []
  let cursor = 0
  const render = factory({
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const i = cursor++
      if (!(i in state)) state[i] = initial
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value }]
    },
    useEffect: fn => effects.push(fn), useRef: current => ({ current }), useCallback: fn => fn,
  }, { request: async (path, body) => {
    calls.push([path, body ? 'POST' : 'GET'])
    return { snapshot: { state: calls.length === 1 ? 'degraded' : 'ready' } }
  } }, '')
  const tree = () => { cursor = 0; return render({ refresh() {} }) }
  function reopen(node) {
    if (node?.type === 'button' && node.children.includes('重新打开数据层')) return node
    return node?.children?.map(reopen).find(Boolean)
  }
  tree()
  effects[0]()
  await new Promise(resolve => setImmediate(resolve))
  const action = reopen(tree())
  assert(action, 'missing recovery action')
  await action.props.onClick()
  assert.deepEqual(calls, [['/status', 'GET'], ['/retry', 'POST'], ['/status', 'GET']])
  assert.equal(reopen(tree()), undefined)
})

test('standalone manual actions count only net new pins, including merged cards', async t => {
  const { createMemoryService } = await import('../memory/src/service.mjs')
  const home = mkdtempSync(join(tmpdir(), 'memtle-quota-'))
  const m = createMemoryService({ stateDir: join(home, 'memory'), enforcePinQuota: true, subject: () => localStorageKey(home, {}) })
  t.after(() => m.dispose())
  for (const text of ['山川', '灯塔', '潮汐', '港口', '风向', '日期', '航线']) await m.action('add', { text, scope: 'local' })
  const ids = (await m.snapshot()).records.map(r => r.id)
  assert.equal(ids.length, 7)
  for (const id of ids.slice(0, 5)) await m.action('pin', { id })
  await assert.rejects(m.action('merge-memories', { ids: ids.slice(5), pinned: true }), { code: 'PIN_QUOTA_EXCEEDED' })
  await assert.rejects(m.action('pin', { id: ids[5] }), { code: 'PIN_QUOTA_EXCEEDED' })
  assert((await m.action('merge-memories', { ids: ids.slice(4), pinned: true })).ok)
  assert.equal((await m.snapshot()).records.filter(r => r.pinned).length, 5)
})

test('committed card triggers delivery and cold vectors catch up without a maintenance tick', async t => {
  const { createMemoryService } = await import('../memory/src/service.mjs')
  const { MempalaceService } = await import('../dsh-mempalace/src/service.mjs')
  const { resolveConfig } = await import('../dsh-mempalace/src/config.mjs')
  const home = mkdtempSync(join(tmpdir(), 'memtle-delivery-'))
  const subject = () => localStorageKey(home, {})
  const palace = new MempalaceService({ stateDir: join(home, 'mempalace'), config: resolveConfig({}, {}), subject })
  const gate = Promise.withResolvers()
  let ready = false
  palace.embeddings.embedIfReady = async () => {
    if (!ready) throw Error('cold')
    const v = new Float32Array(palace.embeddings.dim)
    v[0] = 1
    return v
  }
  palace.embeddings.status = () => ({ embedding: ready ? 'ready' : 'loading' })
  palace.embeddings.probe = async () => { await gate.promise; ready = true; return { ok: true } }
  const memory = createMemoryService({ stateDir: join(home, 'memory'), subject, drainOnEntry: true,
    archiveSend: (url, body) => url === '/archive/status'
      ? palace.archiveStatus(body.archive_ids) : palace.archiveCommit(body) })
  t.after(async () => { gate.resolve(); await memory.dispose(); await palace.dispose() })
  const text = 'Atlas launch schedules'
  const result = await memory.action('add', { text, room:'Atlas', entryId:'cd67',
    entry:{ id:'cd67', text, topic:'release', turn:1 }, sessionId:'launch' })
  assert(result.ok)
  for (let i=0; i<200 && !memory.archiveOutStatus().receipts; i++)
    await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(memory.archiveOutStatus().receipts, 1)
  assert.equal(palace.store.countAll(), 1)
  assert.equal(await palace.entryById('cd67', { subject: 'different-home' }), null)
  assert((await palace.entryById('cd67', { subject: subject() })).content.includes(text))
  assert(palace.archiveWarmup)
  gate.resolve()
  await palace.archiveWarmup
  assert.equal(palace.store.db.prepare('SELECT count(*) n FROM memories WHERE embedded = 1').get().n, 1)
  await memory.drainArchives()
  assert.equal(palace.store.countAll(), 1)
})
