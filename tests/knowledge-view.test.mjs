import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../dsh-mempalace/src/client.js', import.meta.url), 'utf8')
async function action(label) {
  const fact = { id: 12, subject: 'A', predicate: 'uses', object: 'B' }
  const states = [null, [], 'abc', 'A', [fact], [], { name: 'C', properties: '{}' }, fact, '', false, fact.id]
  const calls = []
  let revision
  const react = {
    useState: () => states.length ? [states.shift(), () => {}] : [null, value => { revision = value }],
    useEffect() {}, useCallback: fn => fn,
    createElement(type, props, ...children) {
      if (type === 'button' && children[0] === label) click = props.onClick
    },
  }
  let entry, click
  new Function('window', 'fetch', source)({ __ModuleLoader__: { load(value) { entry = value } } },
    async (url, options) => {
      calls.push({ url, body: options.body && JSON.parse(options.body) })
      return { ok: true, json: async () => ({ name: 'C', entities: [], revision: 7 }) }
    })
  entry.factory(() => react).views.KnowledgeTab({ notify(kind, msg) { if (kind === 'error') assert.fail(msg) } })
  await click()
  assert.equal(revision, 7, 'notify ledger of the saved revision')
  return calls
}

test('writing a fact refreshes the filtered entity list', async () => {
  const calls = await action('写入事实')
  assert.ok(calls.some(c => c.url.includes('/entities?limit=100&q=abc')))
})

test('saving another entity keeps details on the selected entity', async () => {
  const calls = await action('保存实体')
  assert.ok(calls.some(c => c.url.endsWith('/query?entity=A')))
})

test('confirmation invalidates only the clicked fact ID', async () => {
  const [post] = await action('再次点击确认')
  assert.ok(post.url.endsWith('/knowledge/invalidate'))
  assert.equal(post.body.id, 12)
})
