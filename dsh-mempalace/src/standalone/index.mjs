import {mkdirSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import Database from 'better-sqlite3'
import {MemoryStore} from '../store/memory_store.mjs'
import {isSensitiveText} from '../recall/sensitive.mjs'
import {continuation,preceding} from './continuation.mjs'
import {events,resolveEvents} from './events.mjs'
import {roleIndex} from './relations.mjs'
import {follow,exactObjects} from './paths.mjs'
import {assess,ask} from './sufficiency.mjs'
import {address,features,choose,parts,instruction,decode,pool} from './navigation.mjs'

const check = (ok,reason) => { if (!ok) throw Error(reason) }
const validId = id => typeof id==='string' && /^[a-z0-9]{4,12}$/.test(id)
const when = value => new Date(value).toISOString()
const digest = value => createHash('sha256').update(value).digest('hex')
const identity = ({subject,workspace}) => {
  check([subject,workspace].every(s=>typeof s==='string' && s.trim() && s.length<=128),'Invalid identity')
  return JSON.stringify([subject,workspace])
}

// One private, local Home per binding. SQLite releases the writer lease on process exit.
// The database itself owns the archive history. A separate file only guards admission.
export async function openMemory({home,binding={subject:'local',workspace:'private'},encoder,planner,relations=false,recognizer,evolution=false}={}) {
  check(typeof home==='string' && home.trim(),'Private home required')
  const scope=identity(binding)
  const dir=resolve(home,'memtle-v1')
  mkdirSync(dir,{recursive:true})
  const leasePath=resolve(dir,'access.sqlite')
  check(existsSync(leasePath) || !existsSync(resolve(dir,'memories.db')),'Unbound archive')
  const lease = new Database(leasePath,{timeout:0})
  let store
  try {
    lease.exec('CREATE TABLE IF NOT EXISTS owner (slot INTEGER PRIMARY KEY, binding TEXT NOT NULL)')
    lease.prepare('INSERT OR IGNORE INTO owner VALUES(1,?)').run(scope)
    lease.exec('BEGIN IMMEDIATE')
    check(lease.prepare('SELECT binding FROM owner WHERE slot=1').get().binding===scope,'Wrong private home')
    store = new MemoryStore({memoryDir:dir,embeddingDim:encoder?.dim,embeddingModel:encoder?.name,
      embed:encoder ? text=>encoder.encode(text) : async()=>null})
    await store.open()
    store.db.exec('CREATE TABLE IF NOT EXISTS memtle_revoked (id TEXT PRIMARY KEY)')
    if (encoder) {
      const index=await store.reindex()
      check(!index.failed,'Local embedding unavailable')
    }
    return await instance(store,lease,scope,encoder,planner,relations===true||evolution===true,recognizer,evolution===true)
  } catch (error) {
    try { store?.close() } finally { lease.close() }
    throw error
  }
}

async function instance(store,lease,scope,encoder,planner,relations,recognizer,evolution) {
  const sql=store.db
  const original=sql.prepare('SELECT content FROM memories WHERE id=? AND sensitive=0')
  const tombstone=sql.prepare('SELECT 1 FROM memtle_revoked WHERE id=?')
  const load=sql.prepare('SELECT id,content,project,topic,timestamp,archive_id FROM memories WHERE sensitive=0 ORDER BY timestamp DESC, id')
  const hasIndex=sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memtle_roles'").get()
  const links=(relations||hasIndex) ? roleIndex(store,recognizer) : null
  let rows=[], busy=false, closed=false, dirty=false, version=0, epoch=new AbortController()
  function restore() {
    rows=load.all().map(record=>{
      const match=/^arch_card_([a-z0-9]{4,12})_r(\d+)$/.exec(record.archive_id)
      check(match && !tombstone.get(match[1]),'Invalid archive')
      return {id:match[1],revision:Number(match[2]),at:record.timestamp,chunk:record.id,
        project:record.project,topic:record.topic,text:record.content,keys:features(record.content),events:evolution?events(record.content):[]}
    })
  }
  restore()
  if (relations) await links.restore(rows)
  function ready() { check(!closed && !busy && !dirty,'Closed, updating or needs reopen') }
  function invalidate() {
    version++
    const old=epoch
    epoch=new AbortController()
    old.abort(Error('Stale read'))
  }
  function snapshot(at) {
    const current=new Map()
    for (const r of rows) if (r.at<=at && !current.has(r.id)) current.set(r.id,r)
    return current
  }
  async function write({id,text,at},expected) {
    ready()
    check(validId(id) && !tombstone.get(id),'Invalid or revoked source')
    check(typeof text==='string' && text.trim() && text.length<=750 && !isSensitiveText(text),'Unsupported source')
    text=text.trim()
    const old=rows.find(r=>r.id===id)
    if (expected===0 && old?.revision===1 && old.text===text && (at===undefined || old.at===when(at))) return 1
    check(Number.isSafeInteger(expected) && expected===(old?.revision??0),'Source revision changed')
    const timestamp=when(at===undefined ? Math.max(Date.now(),old?Date.parse(old.at)+1:0) : at)
    check(!old || old.at<timestamp,'Non-increasing source time')
    const revision=expected+1
    const data={archive_id:'arch_card_'+id+'_r'+revision,subject_id:digest(scope),source:'memtle',
      content:text,meta:{...address(text),timestamp}}
    busy=true
    invalidate()
    try {
      const edges=relations?await links.analyze(text):[]
      const result=await store.insertArchive({...data,digest:digest(JSON.stringify(data))})
      dirty=true
      check(result.chunks===1 && store.entryById(id)?.content===text,'Incomplete archive')
      rows.unshift({id,revision,at:timestamp,chunk:result.memory_ids[0],text,keys:features(text),events:evolution?events(text):[],
        project:data.meta.project,topic:data.meta.topic})
      if (relations) links.put(rows[0],edges,old)
      dirty=false
      return revision
    } finally { busy=false }
  }
  function revoke(id) {
    ready()
    check(validId(id),'Invalid id')
    busy=true
    invalidate()
    try {
      sql.transaction(()=>{
        links?.remove(rows.filter(r=>r.id===id))
        for (const r of rows) if (r.id===id) store.delete(r.chunk)
        sql.prepare('INSERT OR IGNORE INTO memtle_revoked VALUES(?)').run(id)
      })()
      rows=rows.filter(r=>r.id!==id)
    } finally { busy=false }
  }
  function packet(selected,route,meta) {
    return {route,...meta,evidence:selected.map(({id,revision,at,chunk,project,topic})=>{
      const record=original.get(chunk)
      check(record,'Source unavailable')
      return {id,revision,at,text:record.content,project,topic}
    })}
  }
  async function recall(request,options={}) {
    ready()
    const signal=AbortSignal.any([epoch.signal,...(options.signal?[options.signal]:[])])
    const guard=()=>{ signal.throwIfAborted();ready();options.guard?.();signal.throwIfAborted() }
    guard()
    const {question,entry,current,asOf,mode,project}=request
    const meta={searches:0,plans:0,tunnels:0,repairs:0}
    if (mode==='off') return packet([],'skip',meta)
    const visible=snapshot(asOf===undefined ? '9999-12-31T23:59:59.999Z' : when(asOf))
    if (project) for (const [id,row] of visible) if (row.project!==project) visible.delete(id)
    if (entry!==undefined || current!==undefined) {
      const id=entry!==undefined ? entry : current
      const row=visible.get(id)
      return packet(row?[row]:[],row?'entry':'unbound',meta)
    }
    check(typeof question==='string' && question.trim() && question.length<=512,'Invalid question')
    const candidates=[...visible.values()].sort((a,b)=>a.id.localeCompare(b.id))
    if (!candidates.length || isSensitiveText(question)) return packet([],'empty',meta)
    const navigate=relations && options.navigation!==false
    const review=options.review
    if(review!==undefined)check(navigate && ['offline','auto','always'].includes(review),'Invalid evidence review')
    const index=navigate?links.read(candidates,asOf===undefined?undefined:when(asOf)):null
    if(evolution&&navigate){
      const result=resolveEvents(question,candidates,index)
      if(result){
        const {rows,route,...detail}=result
        guard()
        return packet(rows,route,{...meta,...detail,graphReads:index.reads()})
      }
    }
    let signalsForQuestion
    async function search(query) {
      const signals=new Map()
      if (encoder && options.lexical!==true) {
        const hits=await store.search(query,{n_results:16,excludeSensitive:true,evidenceRanking:true})
        guard()
        meta.searches++
        for (const hit of hits.results) if (hit.similarity>0) signals.set(hit.id,hit.similarity)
      }
      if(query===question)signalsForQuestion=signals
      return signals
    }
    if(evolution&&navigate&&options.linked===true&&request[preceding]&&!/\b[a-z][a-z0-9]{0,9}[-_]\d+\b/i.test(question)){
      const result=await continuation(question,request[preceding],candidates,search,{options,planner,signal,guard,meta})
      guard()
      if(result)return packet(result.rows,result.route,meta)
    }
    async function finish(rows,route,uncertain=false){
      if(!review)return packet(rows,route,meta)
      if(route==='gap' && !signalsForQuestion)await search(question)
      const ranked=pool(candidates,question,signalsForQuestion??new Map())
      const result=await assess({question,rows,route,meta,index,ranked,candidates,uncertain},
        {options,planner,signal,guard,search})
      guard()
      return packet(result.selected,result.route,meta)
    }
    if (navigate) {
      const resolved=await follow(question,candidates,index,search,!!review)
      guard()
      if (resolved) {
        meta.graphReads=index.reads()
        meta.path=resolved.path
        if (resolved.reason) meta.gap=resolved.reason
        return finish(resolved.rows,resolved.reason?'gap':'path')
      }
    }
    const queries=parts(navigate?question.replace(/，(?=再加|再减|加上|另算|再算|另计|比起|距离|对照|算上)/gu,'；'):question)
    const groups=[]
    for (const query of queries) {
      const direct=navigate?exactObjects(candidates,query):undefined
      if (direct) {
        if (!direct.length) return packet([],'missing-object',meta)
        groups.push({picks:direct,options:direct,uncertain:false})
        meta.shortcuts=(meta.shortcuts??0)+1
      } else groups.push(choose(candidates,query,await search(query),options.navigation!==false))
    }
    let picks=[...new Set(groups.flatMap(g=>g.picks))]
    let route=meta.searches?'hybrid':'lexical'
    const menu=[...new Set(groups.flatMap(g=>g.options))].slice(0,8)
    if (!review && planner && options.allowPlan===true && menu.length && groups.some(g=>g.uncertain)) {
      const body=JSON.stringify({question,options:menu.map((r,i)=>[i+1,r.project,r.topic,r.text.slice(0,70)])})
      if (Buffer.byteLength(body)<=2500) {
        guard()
        meta.plans++
        try {
          const reply=await ask(planner,instruction,body,signal,options.timeout)
          picks=decode(reply,menu)
          route='planned'
        } catch { route='fallback' }
        guard()
      }
    }
    if (navigate && groups.length>1 && groups.some(g=>!g.picks.some(p=>picks.includes(p))))
      return finish([],'incomplete')
    if (picks.length>3) return finish([],'over-budget')
    // Tunnel order is global. Validate the selected revision on each side, including historical reads.
    const [a,b]=picks
    if (options.navigation!==false && a && b && a.project!==b.project && a.topic===b.topic && a.topic!=='…') {
      const rows=store.traverseTunnel(a.topic,a.project,b.project,2)
      meta.tunnels++
      for (const r of [a,b]) if (!rows.some(h=>h.id===r.chunk)) {
        const hits=store.recall({project:r.project,topic:r.topic,n_results:8}).results
        meta.repairs++
        check(hits.some(h=>h.id===r.chunk) || original.get(r.chunk),'Missing side')
      }
    }
    guard()
    return finish(picks,route,groups.some(g=>g.uncertain))
  }
  const [subject,workspace]=JSON.parse(scope)
  const memory = Object.freeze({
    sourceId: store.archiveSource({subject,workspace}),
    observe: record=>write(record,0),
    revise(record,revision) { check(revision>0,'Revision required');return write(record,revision) },
    revoke,recall,
    thread:()=>conversation(memory,()=>version,evolution),
    directory() { ready();return store.getTaxonomy() },
    boundTo(binding) { ready();return identity(binding)===scope },
    readGuard() {
      ready()
      const signal=epoch.signal
      return ()=>{signal.throwIfAborted();ready()}
    },
    async run(request,options,generate,deliver) {
      const initial=version,signal=epoch.signal
      const guard=()=>{ready();check(version===initial,'Stale read');options?.signal?.throwIfAborted();options?.guard?.()}
      const data=await recall(request,options)
      guard()
      const result=await generate(data,signal)
      guard()
      return deliver(result)
    },
    close() {
      if (closed) return
      check(!busy,'Updating')
      closed=true
      invalidate()
      rows=[]
      try { store.close() } finally { lease.close() }
    },
  })
  return memory
}

// Private focus is per thread, lost after mutation, a failed turn or an unrelated request.
function conversation(memory,version,evolution) {
  let prior, pending=false
  return Object.freeze({
    clearFocus() { check(!pending,'Thread in use');prior=undefined },
    async run(request,options,generate,deliver) {
      check(!pending,'Thread in use')
      pending=true
      const previous=prior
      prior=undefined
      const turn={...request}
      try {
        if (turn.mode!=='off' && turn.entry===undefined && turn.current===undefined) {
          const id=turn.question?.replace(/\[\[[^\]]*\]\]/g, '').match(/#([a-z0-9]{4,12})\b/i)?.[1].toLowerCase()
          if (id) turn.entry=id
          else if(evolution && options?.linked===true && previous?.version===version() && previous?.ids &&
            previous.asOf===turn.asOf && !turn.mode)turn[preceding]=previous
          else if (/^(?:它|那一条|上一条|这条记录|刚才那条)/u.test(turn.question??''))
            turn.current=previous?.version===version()?previous.id??null:null
        }
        let next
        return await memory.run(turn,options,(packet,signal)=>{
          if (packet.evidence.length===1) next={version:version(),id:packet.evidence[0].id}
          if(evolution && packet.evidence.length && !turn.mode && !turn.entry && !turn.current &&
              typeof turn.question==='string' && !isSensitiveText(turn.question)){
            const ids=packet.evidence.map(r=>r.id)
            const questions=[...(turn[preceding]?.questions??[]),turn.question].slice(-2)
            next={...next,ids,questions,version:version(),asOf:turn.asOf}
          }
          return generate(packet,signal)
        },result=>{
          const value=deliver(result)
          prior=next
          return value
        })
      } finally { pending=false }
    },
  })
}
