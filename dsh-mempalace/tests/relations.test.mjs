import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openMemory} from '../src/standalone/index.mjs'
import {assertions} from '../src/standalone/relations.mjs'

const temp=()=>mkdtempSync(join(tmpdir(),'role-graph-'))
const series=['陈文负责验收门锁。','陈文把钥匙交给宋林。','宋林喜欢喝清茶。','张平喜欢喝果汁。']
const query='负责验收门锁的人把钥匙交给谁？对方喜欢喝什么？'
const ids=packet=>packet.evidence.map(e=>e.id)
const put=async (m,rows=series)=>{
  for(const [i,text] of rows.entries()) await m.observe({id:'s'+(100+i),text,at:'2025-03-01'})
}
test('role hints must occur in the source and denials or planned actions cannot make a path',()=>{
  assert.deepEqual(assertions(series[1],['王华']),[{name:'陈文',role:'sender'},{name:'宋林',role:'receiver'}])
  for (const text of ['陈文没有转交钥匙。','陈文计划把钥匙交给宋林。','陈文尚未领取表格。'])
    assert.deepEqual(assertions(text),[])
})
test('directed path includes ordered source revisions and both handoff roles',async()=>{
  const m=await openMemory({home:temp(),relations:true})
  try {
    await put(m)
    const p=await m.recall({question:query})
    assert.deepEqual(ids(p),['s100','s101','s102'])
    assert.deepEqual(p.path.map(e=>e.role),['actor','sender','receiver','actor'])
    assert.deepEqual(ids(await m.recall({question:'收到钥匙的人喜欢喝什么？'})),['s101','s102'])
    assert.deepEqual(ids(await m.recall({question:'交出钥匙的人喜欢喝什么？'})),[])
  } finally {m.close()}
})
test('reversing, removing or negating a transfer never proves the original chain',async()=>{
  for(const opposite of ['宋林把钥匙交给陈文。','陈文没有把钥匙交给宋林。','陈文计划把钥匙交给宋林。']) {
    const m=await openMemory({home:temp(),relations:true})
    try {
      await put(m,[series[0],opposite,...series.slice(2)])
      assert.deepEqual(ids(await m.recall({question:query})),[])
    } finally {m.close()}
  }
})
test('same name in different qualified groups is not a bridge',async()=>{
  const m=await openMemory({home:temp(),relations:true})
  try {
    await put(m,['西组的林峰负责清点器材。','南组的林峰喜欢听爵士乐。'])
    assert.deepEqual(ids(await m.recall({question:'负责清点器材的人喜欢听什么？'})),[])
  } finally {m.close()}
})
test('temporal joins use the source valid at the boundary, then drop all revoked history',async()=>{
  const home=temp()
  let m=await openMemory({home,relations:true})
  try {
    await put(m)
    await m.revise({id:'s101',text:'陈文把钥匙交给张平。',at:'2025-04-03'},1)
    m.close()
    m=await openMemory({home,relations:true})
    const old=await m.recall({question:query,asOf:'2025-04-02T23:59:59.999Z'})
    const now=await m.recall({question:query,asOf:'2025-04-03'})
    assert.deepEqual(ids(old),['s100','s101','s102'])
    assert.deepEqual(ids(now),['s100','s101','s103'])
    assert.deepEqual(now.path.map(e=>e.revision),[1,2,2,1])
    m.close()
    m=await openMemory({home})
    m.revoke('s101')
    m.close()
    m=await openMemory({home,relations:true})
    for (const asOf of [undefined,'2025-04-01']) assert.deepEqual(ids(await m.recall({question:query,asOf})),[])
  } finally {m.close()}
})
test('unique literal codes use no vector query and an unknown required side cannot be replaced',async()=>{
  const m=await openMemory({home:temp(),relations:true})
  try {
    await put(m,['QC-17 的容量为 20。','PX-92 的容量为 32。'])
    const q=await m.recall({question:'QC-17 和 PX-92 的容量共多少？'})
    assert.equal(q.shortcuts,1)
    assert.equal(q.searches,0)
    assert.equal(q.tunnels,1)
    assert.deepEqual(ids(q),['s100','s101'])
    assert.deepEqual(ids(await m.recall({question:'QC-17 和 PX-99 的容量共多少？'})),[])
  } finally {m.close()}
})
test('legacy archives backfill roles without manual relationships and re-open without inference',async()=>{
  const home=temp()
  let m=await openMemory({home})
  try {
    await put(m)
    m.close()
    let calls=0
    const recognizer={names:async()=>{calls++;return []}}
    m=await openMemory({home,relations:true,recognizer})
    assert.equal(calls,series.length)
    m.close()
    m=await openMemory({home,relations:true,recognizer})
    assert.equal(calls,series.length)
    assert.equal((await m.recall({question:query})).path.length,4)
  } finally {m.close()}
})
test('revoking one link interrupts the entire generated result and clears the path',async()=>{
  const m=await openMemory({home:temp(),relations:true})
  try {
    await put(m)
    let sent=false
    await assert.rejects(m.run({question:query},{},packet=>{
      assert.equal(packet.evidence.length,3)
      m.revoke('s101')
      return 'old'
    },()=>{sent=true}),/Stale/)
    assert.equal(sent,false)
    assert.deepEqual(ids(await m.recall({question:query})),[])
  } finally {m.close()}
})
