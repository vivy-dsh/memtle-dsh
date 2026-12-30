import test from 'node:test'
import assert from 'node:assert/strict'
import { addMemoryRecord, createEmptyCard, filterMemoryRecords, mergeMemories } from '../memory/src/card-engine.mjs'

function pair(a, b) {
  const card = createEmptyCard()
  const ids = [a, b].map((scope, i) => addMemoryRecord(card, {
    source: 'manual', sourceId: 'test-' + i, text: ['折纸材料', '纸鹤图样'][i], scope, platform: scope,
  }).record.id)
  return { card, ids }
}

for (const [a, b, expected] of [
  ['local', 'local', 'local'], ['shared', 'local', 'local'], ['local', 'bili', 'local'],
  ['pet', 'pet', 'pet'], ['pet', 'shared', 'pet'], ['shared', 'shared', 'shared'],
]) {
  test('merge scope ' + a + ' + ' + b, () => {
    const { card, ids } = pair(a, b)
    const { event } = mergeMemories(card, ids)
    assert.equal(event.scope, expected)
    assert.equal(event.platform, expected)
    assert.equal(filterMemoryRecords(card, { platform: 'bili' }).length, expected === 'shared' ? 1 : 0)
  })
}

test('incompatible private scopes leave originals intact', () => {
  for (const [a, b] of [['local', 'pet'], ['local', 'qq'], ['pet', 'qq']]) {
    const { card, ids } = pair(a, b)
    const before = structuredClone(card)
    assert.equal(mergeMemories(card, ids).ok, false)
    assert.deepEqual(card, before)
  }
})
