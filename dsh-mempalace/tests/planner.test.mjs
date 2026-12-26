import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planner,linkEvidence} from '../src/recall/adaptive.mjs'

const chars={count:x=>x.length}
const original={user:'self',workspace:'one',audience:'owner',revision:1,thread:'a',asOf:'2026-10-10'}
function make(scope=original,relations=[],other=false) {
  const snippets={ac01:'ZW23 蓝图',ac02:'ZW23 由钟齐领队',ac03:'先检查清单',ac04:'钟羽接手'}
  const ids=new Map(Object.keys(snippets).map(k=>[k,k]))
  const fact={id:1,subject:'ZW23',predicate:'负责人',object:'钟齐',valid_from:'2026-09-09'}
  const db={
    queryEntity:()=>({facts:other?[fact,{...fact,id:2,object:'钟羽'}]:[fact]}),
    search:async()=>({mode:'keyword',results:[{id:'ac01',text:snippets.ac01,topic:'设计'}]}),
    entryById:id=>({content:snippets[id]??'must not be read'})
  }
  return linkEvidence({db,scope,sourceIds:ids,facts:new Map([[1,'ac02'],[2,'ac04']])},relations)
}
test('follow-up focus cannot cross any scope dimension or a no-memory instruction',async()=>{
  for(const [k,v] of Object.entries({user:'two',workspace:'two',audience:'team',thread:'b',revision:2,asOf:'2026-09-01'})) {
    const read=planner(chars)
    await read('ZW23 蓝图',make())
    assert.equal((await read('这个谁负责？',make({...original,[k]:v}))).text,'')
  }
  const read=planner(chars)
  const v=make()
  assert.match((await read('ZW23 蓝图',v)).text,/蓝图/)
  assert.match((await read('这个谁负责？',v)).text,/钟齐.*2026-10-10.*负责人为钟齐/)
  assert.equal((await read('只改写 ZW23 蓝图',v)).text,'')
  assert.equal((await read('这个谁负责？',v)).text,'')
  assert.equal((await read('#z123',v)).text,'')
  assert.equal((await read('#ac01',make({...original,audience:''}))).text,'')
  assert.equal((await read('2026-02-31 ZW23 由谁负责？',v)).text,'')
  assert.equal((await read('ZW23 谁负责？',make(original,[],true))).text,'')
})
test('prerequisites are atomic under a small budget and cycles cannot return an outdated source',async()=>{
  const pair=make(original,[{id:'ac03',requires:'ac01'}])
  assert.equal((await planner(chars,14)('#ac01',pair)).text,'')
  assert.match((await planner(chars)('#ac01',pair)).text,/蓝图\n#ac03 先检查/)
  const cycle=make(original,[{id:'ac01',corrects:'ac02'},{id:'ac02',corrects:'ac01'}])
  assert.equal((await planner(chars)('#ac01',cycle)).text,'')
  const conflict=make(original,[{id:'ac02',corrects:'ac01'},{id:'ac03',corrects:'ac01'}])
  assert.equal((await planner(chars)('#ac01',conflict)).text,'')
  assert.equal((await planner(chars)('最初 #ac01',conflict)).text,'#ac01 ZW23 蓝图')
})
