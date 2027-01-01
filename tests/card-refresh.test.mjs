import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createMemoryService } from '../memory/src/service.mjs'
import { projectCardHistory, registerCardPrompt } from '../memory/src/card-prompt.mjs'

process.env.DSH_SUBJECT_ID = 'subject_00000000-0000-4000-8000-000000000001'

test('compaction excludes even the current card but retains user speech and unrelated sections', () => {
  let stream
  registerCardPrompt({ inject: (_, run) => run({
    on: (_, fn) => { stream = fn }, llm:{ stream:request => request },
    systemPrompt:{ context() {} },
  }) },{})
  const user = { role:'user', source:{ kind:'user' }, content:[{ type:'text', text:'亲口说过' }] }
  const card = { name:'actmem:card', text:'只在卡里' }
  const other = { name:'other', text:'别的资料' }
  const snapshot = { role:'user', source:{ kind:'runtime-context', form:'snapshot', sections:[card,other] },
    content:[{ type:'text', text:'只在卡里和别的资料' }] }
  const request = { sessionId:'a', messages:[user,snapshot], purpose:'compaction' }
  const projected = stream(request,() => request)
  assert.doesNotMatch(JSON.stringify(projected),/只在卡里/)
  assert.equal(projected.messages[0],user)
  assert.match(projected.messages[1].content[0].text,/别的资料/)
  assert.equal(stream(projected,() => projected),projected)
  const normal = { ...request, purpose:undefined }
  assert.equal(stream(normal,() => normal),normal)
})

test('local cards stay stable on append but reflect explicit corrections and forgetting', async t => {
  const stateDir = mkdtempSync(join(tmpdir(),'diva-card-refresh-'))
  writeFileSync(join(stateDir,'config.json'), JSON.stringify({ cardInjection:{ enabled:true } }))
  const service = createMemoryService({ stateDir })
  t.after(() => service.dispose())
  let context
  registerCardPrompt({ inject: (_, run) => run({ systemPrompt:{ context: c => { context = c } } }) },service)
  const text = id => context.text({ agent:{ id, session:{ id, header:{} } } })
  await service.action('add',{ scope:'local', text:'称呼主人为小柏。' })
  const id = (await service.snapshot()).records[0].id
  await service.action('pin',{ id, pinned:true })
  const first = text('a')
  assert.match(first,/小柏/)
  assert.equal(text('b'),first)
  await service.action('add',{ scope:'local', text:'收藏贝壳。' })
  await service.action('maintain')
  await assert.rejects(service.action('forget',{ id }),/pinned/)
  assert.equal(text('a'),first)
  assert.equal(text('b'),first)
  await service.action('update',{ id, text:'称呼主人为小舟。' })
  const [backup] = await service.backups()
  for (const session of ['a','b','c']) {
    assert.match(text(session),/小舟/)
    assert.doesNotMatch(text(session),/小柏/)
  }
  await service.action('pin',{ id, pinned:false })
  text('a')
  await service.action('forget',{ id })
  for (const session of ['a','b','c']) assert.doesNotMatch(text(session),/小柏|小舟/)
  await service.restore(backup)
  assert.match(text('a'),/小柏/)
  await service.updateSettings({ enabled:false })
  assert.equal(text('a'),'')
})

test('request projection removes only obsolete card snapshots without touching history', () => {
  const snapshot = (...sections) => ({ role:'user', source:{ kind:'runtime-context', form:'snapshot', sections },
    content:[{ type:'text', text:sections.map(s=>s.text).join('\n') }] })
  const old = { name:'actmem:card', text:'过期称呼' }
  const other = { name:'other', text:'保留</system-reminder>资料' }
  const next = snapshot({ name:'actmem:card', text:'新称呼' })
  const user = { role:'user', source:{ kind:'user' }, content:[{ type:'text', text:'原话' }] }
  const history = [user,snapshot(old),snapshot(other,old),next]
  const before = JSON.stringify(history)
  const projected = projectCardHistory(history)
  assert.equal(JSON.stringify(history),before)
  assert.equal(projected.length,3)
  assert.equal(projected[0],user)
  assert.equal(projected[2],next)
  assert.deepEqual(projected[1].source.sections,[other])
  assert.ok(projected[1].content[0].text.includes('保留<\\/system-reminder>资料'))
  assert.doesNotMatch(JSON.stringify(projected),/过期称呼/)
  assert.equal(projectCardHistory(projected),projected)
  assert.doesNotMatch(JSON.stringify(projectCardHistory([...history,snapshot()])),/新称呼|过期称呼/)
})
