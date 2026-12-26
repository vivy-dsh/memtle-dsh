import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openMemory} from '../src/standalone/index.mjs'
import {assertions} from '../src/standalone/relations.mjs'

test('a plan in the next clause cannot remove an earlier confirmed action or merge speakers',()=>{
  assert.deepEqual(assertions('岳青设计了地图，路线打算明早校验。',['岳青']),[{role:'actor',name:'岳青'}])
  assert.deepEqual(assertions('岳青负责修图，张平负责核对票据。',['岳青','张平']),[])
})
test('a middle-link change leaves old snapshots intact and removes stale evidence on drop',async()=>{
  const home=mkdtempSync(join(tmpdir(),'roles-'))
  const m=await openMemory({home,relations:true})
  try {
    for(const [i,text] of ['西组的林峰负责清点器材。','西组的林峰喜欢听民谣。','南组的林峰喜欢听京剧。'].entries())
      await m.observe({id:'k'+(100+i),text})
    const q={question:'谁负责清点器材？他喜欢听什么？'}
    const packet=await m.recall(q)
    assert.deepEqual(packet.evidence.map(e=>e.id),['k100','k101'])
    m.revoke('k101')
    assert.deepEqual((await m.recall(q)).evidence,[])
  } finally {m.close()}
})
test('a shared action alone cannot replace a revoked subject with another object',async()=>{
  const m=await openMemory({home:mkdtempSync(join(tmpdir(),'anchor-')),relations:true})
  try {
    const input=['张平负责检查防潮箱。','陈文负责检查取暖炉。','陈文最喜欢喝豆浆。','张平最喜欢喝果汁。']
    for (const [i,text] of input.entries()) await m.observe({id:'x'+(100+i),text})
    const q={question:'检查防潮箱的人最喜欢喝什么？'}
    assert.deepEqual((await m.recall(q)).evidence.map(e=>e.id),['x100','x103'])
    m.revoke('x100')
    assert.deepEqual((await m.recall(q)).evidence,[])
  } finally {m.close()}
})
test('multiple named sources retain an unnumbered constraint and fail on a missing clause',async()=>{
  const m=await openMemory({home:mkdtempSync(join(tmpdir(),'limits-')),relations:true})
  try {
    for(const [i,text] of ['DD-32 的订购量为 25 本。','TP-63 的订购量是 31 本。','本次活动图书限额为 80 本。'].entries())
      await m.observe({id:'r'+(100+i),text})
    const q={question:'DD-32 和 TP-63 的订购量合计多少？距离活动图书限额还剩几本？'}
    assert.deepEqual((await m.recall(q)).evidence.map(e=>e.id),['r100','r101','r102'])
    m.revoke('r102')
    assert.deepEqual((await m.recall(q)).evidence,[])
  } finally {m.close()}
})
