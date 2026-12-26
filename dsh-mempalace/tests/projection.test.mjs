import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {MemoryStore} from '../src/store/memory_store.mjs'
import {Projection} from '../src/recall/projection.mjs'
import {decodeRelations} from '../src/recall/relations.mjs'
import {recall} from '../src/recall/recall.mjs'

const s={user:'p',workspace:'lab',thread:'one',audience:'self'}
const row=(id,text,audiences=['self'])=>({id,text,user:s.user,workspace:s.workspace,date:'2026-01-01',audiences})
const read=recall({count:x=>x.length})
const req=(p,n,q)=>p.run(s,n,{plan:v=>read(q,v),generate:x=>x,deliver:x=>x})
const barrier=()=>Promise.withResolvers()
async function setup(t,infer) {
  const db=await new MemoryStore({memoryDir:mkdtempSync(join(tmpdir(),'mtl9-')),embed:async()=>null}).open()
  const p=new Projection(db,s,{infer})
  t.after(()=>p.close())
  return {db,p}
}
test('deny cross-scope reuse, unknown revisions, out-of-order changes and nonempty stores',async t=>{
  const {db,p}=await setup(t)
  assert.throws(()=>new Projection(db,s),/Fresh/)
  await p.update(s,{revision:1,put:[row('x101','test')]})
  for(const k of Object.keys(s)){
    assert.throws(()=>p.update({...s,[k]:'other'},{revision:2}))
    await assert.rejects(p.run({...s,[k]:'other'},1,{}),/Invalid/)
  }
  await assert.rejects(req(p,0,'#x101'),/Stale/)
  assert.throws(()=>p.update(s,{revision:3}),/Revision/)
  await assert.rejects(req(p,1,'#x101'),/Invalid/)
})
test('an unauthorized input cannot create derived facts or hints, even via injected metadata',async t=>{
  const inputs=[]
  const {p,db}=await setup(t,async(_,rows)=>{
    inputs.push(rows)
    return {facts:[[0,'别名','U120','红果',''],[1,'别名','H980','乌龙','']],terms:[[1,'hidden']]}
  })
  await p.update(s,{revision:1,put:[{...row('x101','U120 别名红果'),corrects:'x102',owner:'幻觉'},
    row('x102','H980 乌龙',['other']),row('x103','身份证号未填写')]})
  assert.deepEqual(inputs,[[[0,'U120 别名红果']]])
  assert.equal(db.knowledgeStats().tripleCount,1)
  assert.equal(db.countAll(),1)
  assert.equal((await req(p,1,'#x102')).text,'')
  db.wakeup()
  await p.update(s,{revision:2,put:[row('x101','U120 别名红果',['other'])]})
  assert.equal(db.wakeup().text,'')
  assert.equal(db.countAll(),0)
  assert.equal(db.knowledgeStats().entityCount,0)
  assert.equal(db.knowledgeStats().tripleCount,0)
  assert.equal((await req(p,2,'#x101')).text,'')
  await p.update(s,{revision:3,put:[row('x101','U120 别名青梅')]})
  assert.match((await req(p,3,'#x101')).text,/青梅/)
  assert.equal(db.knowledgeStats().tripleCount,0)
})
test('validate IDs, direction, literal fact quotes and real calendar dates',()=>{
  const rows=[row('x101','KA77 由易舟接手 2026-02-31'),row('x102','苏澄接手 KA77')]
  const r=decodeRelations(rows,{terms:[[22,'bad']],facts:[[0,'负责人','KA77','易舟','2026-02-31'],
    [1,'负责人','KA77','易舟',''],[1,'负责人','KA77','苏澄','']],edges:[
    ['replace',0,1],['replace',1,0],['guard',1,1],['unknown',1,0],['join',2,1]]})
  assert.equal(r.rejected,7)
  assert.equal(r.facts.length,1)
  assert.deepEqual(r.edges,[{type:'replace',from:'x102',to:'x101'}])
})
test('revoking any dependency invalidates the full extraction window and warm graph',async t=>{
  const {p,db}=await setup(t,async(_,records)=>records.length===2?{
    terms:[[0,'敏感替换词']],edges:[['join',0,1]],facts:[[0,'别名','AF10','北岭','']]}:{})
  await p.update(s,{revision:1,put:[row('x101','AF10 别名北岭'),row('x102','特殊说明')]})
  assert.equal(db.knowledgeStats().tripleCount,1)
  await p.update(s,{revision:2,drop:['x102']})
  assert.equal(db.knowledgeStats().tripleCount,0)
  await p.run(s,2,{plan:v=>{
    assert.equal(v.graph.terms.size,0)
    assert.equal(v.graph.edges.length,0)
  },generate:()=>null,deliver:()=>{}})
})
for(const phase of ['plan','generate','switch'])test('no stale dispatch when a change interrupts '+phase,async t=>{
  const {p}=await setup(t)
  await p.update(s,{revision:1,put:[row('x101','hidden')]})
  const started=barrier(),wait=barrier()
  let generated=0,delivered=0
  const block=()=>{started.resolve();return wait.promise}
  const pending=p.run(s,1,{plan:()=>phase==='plan'?block():'input',
    generate:(_,signal)=>{generated++;signal.addEventListener('abort',()=>wait.resolve());return block()},
    deliver:()=>delivered++})
  await started.promise
  const update=phase==='switch'?p.suspend():p.update(s,{revision:2,drop:['x101']})
  wait.resolve()
  await assert.rejects(pending,/Stale/)
  await update
  assert.equal(generated,phase==='plan'?0:1)
  assert.equal(delivered,0)
})
test('superseded inference cannot commit after a queued drop',async t=>{
  const started=barrier(),wait=barrier()
  const {p,db}=await setup(t,async(_,records,signal)=>{
    started.resolve()
    await wait.promise
    assert(signal.aborted)
    return {facts:[[0,'别名','X101','松花','']]}
  })
  const add=p.update(s,{revision:1,put:[row('x101','X101 松花')]})
  await started.promise
  const drop=p.update(s,{revision:2,drop:['x101']})
  wait.resolve()
  await Promise.all([add,drop])
  assert.equal(db.knowledgeStats().tripleCount,0)
  assert.equal((await req(p,2,'#x101')).text,'')
})
test('extraction failure blocks reads rather than reusing stale state',async t=>{
  const {p}=await setup(t,async()=>{throw Error('provider failed')})
  await assert.rejects(p.update(s,{revision:1,put:[row('x101','example')]}),/provider/)
  await assert.rejects(req(p,1,'#x101'),/Invalid/)
})
