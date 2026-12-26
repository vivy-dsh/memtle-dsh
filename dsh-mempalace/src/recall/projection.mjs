import {createHash} from 'node:crypto'
import {isSensitiveText} from './sensitive.mjs'
import {decodeRelations, mergeRelations, relationInstruction} from './relations.mjs'

const scopeKeys=['user','workspace','audience','thread']
const validId=id=>typeof id==='string'&&/^[a-z0-9]{4,12}$/.test(id)
const claimed=new WeakSet()
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const requireState=(ok,reason)=>{if(!ok)throw Error(reason)}

// A disposable, dedicated MemoryStore per host-authenticated scope. Never pass the
// main palace. The host supplies a contiguous change log, including grant removals.
export class Projection {
  #db
  #scope
  #version=0
  #pending=Promise.resolve()
  #error=false
  #epoch=new AbortController()
  #rows=new Map()
  #chunks=new Map()
  #sourceIds=new Map()
  #windows=[]
  #facts=new Map()
  #graph=mergeRelations([])
  #infer
  #closed=false
  #dirty=false

  constructor(db,scope,{infer}={}) {
    requireState(scopeKeys.every(k=>typeof scope?.[k]==='string'&&scope[k].trim()),'Missing scope')
    requireState(!claimed.has(db)&&db.countAll()===0&&db.knowledgeStats().entityCount===0,'Fresh store required')
    claimed.add(db)
    this.#db=db
    this.#scope=Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,scope[k]])))
    this.#infer=infer
  }

  #match(scope) {
    requireState(!this.#closed&&!this.#error&&scopeKeys.every(k=>this.#scope[k]===scope?.[k]),'Invalid projection')
  }

  // The host must suspend the previous scope before changing recipients.
  suspend() {
    this.#epoch.abort()
    this.#epoch=new AbortController()
  }

  // Invalidate outstanding requests synchronously, even if the mutation has to wait.
  update(scope,delta) {
    this.#match(scope)
    const data=structuredClone(delta)
    if(data?.revision!==this.#version+1) {
      this.#error=true
      this.#epoch.abort()
      throw Error('Revision gap; rebuild projection')
    }
    this.#version++
    this.suspend()
    const signal=this.#epoch.signal
    const next=this.#pending.then(async()=>{
      requireState(!this.#error&&!this.#closed,'Unavailable projection')
      return this.#apply(data,signal)
    })
    this.#pending=next.catch(()=>{this.#error=true;this.#epoch.abort()})
    return next
  }

  async #apply({put=[],drop=[]},signal) {
    const db=this.#db, scope=this.#scope
    requireState(Array.isArray(put)&&Array.isArray(drop)&&drop.every(validId),'Invalid change')
    const removed=new Set(drop), incoming=new Map()
    for(const row of put) {
      requireState(validId(row.id)&&!incoming.has(row.id)&&!removed.has(row.id)&&
        row.user===scope.user&&row.workspace===scope.workspace&&Array.isArray(row.audiences)&&
        typeof row.text==='string'&&row.text.trim()&&Number.isFinite(Date.parse(row.date)),'Invalid record')
      if(this.#rows.has(row.id))removed.add(row.id)
      if(row.audiences.includes(scope.audience)&&!row.sensitive&&!isSensitiveText(row.text)) {
        // Explicitly ignore any relationship, role or query hints attached to incoming records.
        incoming.set(row.id,{id:row.id,text:row.text.trim(),date:row.date})
      }
    }
    const changed=new Set(incoming.keys())
    let deleted=0
    for(const id of removed) {
      if(!this.#rows.delete(id))continue
      deleted++
      for(const key of this.#chunks.get(id)) {db.delete(key);this.#sourceIds.delete(key)}
      this.#chunks.delete(id)
    }
    for(const row of incoming.values()) {
      const data={archive_id:'arch_card_'+row.id+'_r1',subject_id:scope.user,content:row.text,
        meta:{timestamp:row.date,project:'notes',topic:'record'}}
      const saved=await db.insertArchive({...data,digest:digest(data)})
      requireState(db.entryById(row.id)?.content===row.text,'Incomplete source')
      this.#rows.set(row.id,row)
      this.#chunks.set(row.id,saved.memory_ids)
      for(const key of saved.memory_ids)this.#sourceIds.set(key,row.id)
    }
    // Discard all derived features of any window that saw a removed source,
    // even if that source was not cited by the model.
    this.#windows=this.#windows.filter(w=>{
      if(!w.ids.some(id=>removed.has(id)))return true
      for(const id of w.ids)if(this.#rows.has(id))changed.add(id)
      return false
    })
    this.#dirty ||= deleted>0||incoming.size>0
    const stats={added:incoming.size,deleted,size:this.#rows.size,extractions:0,rejected:0}
    if(!this.#dirty)return stats
    if(this.#infer&&!signal.aborted) {
      // Revisit any uncovered records after a superseded extraction.
      const covered=new Set(this.#windows.flatMap(w=>w.ids))
      for(const id of this.#rows.keys())if(!covered.has(id))changed.add(id)
      const ids=[...changed]
      for(let i=0;i<ids.length&&!signal.aborted;i+=20) {
        const batch=new Set(ids.slice(i,i+20))
        const recent=[...this.#rows.keys()].filter(id=>!batch.has(id)).slice(-(24-batch.size))
        const rows=[...batch,...recent].map(id=>this.#rows.get(id)).sort((a,b)=>a.date.localeCompare(b.date))
        let prediction
        try {
          prediction=await this.#infer(relationInstruction,rows.map((r,n)=>[n,r.text]),signal)
        } catch(error) {
          if(signal.aborted)break
          throw error
        }
        if(signal.aborted)break
        const relations=decodeRelations(rows,prediction)
        this.#windows=this.#windows.filter(w=>!w.ids.every(id=>rows.some(r=>r.id===id)))
        this.#windows.push({ids:rows.map(r=>r.id),relations})
        stats.extractions++
        stats.rejected+=relations.rejected
      }
    }
    if(!signal.aborted) {
      this.#graph=mergeRelations(this.#windows)
      this.#syncFacts()
      this.#dirty=false
    }
    return stats
  }

  #syncFacts() {
    const db=this.#db
    const desired=new Map(this.#graph.facts.map(f=>[JSON.stringify(f),f]))
    const previous=new Map([...this.#facts].map(([key,f])=>[JSON.stringify(f),key]))
    db.db.transaction(()=>{
      for(const [sig,key] of previous)if(!desired.has(sig)) {
        db.db.prepare('DELETE FROM triples WHERE id=?').run(key)
        this.#facts.delete(key)
      }
      for(const [sig,f] of desired)if(!previous.has(sig)) {
        const {id}=db.addTriple({...f,source_memory_id:this.#chunks.get(f.id)[0],project:'notes'})
        this.#facts.set(id,f)
      }
      db.db.prepare('DELETE FROM entities WHERE id NOT IN (SELECT subject FROM triples UNION SELECT object FROM triples)').run()
    })()
  }

  // plan, generate and deliver are trusted host callbacks. deliver must commit
  // synchronously. A generation already sent to a provider cannot be unsent.
  async run(scope,revision,{plan,generate,deliver}) {
    this.#match(scope)
    const signal=this.#epoch.signal
    const check=()=>{
      this.#match(scope)
      requireState(!signal.aborted&&revision===this.#version&&!this.#dirty,'Stale projection')
    }
    await this.#pending
    check()
    const view={db:this.#db,scope:this.#scope,revision,sourceIds:this.#sourceIds,
      graph:this.#graph,facts:new Map([...this.#facts].map(([key,f])=>[key,f.id]))}
    const evidence=await plan(view)
    check()
    const answer=await generate(evidence,signal)
    check()
    return deliver(answer)
  }

  async close() {
    if(this.#closed)return
    this.#closed=true
    this.#epoch.abort()
    await this.#pending
    this.#db.close()
    this.#windows=[]
    this.#facts.clear()
    this.#sourceIds.clear()
    this.#rows.clear()
    this.#chunks.clear()
    this.#graph=mergeRelations([])
  }
}
