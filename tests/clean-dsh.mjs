// node tests/clean-dsh.mjs /path/to/@deepseek-ai/dsh/lib/bin.js [package-root] [--custom-home]
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'

const [bin, root = '.'] = process.argv.slice(2).filter(arg => arg !== '--custom-home')
const cli = resolve(bin)
const pkg = resolve(root)
const cwd = mkdtempSync(join(tmpdir(), 'memtle-web-'))
const env = { ...process.env }
for (const key of Object.keys(env)) {
  if (/^(DIVA_|DSH_|VIVY_|SUPERAGENT_|SURFCHANNEL_|SURFCORE_|OPENAI_|DEEPSEEK_|ANTHROPIC_|NODE_OPTIONS|NODE_PATH)/i.test(key)) delete env[key]
}
env.HOME = env.USERPROFILE = cwd
const home = join(cwd, '.dsh')
if (process.argv.includes('--custom-home')) env.DSH_HOME = join(cwd, 'custom')
env.CI = 'true'
env.NO_COLOR = '1'
const data = env.DSH_HOME ?? home
function plugin(action) {
  const add = action === 'add'
  const run = spawnSync(process.execPath, [cli, 'plugin', '--profile', 'web', action, add ? 'link:' + pkg : 'dsh-memtle'],
    { cwd, env, windowsHide: true, timeout: 120000 })
  assert.equal(run.status, 0, 'DSH plugin ' + action + ' failed: ' + (run.error?.code ?? run.status))
  const manifest = JSON.parse(readFileSync(join(data, 'profiles/web/package.json')))
  const bundles = manifest.dsh.profile.bundles ?? []
  assert.deepEqual(bundles.filter(name => !name.startsWith('@deepseek-ai/')), add ? ['dsh-memtle'] : [])
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), add ? ['dsh-memtle'] : [])
}

const text = '北岬项目验收代号是琥珀渡口，截止周三。'
async function check(stage) {
  const write = stage === 'write'
  const child = spawn(process.execPath, [cli, 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'],
    { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const exited = once(child, 'exit')
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
  try {
    const login = () => output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w.-]+/)?.[0]
    for (let i = 0; !login() && child.exitCode === null && i < 600; i++) await delay(100)
    assert(login(), 'Missing local DSH login')
    const origin = new URL(login()).origin
    const auth = await fetch(login(), { redirect: 'manual' })
    const cookie = auth.headers.getSetCookie().map(part => part.split(';')[0]).join('; ')
    assert(cookie)
    async function api(path, body, status = 200) {
      const r = await fetch(origin + path, {
        headers: { origin, cookie, 'content-type': 'application/json' },
        method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30000), redirect: 'error',
      })
      assert.equal(r.status, status, path)
      return path === '/' ? r.text() : r.json()
    }
    const card = '/dsh-memory/api/card'
    const present = (await api('/')).includes('dsh-memtle/client.js')
    if (stage === 'removed') {
      assert(!present)
      for (const path of [card, '/dsh-mempalace/api/status', '/dsh-actmem-recap/api/cards?session=probe']) {
        const r = await fetch(origin + path, { headers: { cookie, origin }, redirect: 'manual' })
        // Some DSH versions serve the SPA shell for paths without a handler.
        assert(r.status === 404 || (r.status === 200 && r.headers.get('content-type')?.includes('text/html')), path)
        await r.body?.cancel()
      }
      console.log('removed: client and API routes absent')
      return
    }
    assert(present)
    const anonymous = await fetch(origin + card, { redirect: 'manual' })
    assert([401, 403].includes(anonymous.status), 'Unauthenticated card request must be rejected')
    await anonymous.body?.cancel()
    assert.equal((await api(card)).records.length, write ? 0 : 1)
    assert((await api('/dsh-actmem-recap/api/cards?session=probe')).ok)
    assert((await api('/dsh-mempalace/api/status')).ok)
    if (write) {
      const result = await api(card, { action: 'add', text, room: '北岬项目', entryId: 'ab12',
        entry: { id: 'ab12', text, topic: '验收', turn: 1 }, sessionId: 'probe' })
      assert(result.ok)
    }
    const start = Date.now()
    for (;;) {
      const result = await api('/dsh-mempalace/api/search', { query: '琥珀渡口' })
      const snapshot = await api(card)
      assert(JSON.stringify(snapshot.records).includes(text))
      if (JSON.stringify(result.results ?? []).includes(text) && snapshot.archiveOut.receipts === 1 &&
          snapshot.archiveOut.pending === 0) break
      assert(write && Date.now() - start < 80000, 'Archive or receipt missing')
      await delay(500)
    }
    console.log(stage, '+ archive read', Date.now() - start, 'ms')
    const palace = '/dsh-mempalace/api/'
    assert.equal((await api(palace + 'config')).cloudAvailable, false)
    assert.equal((await api(palace + 'config', { embeddingSource: 'cloud' }, 400)).code, 'CLOUD_UNAVAILABLE')
    assert.equal((await api(palace + 'config')).config.embeddingSource, 'local')
    const entry = palace + 'entry?id=ab12'
    const denied = await fetch(origin + entry, { redirect: 'manual' })
    assert([401, 403].includes(denied.status))
    await denied.body?.cancel()
    assert((await api(entry)).entry.content.includes(text))
    assert.equal((await api(palace + 'entry?id=de45')).entry, null)
    assert.equal((await api(palace + 'entry?id=ab12%25')).entry, null)
    assert.equal((await api(palace + 'memories?since=invalid', undefined, 400)).code, 'INVALID_DATE')
    assert.equal((await api(palace + 'memories?since=2000-01-01T00:00:00.000Z')).total, 1)
    assert.equal((await api(palace + 'memories?since=2099-01-01T00:00:00.000Z')).total, 0)
    const exported = await api(palace + 'export')
    assert.equal(exported.memories.length, 1)
    assert(exported.memories[0].content.includes(text))
    const [item] = (await api(card)).records
    if (write) {
      const update = { action: 'update', id: item.id, expectedRevision: item.revision, title: '北岬验收' }
      assert((await api(card, update)).ok)
      assert.equal((await api(card, { ...update, title: '过期修改' }, 400)).code, 'ACTMEM_REVISION_CONFLICT')
      assert((await api(palace + 'backups', {})).ok)
      assert((await api(palace + 'import', { payload: exported })).ok)
      assert.equal((await api(palace + 'export')).memories.length, 1)
    } else {
      assert.equal(item.title, '北岬验收')
    }
    if (stage === 'reinstalled') {
      assert((await api(card, { action: 'pin', id: item.id })).ok)
      assert.equal((await api(card, { action: 'forget', id: item.id }, 400)).ok, false)
      assert((await api(card, { action: 'pin', id: item.id, pinned: false })).ok)
      const backups = async () => (await api('/dsh-memory/api/backups')).backups
      const before = new Set(await backups())
      assert((await api(card, { action: 'forget', id: item.id })).ok)
      assert.equal((await api(card)).records.length, 0)
      assert((await api(entry)).entry.content.includes(text))
      const name = (await backups()).find(file => !before.has(file))
      assert(name, 'Missing backup before forget')
      assert((await api('/dsh-memory/api/restore', { name })).ok)
      const restored = (await api(card)).records
      assert.equal(restored.length, 1)
      assert.equal(restored[0].text, text)
      assert.equal(restored[0].title, '北岬验收')
      assert.equal(restored[0].pinned, false)
      console.log('forget + restore')
    }
  } finally {
    if (child.exitCode === null) child.kill()
    await exited
  }
}
plugin('add')
await check('write')
const key = () => readFileSync(join(data, 'memtle/storage-key'), 'utf8')
const original = key()
await check('restart')
plugin('remove')
await check('removed')
plugin('add')
await check('reinstalled')
assert(original === key(), 'Storage binding changed across reinstall')
console.log('Lifecycle passed')
