// One reader per session. The host must project the store *before* indexing,
// including lineage and revocations. Neither the model nor a prompt grants access.
const ids = text => text.match(/\b[A-Z]{1,5}[-_]?\d{2,8}\b/gi)?.map(k=>k.toUpperCase()) ?? []
const terms = text => new Set([...text.toLowerCase().matchAll(/(?=([\p{Script=Han}]{2}))|\b([a-z]{3,})\b/gu)]
  .map(m=>m[1]||m[2]).filter(w=>!['可以','我的','哪个','多少','告诉','一下','怎么','的是','什么'].includes(w)))
const overlap = (words,text) => [...words].filter(w=>text.toLowerCase().includes(w)).length

// Prepare once per immutable projection. Relations must be supplied by a trusted host.
export function linkEvidence(view, rows) {
  const visible = new Set(view.sourceIds.values())
  const replacements = new Map(), prerequisites = new Map()
  for(const {id,corrects,requires} of rows) {
    if(!visible.has(id))continue
    if(visible.has(corrects))replacements.set(corrects,replacements.has(corrects)?null:id)
    if(visible.has(requires)) {
      if(!prerequisites.has(requires))prerequisites.set(requires,[])
      prerequisites.get(requires).push(id)
    }
  }
  let rooms
  return {...view,visible,replacements,prerequisites,rooms:()=>rooms??=view.db.getTaxonomy()}
}

export function planner(tokenizer,budget=160) {
  if(!Number.isSafeInteger(budget)||budget<1)throw Error('Expected a positive token budget')
  let prior
  return async function read(question,view) {
    const {db,scope,sourceIds,facts,visible,replacements,prerequisites}=view
    const ctx=[scope?.user,scope?.workspace,scope?.audience,scope?.thread,scope?.revision,scope?.asOf]
    const prev=prior
    prior=null
    const routes=[]
    const empty=reason=>({text:'',routes:[...routes,reason]})
    if(ctx.some(v=>v==null||v==='')||!Number.isFinite(Date.parse(scope.asOf)))return empty('scope')
    if(/不用历史|不要回忆|(?:只|仅)(?:把.*)?(?:润色|改写|翻译|压缩|看下文|根据下文)|不补充(?:任何)?背景/.test(question))return empty('skip')
    const history=/历任|沿革|变更史|最初|原始版本/.test(question)
    const specific=question.match(/#([a-z0-9]{4,12})\b/i)?.[1]?.toLowerCase()
    const key=JSON.stringify(ctx)
    let names=[...new Set(ids(question))]
    const referred=/这个|那件|它的|该项|同一|前述|刚才|接着|上面|当天|人呢/.test(question)
    if(!names.length && referred && prev?.key===key)names=[prev.name]
    const at=question.match(/\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d))?/)?.[0]??scope.asOf
    if(!Number.isFinite(Date.parse(at))||new Date(at.slice(0,10)).toISOString().slice(0,10)!==at.slice(0,10))return empty('date')
    const edges=(name,predicate)=>{
      routes.push('fact')
      return db.queryEntity(name,{visibleOnly:true,...(history?{time_mode:'history'}:{time_mode:'as_of',at_time:at})})
        .facts.filter(f=>f.subject===name&&f.predicate===predicate&&visible.has(facts.get(f.id)))
    }
    const lines=new Map(), periods=new Map()
    // A correction, alias citation or prerequisite must fit as a whole with its target.
    function include(group) {
      const bundle=new Map(lines)
      const path=new Set()
      function visit(id) {
        if(!visible.has(id)||path.has(id))return false
        if(bundle.has(id))return true
        path.add(id)
        if(!history&&replacements.has(id)) {
          routes.push('correction')
          const ok=visit(replacements.get(id))
          path.delete(id)
          return ok
        }
        const content=db.entryById(id)?.content
        if(!content)return false
        bundle.set(id,'#'+id+' '+content+(periods.get(id)??''))
        for(const child of prerequisites.get(id)??[]) {
          routes.push('prerequisite')
          if(!visit(child))return false
        }
        path.delete(id)
        return true
      }
      if(!group.every(visit)||tokenizer.count([...bundle.values()].join('\n'))>budget)return false
      for(const [id,line] of bundle)lines.set(id,line)
      return true
    }
    function finish(){
      if(lines.size&&names.length===1&&!specific)prior={key,name:names[0]}
      return {text:[...lines.values()].join('\n'),routes}
    }
    if(specific) {
      routes.push('entry')
      include([specific])
      return finish()
    }
    if(/负责|牵头|经办|归谁|谁管/.test(question)) {
      for(const name of names) {
        const matching=edges(name,'负责人')
        if(!history&&new Set(matching.map(f=>f.object)).size>1)return empty('ambiguous')
        for(const f of matching) {
          const id=facts.get(f.id)
          const source=db.entryById(id)?.content
          if(!source?.includes(f.subject)||!source.includes(f.object))return empty('unverified')
          if(!history)periods.set(id,'（事实查询于 '+at+' 返回 '+f.subject+' 的'+f.predicate+'为'+f.object+'）')
        }
        include(matching.map(f=>facts.get(f.id)))
      }
      return finish()
    }
    const find=async (term,preferLiteral=false)=>{
      const result=await db.search(term,{n_results:16,evidenceRanking:true,excludeSensitive:true,preferLiteral})
      routes.push(result.mode)
      return result.results.filter(hit=>visible.has(sourceIds.get(hit.id)))
    }
    const words=terms(question)
    if(names.length) {
      for(const name of names) {
        const hits=(await find(name,true)).filter(h=>ids(h.text).includes(name))
        if(/汇总|综合|关联|别名|对照|结算|金额|费用|报价|名称|名字|许可|授权|代号|到期/.test(question)) {
          for(const edge of edges(name,'别名').slice(0,2)) {
            const id=facts.get(edge.id)
            const linked=(await find(edge.object,true)).filter(h=>h.text.includes(edge.object)&&sourceIds.get(h.id)!==id)
            routes.push('alias')
            include([id,...linked.slice(0,2).map(h=>sourceIds.get(h.id))])
          }
        }
        const relevant=hits.filter(h=>overlap(words,h.text.replaceAll(name,'')+' '+h.topic)>0)
        for(const h of (relevant.length?relevant:lines.size?[]:hits).slice(0,4))include([sourceIds.get(h.id)])
      }
      return finish()
    }
    const personal=/我.{0,12}(?:想|希望|放松|习惯|喜欢|休息|私下)/.test(question)
    const named=view.rooms().filter(r=>question.includes(r.project))
    routes.push('taxonomy')
    if(/比较|对比|分别|各自|异同/.test(question)&&named.length===2) {
      const [a,b]=named
      for(const {topic} of a.topics)if(b.topics.some(t=>t.topic===topic)&&question.includes(topic)) {
        routes.push('tunnel')
        const hits=db.traverseTunnel(topic,a.project,b.project,6)
        include(named.map(r=>sourceIds.get(hits.find(h=>h.project===r.project)?.id)))
      }
      if(lines.size)return finish()
    }
    const hits=new Map()
    const collect=hit=>{
      const id=sourceIds.get(hit.id)
      if(!visible.has(id))return
      const direct=overlap(words,hit.text)
      const self=personal&&/^我/.test(hit.text)&&/心愿|偏好|习惯|休闲|喜欢|希望|想/.test(hit.topic+hit.text)
      const score=direct+(self?2:0)+(question.includes(hit.topic)?2:0)+(question.includes(hit.project)?1:0)
      if(score>0&&score>(hits.get(id)?.score??0))hits.set(id,{id,score})
    }
    for(const room of named.slice(0,3)) {
      routes.push('room')
      db.recall({project:room.project,n_results:12}).results.forEach(collect)
    }
    for(const hit of await find(question))collect(hit)
    const ranked=[...hits.values()].sort((a,b)=>b.score-a.score)
    const multi=/同时|一起|分别|对比|能否|能.*吗|可否|是否|多久/.test(question)
    for(const h of ranked.slice(0,multi?4:2)) {
      if(!multi&&h.score<ranked[0].score)break
      include([h.id])
    }
    return finish()
  }
}
