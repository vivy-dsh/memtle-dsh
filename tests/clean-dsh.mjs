// node tests/clean-dsh.mjs /path/to/@deepseek-ai/dsh/lib/bin.js [package-root]
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'

const cli = resolve(process.argv[2])
const pkg = resolve(process.argv[3] ?? '.')
const cwd = mkdtempSync(join(tmpdir(), 'memtle-web-'))
const env = { ...process.env }
for (const key of Object.keys(env)) {
  if (/^(DIVA_|DSH_|SUPERAGENT_|OPENAI_|DEEPSEEK_|ANTHROPIC_|NODE_OPTIONS|NODE_PATH)/i.test(key)) delete env[key]
}
env.HOME = env.USERPROFILE = cwd
const home = join(cwd, '.dsh')
if (process.argv.includes('--custom-home')) env.DSH_HOME = join(cwd, 'custom')
env.CI = 'true'
env.NO_COLOR = '1'
const run = spawnSync(process.execPath, [cli, 'plugin', '--profile', 'web', 'add', 'link:' + pkg],
  { cwd, env, windowsHide: true, timeout: 120000 })
assert.equal(run.status, 0, 'Could not install the package in a fresh profile')
const manifest = JSON.parse(readFileSync(join(env.DSH_HOME ?? home, 'profiles/web/package.json')))
const bundles = manifest.dsh.profile.bundles
assert.equal(bundles.filter(name => name === 'dsh-memtle').length, 1)
for (const name of ['dsh-superagent', 'dsh-mempalace', 'dsh-local-memory', 'dsh-actmem-recap']) {
  assert(!bundles.includes(name))
}

const text = '北岬项目验收代号是琥珀渡口，截止周三。'
async function check(write) {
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
    async function api(path, body) {
      const r = await fetch(origin + path, {
        headers: { origin, cookie, 'content-type': 'application/json' },
        method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30000), redirect: 'error',
      })
      assert.equal(r.status, 200, path)
      return path === '/' ? r.text() : r.json()
    }
    assert((await api('/')).includes('dsh-memtle/client.js'))
    const card = '/dsh-memory/api/card'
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
    console.log(write ? 'write + automatic archive' : 'restart + read', Date.now() - start, 'ms')
  } finally {
    if (child.exitCode === null) child.kill()
    await exited
  }
}
await check(true)
await check(false)
