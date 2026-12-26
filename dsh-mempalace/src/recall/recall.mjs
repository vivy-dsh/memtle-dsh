// Bounded evidence selection. No domain classes or expected answers are used.
const codes=text=>new Set((text.match(/\b[A-Z]{1,6}[-_]?\d{2,9}\b/gi)??[]).map(x=>x.toUpperCase()))
const pairs=text=>new Set(Array.from(text.toLowerCase().matchAll(/(?=([\p{Script=Han}]{2}))|([a-z]{3,}|\d{2}:\d{2})/gu),
  m=>m[1]||m[2]).filter(w=>!['什么','怎么','时间','哪里','几点','现在','原来','记录','还是','之前','目前','我的','那个','哪些','可以','一下','这个','多少','最后','哪个','时候','原定','安排','需要','上次','已经','我们','最新'].includes(w)))
const overlap=(a,b)=>[...a].filter(x=>b.has(x)).length
const list=(map,k,v)=>{
  if(!map.has(k))map.set(k,new Set())
  map.get(k).add(v)
}

export function recall(tokenizer,budget=160) {
  if(!Number.isInteger(budget)||budget<1)throw Error('Invalid budget')
  let prior
  return async (question,view,{links=true}={})=>{
    const {db,graph,sourceIds,scope,revision,facts}=view
    const key=JSON.stringify([scope.user,scope.workspace,scope.audience,scope.thread,revision])
    const previous=prior
    prior=null
    const routes=[]
    const empty=reason=>({text:'',ids:[],routes:[...routes,reason]})
    if(/不要回忆|不用历史|只(?:把|将)?.{0,50}(?:翻译|改写|润色|压缩)|不补充(?:任何)?背景/.test(question))return empty('skip')
    const history=/最初|原始|原先|原定|旧版|当时|沿革|变更前/.test(question)
    const at=question.match(/\d{4}-\d\d-\d\d/)?.[0]
    const direct=question.match(/#([a-z0-9]{4,12})\b/i)?.[1]?.toLowerCase()
    const keys=codes(question)
    if(!direct&&!keys.size&&/这个项目|那个项目|刚才那|上面那|它的|该项目|同一单|此项目/.test(question)){
      if(previous?.key!==key)return empty('unbound')
      keys.add(previous.name)
    }
    const names=[...keys]
    const allowed=new Set(sourceIds.values())
    const replace=new Map(),guard=new Map(),join=new Map()
    if(links)for(const {from,to,type} of graph.edges) {
      if(!allowed.has(from)||!allowed.has(to))continue
      if(type==='replace')list(replace,to,from)
      if(type==='guard')list(guard,to,from)
      if(type==='join'){list(join,to,from);list(join,from,to)}
    }
    const contents=new Map()
    const content=id=>{
      if(!allowed.has(id))return ''
      if(!contents.has(id))contents.set(id,db.entryById(id)?.content??'')
      return contents.get(id)
    }
    const selected=new Map()
    const render=lines=>[...lines.values()].join('\n')
    const resolve=id=>{
      const path=new Set()
      while(!history&&!at&&replace.has(id)){
        if(path.has(id)||replace.get(id).size!==1)return null
        path.add(id)
        id=[...replace.get(id)][0]
        routes.push('replace')
      }
      return id
    }
    function add(ids) {
      const lines=new Map(selected)
      const append=(id,path)=>{
        id=resolve(id)
        if(!id||path.has(id)||!content(id))return false
        if(lines.has(id))return true
        lines.set(id,'#'+id+' '+content(id))
        for(const rule of guard.get(id)??[]) {
          routes.push('guard')
          if(!append(rule,new Set([...path,id])))return false
        }
        return true
      }
      if(!ids.every(id=>append(id,new Set()))||tokenizer.count(render(lines))>budget)return false
      for(const [id,line] of lines)selected.set(id,line)
      return true
    }
    const finish=()=>{
      if(selected.size&&!direct&&keys.size===1)prior={key,name:names[0]}
      return {text:render(selected),ids:[...selected.keys()],routes}
    }
    if(direct){routes.push('entry');add([direct]);return finish()}
    const words=pairs(question)
    const candidates=new Map()
    const wantsAlias=/财务|预算|结算|报销|费用|成本|多少钱|租金|名[称字]|代号|别名|许可|授权|系统里|报价/.test(question)
    const addHit=(id,score)=>{
      if(allowed.has(id)&&score>0)candidates.set(id,Math.max(candidates.get(id)??0,score))
    }
    if(links)for(const name of names){
      const owner=/负责|经办|牵头|谁管|接手/.test(question)
      if(at&&(!Number.isFinite(Date.parse(at))||new Date(at).toISOString().slice(0,10)!==at))return empty('invalid-time')
      const matches=db.queryEntity(name,{visibleOnly:true,...(at?{time_mode:'as_of',at_time:at}:{time_mode:'history'})})
        .facts.filter(f=>f.subject.toUpperCase()===name&&facts.has(f.id))
      if(owner&&!history) {
        const leads=matches.filter(f=>f.predicate==='负责人')
        const ids=new Set(leads.map(f=>resolve(facts.get(f.id))))
        if(ids.size>1||ids.has(null))return empty('conflict')
        if(ids.size) {routes.push('time');add([...ids]);return finish()}
        if(at&&graph.facts.some(f=>f.subject.toUpperCase()===name&&f.predicate==='负责人'))return empty('gap')
      }
      if(!wantsAlias)continue
      for(const f of matches.filter(f=>f.predicate==='别名').slice(0,2)) {
        const source=facts.get(f.id)
        addHit(source,10)
        const hits=await db.search(f.object,{preferLiteral:true,excludeSensitive:true,n_results:8})
        for(const hit of hits.results){
          const id=sourceIds.get(hit.id)
          if(!id||id===source||!hit.text.includes(f.object))continue
          list(join,source,id)
          addHit(source,6)
          routes.push('alias')
        }
      }
    }
    for(const term of names.length?names:[question]) {
      const result=await db.search(term,{preferLiteral:!!names.length,excludeSensitive:true,n_results:16,evidenceRanking:true})
      routes.push(result.mode)
      for(const hit of result.results) {
        if(names.length&&!codes(hit.text).has(term))continue
        const id=sourceIds.get(hit.id)
        const lexical=overlap(words,pairs(hit.text))
        const semantic=overlap(words,pairs(graph.terms.get(id)??''))
        addHit(id,(names.length?4:0)+lexical*2+semantic)
      }
    }
    const hasSpecific=names.length&&[...candidates.values()].some(v=>v>4)
    const sorted=[...candidates].filter(([,score])=>!hasSpecific||score>4).sort((a,b)=>b[1]-a[1])
    const multi=/分别|比较|各自|一共|还差|哪些|总共|能.*吗|原因|同时|综合/.test(question)
    for(const [id,score] of sorted.slice(0,multi?5:3)) {
      if(score<sorted[0][1]*(multi?0.28:0.5))break
      const active=resolve(id)
      if(!active)continue
      if(!history&&!at&&/目前|现在|最终|现行|最新|最后/.test(question)&&
         /原定|初稿|草案|原计划|暂定/.test(content(active))&&!/取消|改为|作废|调整/.test(content(active)))continue
      if(!add([active]))continue
      if(!history&&!at)for(const other of [...(join.get(active)??[])].slice(0,3)) {
        if(names.length&&graph.facts.some(f=>f.id===active&&f.predicate==='别名'&&!content(other).includes(f.object)))continue
        if(add([other]))routes.push('join')
      }
    }
    return finish()
  }
}
