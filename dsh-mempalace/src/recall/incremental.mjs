import {mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {MemoryStore} from '../store/memory_store.mjs'
import {Projection} from './projection.mjs'
export {Projection}
export {recall} from './recall.mjs'

// Never reuse a populated DB. The host owns the parent and its retention policy.
export async function openProjection(scope,{parent,embed,infer}) {
  if(typeof parent!=='string'||!parent.trim())throw Error('Dedicated parent directory required')
  const memoryDir=mkdtempSync(join(parent,'projection-'))
  const db=await new MemoryStore({memoryDir,embed:embed??(async()=>null)}).open()
  try { return new Projection(db,scope,{infer}) }
  catch(error) { db.close();throw error }
}
