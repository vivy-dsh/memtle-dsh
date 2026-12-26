import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openMemory} from '../src/standalone/index.mjs'
import {address,decode} from '../src/standalone/navigation.mjs'

const temp=()=>mkdtempSync(join(tmpdir(),'memtle-private-'))
const record={id:'u101',text:'KT-31 的试用期限是三日。',at:'2025-01-02'}
const pass=x=>x
test('a private home has a single writer, versioned sources and permanent tombstones',async()=>{
  const home=temp()
  let m=await openMemory({home})
  try {
    await assert.rejects(openMemory({home}))
    assert.equal(await m.observe(record),1)
    assert.equal(await m.observe(record),1)
    await assert.rejects(m.observe({...record,text:'conflict'}))
    assert.equal(await m.revise({...record,text:'KT-31 的试用期限是八日。',at:'2025-01-03'},1),2)
    await assert.rejects(m.revise({...record,at:'2025-01-06'},1))
  } finally { m.close() }
  await assert.rejects(openMemory({home,binding:{subject:'visitor',workspace:'private'}}),/Wrong/)
  m=await openMemory({home})
  try {
    assert.equal((await m.recall({entry:record.id})).evidence[0].revision,2)
    assert.equal((await m.recall({entry:record.id,asOf:'2025-01-02'})).evidence[0].text,record.text)
    m.revoke(record.id)
    assert.deepEqual(m.directory(),[])
  } finally {m.close()}
  m=await openMemory({home})
  try {
    await assert.rejects(m.observe(record),/revoked/)
    assert.deepEqual((await m.recall({entry:record.id,asOf:record.at})).evidence,[])
  } finally {m.close()}
})
test('plain source text builds rooms, tunnels repair missing sides and read historical revisions',async()=>{
  const m=await openMemory({home:temp()})
  try {
    assert.equal(address('“温室巡检”每周四').project,'温室巡检')
    await m.observe(record)
    await m.observe({id:'u102',text:'AK-78 的试用期限是五日。',at:'2025-01-04'})
    await m.revise({id:'u102',text:'AK-78 的试用期限为六日。',at:'2025-01-06'},1)
    assert.equal(m.directory().length,2)
    const q={question:'KT-31 和 AK-78 的试用期限差多少？'}
    const r=await m.recall(q)
    assert.equal(r.evidence.length,2)
    assert.equal(r.tunnels,1)
    assert.equal(r.repairs,1)
    assert.equal((await m.recall({...q,asOf:'2025-01-04'})).evidence.find(x=>x.id==='u102').revision,1)
  } finally {m.close()}
})
test('focus is private to a single thread and invalidated by mutation',async()=>{
  const m=await openMemory({home:temp()})
  try {
    await m.observe(record)
    const a=m.thread(), b=m.thread()
    const ask=(t,question)=>t.run({question},{},pass,pass)
    await ask(a,'打开 #u101')
    assert.equal((await ask(a,'它何时到期？')).route,'entry')
    assert.equal((await ask(b,'它何时到期？')).route,'unbound')
    m.revoke('u101')
    assert.equal((await ask(a,'它何时到期？')).route,'unbound')
  } finally {m.close()}
})
test('model chooses numbers only with consent and revocation interrupts planning and generation',async()=>{
  let calls=0,delivered=false,begin
  const wait=new Promise(resolve=>{begin=resolve})
  const planner=async (system,body,signal)=>{
    calls++
    assert.deepEqual(Object.keys(JSON.parse(body)),['question','options'])
    begin()
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve('[1]')))
  }
  const m=await openMemory({home:temp(),planner})
  try {
    await m.observe(record)
    const q={question:'很久以前呢？'}
    await m.recall(q)
    assert.equal(calls,0)
    const result=m.recall(q,{allowPlan:true})
    await wait
    m.revoke(record.id)
    await assert.rejects(result,/Stale/)
    await assert.rejects(m.run(q,{},()=>{m.revoke('y001');return 'old'},()=>{delivered=true}),/Stale/)
    assert(!delivered)
    assert.equal(calls,1)
  } finally {m.close()}
})
test('no authority in planner responses, sensitive or oversized material rejected',async()=>{
  const m=await openMemory({home:temp(),planner:()=>'{ "owner":true }'})
  try {
    for(const v of ['[4]','[0]','[1,1]','["1"]','{}','[1,2,3,4]']) assert.throws(()=>decode(v,[1,2,3]))
    await assert.rejects(m.observe({...record,text:'a'.repeat(751)}))
    await assert.rejects(m.observe({...record,text:'密码=示例'}))
    await m.observe(record)
    assert.equal((await m.recall({question:'远处呢？'},{allowPlan:true})).route,'fallback')
    assert.equal((await m.recall({question:'KT-31',mode:'off'})).route,'skip')
  } finally {m.close()}
})
