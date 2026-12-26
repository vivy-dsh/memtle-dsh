import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openMemory} from '../src/standalone/index.mjs'
import {assertions} from '../src/standalone/relations.mjs'

async function setup(t,texts,planner){
  const home=mkdtempSync(join(tmpdir(),'review-'))
  const m=await openMemory({home,relations:true,planner})
  t.after(()=>m.close())
  for(const [i,text] of texts.entries())await m.observe({id:'d'+(100+i),text,at:'2025-01-01'})
  return m
}
const ids=p=>p.evidence.map(x=>x.id)
const auto={review:'auto',allowPlan:true}
const all={review:'always',allowPlan:true}

test('delegation distinguishes assignee, initiator, recipient and hypothetical work',async t=>{
  const names=['陆松','罗清']
  assert.deepEqual(assertions('陆松委托罗清修订曲谱。',names),
    [{role:'assigner',name:'陆松'},{role:'assignee',name:'罗清'}])
  for(const modifier of ['打算','没','未','计划','不'])
    assert.deepEqual(assertions('陆松'+modifier+'委托罗清修订曲谱。',names),[])
  assert(!assertions('陆松把曲谱交给罗清，没让他修订。',names).some(e=>e.role==='assignee'))
  assert(assertions('陆松把曲谱交给罗清，请他修订。',names).some(e=>e.role==='assignee'&&e.name==='罗清'))
  const m=await setup(t,['陆松委托罗清修订曲谱。','罗清喜欢喝姜茶。','陆松喜欢喝米酒。'])
  const result=await m.recall({question:'曲谱的修订者喜欢喝什么？'},{review:'offline'})
  assert.deepEqual(ids(result),['d100','d101'])
  assert.equal(result.path[0].role,'assignee')
})
test('numeric comparisons cover both objects and retain the unit after a near miss',async t=>{
  const m=await setup(t,['八月木片入库 25 箱。','八月纸片入库 17 箱。','八月纸片入库 71 吨。'])
  const req={question:'八月木片和纸片入库合计多少箱？'}
  assert.deepEqual(ids(await m.recall(req,{review:'offline'})).sort(),['d100','d101'])
  m.revoke('d101')
  assert.deepEqual(ids(await m.recall(req,{review:'offline'})),[])
})
test('no implicit external review, hard misses and shortcuts stay local',async t=>{
  let n=0
  const m=await setup(t,['QA-20 的装修预算为 52 元。','方亮擅长唱歌。'],async()=>{n++;return '[]'})
  const q={question:'QA-20 的装修预算是多少？'}
  assert.deepEqual(ids(await m.recall(q,auto)),['d100'])
  await m.recall({question:'谁擅长喝酒？'},{review:'always'})
  await m.recall({question:'QA-23 的装修预算是多少？'},all)
  await m.recall({question:'找 QA-20',mode:'off'},all)
  await m.recall({entry:'d100'},all)
  assert.equal(n,0)
})
test('agent chooses bounded slots only, discards stale paths and sees just the live snapshot',async t=>{
  let call=0,answer
  const m=await setup(t,['周全负责接收材料。','周全爱喝冰水。','钱亮负责订纸。'],async(_,body)=>{
    call++
    assert(!/d10\d|冰水|订纸/.test(body))
    assert(Buffer.byteLength(body)<=4800)
    return answer
  })
  m.revoke('d102')
  await m.revise({id:'d101',text:'周全爱喝热茶。',at:'2025-02-01'},1)
  const req={question:'负责接收材料的人爱喝什么？'}
  for(answer of ['[]','[0]','[1,1]','[99]','{"ids":[1]}','bad']){
    const r=await m.recall(req,all)
    assert.deepEqual(ids(r),[])
    assert(!r.path?.length)
  }
  assert.equal(call,6)
})
test('unresolved evidence triggers one review and cannot outlive revocation or timeout',async t=>{
  let n=0
  const m=await setup(t,['柳云负责签收彩灯。','肖晴负责验收彩灯。'],async()=>{
    if(++n===1)return new Promise(()=>{})
    m.revoke('d100')
    return '[1]'
  })
  const q={question:'负责签收彩灯的人平日喜欢听什么？'}
  const r=await m.recall(q,{...auto,timeout:10})
  assert.deepEqual(ids(r),[])
  assert.equal(r.route,'review-failed')
  await assert.rejects(m.recall(q,auto),/Stale/)
  assert.equal(n,2)
})

test('a partial review cannot bypass a denied handoff or omit a required clause',async t=>{
  const m=await setup(t,['马林负责巡查花坛。','马林未把铲子交给杜云。','杜云喜欢喝牛奶。'],
    async()=>{throw Error('A missing transfer must not leave the device')})
  const q={question:'巡查花坛的人把铲子交给谁？对方喜欢喝什么？'}
  const gap=await m.recall(q,auto)
  assert.deepEqual(ids(gap),[])
  assert.equal(gap.plans,0)
  await m.revise({id:'d101',text:'马林把铲子交给杜云。'},1)
  assert.equal((await m.recall(q,auto)).evidence.length,3)
  m.revoke('d102')
  assert.deepEqual(ids(await m.recall(q,auto)),[])
})
test('two numbered purchases do not determine the remaining unnumbered allowance',async t=>{
  const m=await setup(t,['MT-7 的客单价为 20 元。','CA-82 的客单价为 15 元。','备用金上限为 88 元。'],
    async()=> '[1,2]')
  const q={question:'备用金上限，扣除 MT-7 和 CA-82 的客单价，还剩多少元？'}
  assert.deepEqual(ids(await m.recall(q,auto)).sort(),['d100','d101','d102'])
  m.revoke('d102')
  for(const opt of [auto,all,{review:'offline'}])assert.deepEqual(ids(await m.recall(q,opt)),[])
})

test('word boundaries and title prefixes do not turn a noun or job into an unrelated subject',async t=>{
  const select=async(_,body)=>JSON.stringify(JSON.parse(body).records.map(r=>r[0]))
  const m=await setup(t,['测绘员姜月丈量环湖步道。','姜月在校队担任守门员。'],select)
  const q={question:'丈量环湖步道的人在校队担任什么职务？'}
  assert.deepEqual(ids(await m.recall(q,auto)).sort(),['d100','d101'])
  m.revoke('d100')
  assert.deepEqual(ids(await m.recall(q,auto)),[])
  const area=await setup(t,['北岛的人口密度大于南岛。'])
  const r=await area.recall({question:'北岛的人口密度比南岛大吗？'},{review:'offline'})
  assert.deepEqual(ids(r),['d100'])
})

test('temporary review slots are invariant to the order of graph facts',async()=>{
  const {assess}=await import('../src/standalone/sufficiency.mjs')
  const rows=['路灯迁移','路灯清单','路灯改线','甲线','乙线'].map(text=>({text,keys:new Set()}))
  const ranked=rows.map(row=>({row,hits:1}))
  const edges=[{name:'周平',role:'assigner'},{name:'叶山',role:'assignee'}]
  const bodies=[]
  for(const order of [edges,[...edges].reverse()]){
    const index={roles:r=>r===rows[0]?order:[],reads:()=>0,
      related:name=>[{row:rows[name==='周平'?3:4]}]}
    await assess({question:'路灯迁移进展如何？',index,rows:[rows[0]],ranked,
      candidates:rows,route:'lexical',meta:{plans:0}},
      {guard(){},signal:new AbortController().signal,options:all,planner:(_,body)=>{bodies.push(body);return '[]'}})
  }
  assert.equal(bodies.length,2)
  assert.equal(bodies[0],bodies[1])
})
