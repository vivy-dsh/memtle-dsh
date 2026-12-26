import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openMemory} from '../src/standalone/index.mjs'
const at=n=>'2026-01-'+String(n).padStart(2,'0')
async function setup(t,init={},dir=mkdtempSync(join(tmpdir(),'events-'))){
  const m=await openMemory({home:dir,relations:true,evolution:true,...init})
  let closed=false
  const close=()=>{if(!closed)m.close();closed=true}
  t.after(close)
  return {m,dir,close,put:(i,text,n=i)=>m.observe({id:'r'+(100+i),text,at:at(n)})}
}
const ids=p=>p.evidence.map(r=>r.id)
test('out of order observations, absolute rebases, plans, edits, time and tombstones',async t=>{
  const {m,put,dir,close}=await setup(t)
  const question='西仓的彩纸现有多少包？'
  await put(2,'西仓的彩纸领走 4 包。')
  assert.deepEqual(ids(await m.recall({question})),[])
  await put(1,'西仓的彩纸库存为 13 包。')
  await put(3,'西仓的彩纸补入 6 包。')
  await put(4,'东仓的彩纸库存为 80 包。')
  await put(5,'西仓的彩纸计划再领走 8 包。')
  assert.deepEqual(ids(await m.recall({question})),['r101','r102','r103'])
  assert.equal((await m.recall({question})).derived.value,15)
  await put(6,'西仓的彩纸盘点后剩余 19 包。')
  await m.revise({id:'r106',text:'西仓的彩纸库存为 22 包。',at:at(7)},1)
  assert.equal((await m.recall({question,asOf:at(2)})).derived.value,9)
  assert.equal((await m.recall({question,asOf:at(6)})).derived.value,19)
  assert.deepEqual(ids(await m.recall({question:'彩纸现有多少包？'})),[])
  assert.deepEqual(ids(await m.recall({question:'西仓的彩纸有多少公斤？'})),[])
  close()
  const {m:again}=await setup(t,{},dir)
  assert.equal((await again.recall({question})).derived.value,22)
  again.revoke('r106')
  assert.equal((await again.recall({question})).derived.value,15)
  again.revoke('r101')
  assert.deepEqual(ids(await again.recall({question})),[])
})
test('do not fabricate a balance after a conflict, underflow, unit switch or oversized proof',async t=>{
  const {m,put}=await setup(t)
  const read=()=>m.recall({question:'石桥库的胶带还剩几卷？'})
  await put(1,'石桥库的胶带库存为 5 卷。')
  await put(2,'石桥库的胶带消耗 8 卷。')
  assert.deepEqual(ids(await read()),[])
  await put(3,'石桥库的胶带库存为 11 卷。')
  await put(4,'石桥库的胶带库存为 12 卷。',3)
  assert.deepEqual(ids(await read()),[])
  await put(5,'石桥库的胶带库存为 22 卷。')
  await put(6,'石桥库的胶带消耗 7 米。')
  assert.deepEqual(ids(await read()),[])
  m.revoke('r106')
  for(const i of [7,8,9])await put(i,'石桥库的胶带消耗 1 卷。')
  assert.deepEqual(ids(await read()),[])
})
test('independent return and changed attributes never replace another property or item',async t=>{
  const {m,put}=await setup(t)
  await put(1,'门岗的雨伞由杜林保管。')
  await put(2,'李平借走了门岗的雨伞。')
  await put(3,'李平把门岗的雨伞还给杜林。')
  await put(4,'李平准备借走门岗的雨伞。')
  const question='门岗的雨伞在谁手里？'
  assert.deepEqual(ids(await m.recall({question,asOf:at(2)})),['r102'])
  assert.deepEqual(ids(await m.recall({question})),['r103'])
  await put(5,'字幕审核的状态为待处理。')
  await put(6,'字幕审核的状态改为已通过。')
  await put(7,'字幕审核的状态改为驳回。',6)
  assert.deepEqual(ids(await m.recall({question:'字幕审核目前是什么状态？'})),[])
})
test('rosters join the specified actor and honor reassignments and missing sources',async t=>{
  const {m,put}=await setup(t)
  await put(1,'排班：周一由付青值班，周五由蒋新值班。')
  await put(2,'付青负责登记场地。')
  await put(3,'蒋新负责登记票务。')
  const question='周五值班的同事负责登记什么？'
  assert.deepEqual(ids(await m.recall({question})),['r101','r103'])
  await put(4,'周五改由付青值班。')
  assert.deepEqual(ids(await m.recall({question})),['r104','r102'])
  m.revoke('r102')
  assert.deepEqual(ids(await m.recall({question})),[])
})
test('a requester and the assigned person have different attributes',async t=>{
  const {m,put}=await setup(t)
  await put(1,'张平委托余兴修订目录。')
  await put(2,'张平喜欢喝果茶。')
  await put(3,'余兴喜欢喝可可。')
  assert.deepEqual(ids(await m.recall({question:'谁委托余兴修订目录？他喜欢喝什么？'})),['r101','r102'])
  assert.deepEqual(ids(await m.recall({question:'修订目录的受托人喜欢喝什么？'})),['r101','r103'])
  assert.deepEqual(ids(await m.recall({question:'修订附件的受托人喜欢喝什么？'})),[])
})

test('only explicit linked requests can use unmutated prior sources, never generated answers',async t=>{
  const bodies=[]
  const {m,put}=await setup(t,{planner:async(_,s)=>{bodies.push(JSON.parse(s));return '[1]'}})
  await put(1,'Wool export in April was 54 tons.')
  await put(2,'Timber export in May was 17 tons.')
  const th=m.thread()
  const run=(question,opts={},params={})=>th.run({question,...params},opts,p=>p,p=>p)
  await th.run({question:'What was the wool export in April?'},{review:'offline'},()=> 'fabricated',x=>x)
  const options={linked:true,review:'auto',allowPlan:true}
  const q='What about timber in May?'
  const r=await run(q,options)
  assert.equal(r.route,'continued-review')
  assert.equal(bodies[0].previous.length,1)
  assert(!JSON.stringify(bodies[0]).includes('fabricated'))
  assert.equal(bodies[0].records.length,2)
  await run(q,options,{mode:'off'})
  assert(!((await run(q,options)).anchors))
  await run('What was the wool export in April?')
  assert(!((await run(q,options,{asOf:at(2)})).anchors))
  await run('What was the wool export in April?')
  m.revoke('r101')
  const next=await run(q,options)
  assert(!next.anchors&&!ids(next).includes('r101'))
})
test('explicitly linked model calls cannot finish after an intervening mutation',async t=>{
  const {m,put}=await setup(t,{planner:async()=>{m.revoke('r101');return '[1]'}})
  await put(1,'April was the first month of the project.')
  const thread=m.thread()
  const same=x=>x
  await thread.run({question:'What month started the project?'},{},same,same)
  let delivered=false
  await assert.rejects(thread.run({question:'And the last month?'},
    {linked:true,review:'auto',allowPlan:true},same,()=>{delivered=true}),/Stale/)
  assert(!delivered)
})

test('locative particles and a missing name detector do not break an exact scoped join',async t=>{
  const {m,put}=await setup(t)
  await put(1,'绿园库的展架库存为 12 套。')
  await put(2,'绿园库的展架出库 2 套。')
  const q={question:'绿园库中的展架还剩多少套？'}
  assert.equal((await m.recall(q)).derived.value,10)
  await put(3,'余青委托韩珂绘制封面。')
  await put(4,'韩珂出行偏爱公交车。')
  await put(5,'韩珂林出行偏爱长途汽车。')
  const contact={question:'绘制封面的受托人出行偏爱什么？'}
  assert.deepEqual(ids(await m.recall(contact)),['r103','r104'])
  m.revoke('r104')
  assert.deepEqual(ids(await m.recall(contact)),[])
})

test('a baseline tied with movement has no order, even when its source key sorts first',async t=>{
  const {m,put}=await setup(t)
  await put(1,'南库的灯座库存为 22 只。')
  await put(2,'南库的灯座发出 2 只。',1)
  assert.deepEqual(ids(await m.recall({question:'南库的灯座剩几只？'})),[])
})
test('two separate rosters on the same day cannot overwrite one another',async t=>{
  const {m,put}=await setup(t)
  await put(1,'南组排班：周一由余文值班，周三由徐月值班。')
  await put(2,'北组排班：周一由赵欣值班，周三由张乐值班。')
  assert.deepEqual(ids(await m.recall({question:'南组周一值班的是谁？'})),['r101'])
  assert.deepEqual(ids(await m.recall({question:'周三值班的是谁？'})),[])
  assert.deepEqual(ids(await m.recall({question:'西组周一值班的是谁？'})),[])
})
