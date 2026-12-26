import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openMemory } from 'dsh-memtle'
import { bindDiva } from 'dsh-memtle/diva'

test('all package entry points load without a DIVA installation', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  for (const key of Object.keys(pkg.exports)) await import(pkg.name + key.slice(1))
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
