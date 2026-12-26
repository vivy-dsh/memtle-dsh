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

test('one browser module mounts the card panel, palace and turn tail', () => {
  const modules = []
  const slots = []
  const window = { __ModuleLoader__: { load: m => modules.push(m) } }
  runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  assert.deepEqual(modules.map(m => m.id), ['dsh-memtle'])
  const plugin = modules[0].factory(id => {
    assert.equal(id, 'react')
    return {}
  })
  plugin.apply({ slots: {
    inject: (_, register) => register(),
    register: slot => slots.push(slot.key ?? slot.id),
  } })
  assert.deepEqual(slots.sort(), ['actmem-card', 'memory', 'memory', 'mempalace', 'mempalace'])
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
