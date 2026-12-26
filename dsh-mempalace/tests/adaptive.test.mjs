import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync} from 'node:fs'
import {MemoryStore} from '../src/store/memory_store.mjs'

async function open(t) {
  const db=await new MemoryStore({memoryDir:mkdtempSync(join(tmpdir(),'palace-qa-')),embed:async()=>null,
    sensitive:text=>text.includes('SYNTHETIC_HIDDEN')}).open()
  t.after(()=>db.close())
  return db
}
const put=(db,id,content,project='library',topic='note')=>db.insertArchive({archive_id:'arch_card_'+id,
  digest:'fake-'+id,content,meta:{timestamp:'2026-05-03T00:00:00Z',project,topic}})

test('identical blocks round trip without changing the receipt on retries',async t=>{
  const db=await open(t)
  const text='一二三四五六七八九十'.repeat(450)+'\n\n  末尾有一行。'
  const first=await put(db,'echo_r1',text)
  assert(first.chunks>4)
  assert.equal(db.entryById('echo').content,text)
  await assert.rejects(put(db,'echo_r1',text),/UNIQUE/)
  assert.deepEqual(db.findArchiveById('arch_card_echo_r1').memory_ids,first.memory_ids)
  assert.equal(db.countAll(),first.chunks)
})
test('sensitive-only rooms, shared types and counts stay out of model aggregates even after cache fill',async t=>{
  const db=await open(t)
  await put(db,'card_r1','visible')
  const take=()=>[db.wakeup(),db.getPalaceGraph(),db.getTaxonomy(),db.listRooms(),db.listRooms('library'),
    db.computeStats({visibleOnly:true}).projects,db.computeStats({visibleOnly:true}).total]
  const before=take()
  await put(db,'priv_r1','SYNTHETIC_HIDDEN','hidden','note')
  await put(db,'hide_r1','SYNTHETIC_HIDDEN 2','library','secret')
  assert.deepEqual(take(),before)
  assert.equal(db.entryById('priv'),null)
  assert.equal(db.countAll(),3)
})
test('current and historical point queries use half-open intervals across UTC offsets',async t=>{
  const db=await open(t)
  const f={subject:'shift',predicate:'lead'}
  db.addTriple({...f,object:'before',valid_to:'2026-04-09T08:00:00+08:00'})
  db.addTriple({...f,object:'after',valid_from:'2026-04-09'})
  const at={time_mode:'as_of',at_time:'2026-04-09T00:00:00Z'}
  assert.deepEqual(db.queryEntity('shift',at).facts.map(r=>r.object),['after'])
  assert.deepEqual(db.queryByPredicate('lead',at).map(r=>r.object),['after'])
  assert.equal(db.queryEntity('shift').facts.length,2)
  assert.equal(db.queryEntity('shift',{...at,at_time:'2026-04-08'}).facts[0].object,'before')
  assert.throws(()=>db.queryEntity('shift',{time_mode:'as_of',at_time:'invalid'}))
  assert.throws(()=>db.queryEntity('shift',{time_mode:'unknown'}))
})
test('one hidden chunk suppresses the whole new archive, its source facts and any older fallback',async t=>{
  const db=await open(t)
  await put(db,'case_r1','earlier')
  const stored=await put(db,'case_r2','readable '.repeat(400)+'SYNTHETIC_HIDDEN')
  assert(stored.chunks>1)
  assert.equal(db.entryById('case'),null)
  db.addTriple({subject:'hidden',predicate:'secret',object:'alpha',source_memory_id:stored.memory_ids[0]})
  db.addTriple({subject:'public',predicate:'approved',object:'beta'})
  const opts={visibleOnly:true}
  assert.equal(db.queryEntity('hidden',opts).entity,null)
  assert.deepEqual(db.queryByPredicate('secret',opts),[])
  assert.deepEqual(db.kgTimeline('hidden',opts),[])
  assert.equal(db.kgTimeline(null,opts).length,1)
  assert.equal(db.knowledgeStats(opts).entityCount,2)
  assert.deepEqual(db.knowledgeStats(opts).predicates,{approved:1})
  assert.equal(db.knowledgeStats().tripleCount,2)
  assert.equal(db.computeStats(opts).total,1)
})

test('an exact anchor can bypass embeddings without disabling them for other readers',async t=>{
  const db=await open(t)
  await put(db,'v001_r1','登记工单 DE-53，别名蓝莓')
  let calls=0
  db.embed=async()=>{calls++;return null}
  for (const term of ['DE-53','蓝莓']) {
    const hits=await db.search(term,{preferLiteral:true,excludeSensitive:true})
    assert.equal(hits.mode,'literal')
    assert.equal(hits.results.length,1)
  }
  assert.equal(calls,0)
  await db.search('DE-53')
  assert.equal(calls,1)
})

test('entry index handles imported case and numeric revisions with equal timestamps',async t=>{
  const db=await open(t)
  await put(db,'TEST_r2','earlier')
  await put(db,'test_r10','latest')
  await put(db,'test1_r9','different')
  assert.equal(db.entryById('#Test').content,'latest')
  assert.equal(db.entryById('test1').content,'different')
})

test('mixed evidence reserves lexical, semantic and visible recent sources without injecting card text', async t=>{
  const db=await open(t)
  db.embed=async text=>{
    const v=new Float32Array(db.embeddingDim)
    v[text.startsWith('translation') || text==='cinnamon pastry' ? 0 : 1]=1
    return v
  }
  await put(db,'m001_r1','translation 桂皮酥')
  await put(db,'m002_r1','cinnamon recipe')
  await put(db,'m003_r1','最新烘焙说明')
  await put(db,'m004_r1','SYNTHETIC_HIDDEN cinnamon')
  await put(db,'m005_r1','cinnamon other room','other')
  const options={project:'library',evidenceRanking:true,excludeSensitive:true,n_results:3,
    recentCards:['m004','m005','m003'].map(entryId=>({entryId,gist:'cinnamon pastry private-gist'}))}
  const result=await db.search('cinnamon pastry',options)
  assert.equal(result.mode,'mixed')
  assert.deepEqual(result.results.map(x=>x.text),['cinnamon recipe','translation 桂皮酥','最新烘焙说明'])
  assert.doesNotMatch(JSON.stringify(result),/private-gist|SYNTHETIC_HIDDEN|other room/)
  const offline=await db.search('cinnamon pastry',{...options,localOnly:true})
  assert.equal(offline.mode,'keyword')
  assert.deepEqual(offline.results.map(x=>x.text),['cinnamon recipe'])
})

test('local model cache follows stateDir unless explicitly configured',async t=>{
  const {MempalaceService}=await import('../src/service.mjs')
  const {resolveConfig}=await import('../src/config.mjs')
  const stateDir=mkdtempSync(join(tmpdir(),'palace-cache-'))
  for(const modelCacheDir of ['',join(stateDir,'custom')]){
    const service=new MempalaceService({stateDir,config:resolveConfig({modelCacheDir},{})})
    t.after(()=>service.dispose())
    assert.equal(service.embeddings.status().cacheDir,modelCacheDir||join(stateDir,'models'))
  }
})
