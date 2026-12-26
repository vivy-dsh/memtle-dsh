// Derived role assertions, kept separate from authoritative facts. Each edge has exactly
// one source revision. Cross-source paths exist only inside a read against that snapshot.
const graph='memtle:role:v1'
const source='memtle:source:'
const person='memtle:person:'
const qualify=/^([\p{Script=Han}]{1,6}(?:小组|部门|中心|队|组|部|站|社))的/u
const transfer=/(?:转交|移交|交接|递交|交付|转发|发放|交还|转送|寄送|转给|交给|发给|递给|寄给|送给|给了)(?:给)?(?:了)?/u
const delegation=/委托|委派|委请|嘱托|拜托|指派|安排给|请(?=[\p{Script=Han}]{2,4}(?:为|来|负责|处理|帮|做|去))/u
const deny=/没有|并非|别让|无须|无需|不必|(?:没|未|不|别)(?:让|请|委托|委派|拜托|指派|安排|交由)|不是|未曾|未能|尚未|不曾|不再|从未|取消|拒绝|未(?:交|收|发|寄|转|参|获|拿|领|签|确认)|打算|准备|计划|拟将|可能|预计|原定|待定/u
const stop=/^(?:今天|昨天|明天|本周|这次|大家|人员|目前|原来|现场|因为|负责|另外|经过|现在|关于|本次|这份|通知|记录|已经|当时|那个|还有|不能|不要|项目|部门|系统)$/
const starts=/^([\p{Script=Han}]{2,3}?)(?=委托|委派|指派|拜托|把|将|由|在|从|看|维护|管理|处理|保管|已|给|说|不|没|最|爱|的|用|有|是|要|去|向|让|负责|负责过|收到|拿到|接到|喜欢|擅长|主持|完成|提交|转交|担任|，|。|、|；|$)/u
const received=/收到|接到|签收|领到|拿到|接收|获得|收下/u
function nameAt(fragment,names) {
  const scope=fragment.match(qualify)?.[0]??''
  const tail=fragment.slice(scope.length)
  const known=names.find(n=>tail.startsWith(n))
  const weak=tail.match(starts)?.[1] || tail.match(/^(?:老|小|阿)[\p{Script=Han}]/u)?.[0]
  const name=known||weak
  if (!name || stop.test(name)) return
  return scope.replace(/的$/u,'')+(scope?'·':'')+name
}

export function assertions(text,recognized=[]) {
  const names=recognized.filter(n=>typeof n==='string' && /^[\p{Script=Han}]{2,4}$/u.test(n) && text.includes(n))
    .sort((a,b)=>b.length-a.length)
  const edges=[]
  function add(role,name) {
    if (name && !edges.some(e=>e.role===role && e.name===name)) edges.push({role,name})
  }
  // A negative, hypothetical or cancelled event is never proof of performance.
  const clauses=text.split(/[。；！，]/u).map(c=>c.trim()).filter(Boolean)
  const clause=clauses.find(c=>nameAt(c,names) || /由|负责人|是.{2,3}负责/u.test(c) || transfer.test(c))
  if (!clause || deny.test(clause)) return edges
  // Independent actors in the same note need clause-level provenance. Until then
  // that record is still available as text, but cannot supply a narrator for a join.
  if (clauses.some(c=>c!==clause && (names.some(n=>c.startsWith(n) && !clause.includes(n)) ||
      /^[\p{Script=Han}]{2,3}负责/u.test(c)))) return edges
  const handoff=clause.match(transfer)
  const assignment=clause.match(delegation)
  const afterBy=clause.match(/(?:由|被|交由|负责人(?:改为|为|是)|是(?=.{2,3}负责)|记得|提到)(.+)/u)
  const initial=nameAt(clause,names)
  const actor=afterBy?nameAt(afterBy[1],names):names.find(n=>clause.startsWith(n))||
    names.find(n=>clause.includes(n) && /^.{1,5}(师|员|士|工|者|师傅|经理)$/u.test(clause.split(n)[0]))||initial
  if (assignment && !handoff) {
    const tail=clause.slice(assignment.index+assignment[0].length)
    const assigned=nameAt(tail,names)||tail.match(/^([\p{Script=Han}]{2,3}?)(?=修订|修复|为|编写|核对|整理|制作|检查|绘制|排版|设计|准备|接手)/u)?.[1]
    if(actor && assigned && actor!==assigned){
      add('assigner',actor)
      add('assignee',assigned)
    }
    return edges
  }
  if (handoff) {
    const to=clause.slice(handoff.index+handoff[0].length)
    const receiver=nameAt(to,names)
    if (actor!==receiver) {
      add('sender',actor)
      add('receiver',receiver)
      const next=clauses[clauses.indexOf(clause)+1]??''
      const delegated=/^(?:请|让|交由|嘱咐)(?:他|她|对方|其)(?:来|去|负责)?.{2,}/u.test(next)&&!deny.test(next)
      if (receiver && (delegated || /^(?:负责|管理|维护|办理|保管|处理|接管)/u.test(to.slice(receiver.split('·').at(-1).length))))
        add('assignee',receiver)
    }
  } else if (received.test(clause)) add('receiver',actor)
  else add('actor',actor)
  return edges
}

export function roleIndex(store,recognizer) {
  const db=store.db
  db.exec('CREATE TABLE IF NOT EXISTS memtle_roles (chunk TEXT PRIMARY KEY, method TEXT NOT NULL)')
  const method=recognizer?'ner-v2':'grammar-v2'
  const existing=db.prepare('SELECT method FROM memtle_roles WHERE chunk=?')
  const drop=db.prepare('DELETE FROM triples WHERE project=? AND source_memory_id=?')
  const prune=db.prepare("DELETE FROM entities WHERE (name LIKE 'memtle:source:%' OR name LIKE 'memtle:person:%') AND id NOT IN (SELECT subject FROM triples UNION SELECT object FROM triples)")
  const stamp=db.prepare('INSERT OR REPLACE INTO memtle_roles VALUES (?,?)')
  const end=db.prepare('UPDATE triples SET valid_to=? WHERE project=? AND source_memory_id=?')
  function remove(rows) {
    for (const row of rows) {
      drop.run(graph,row.chunk)
      db.prepare('DELETE FROM memtle_roles WHERE chunk=?').run(row.chunk)
    }
    prune.run()
  }
  async function analyze(text) {
    return assertions(text,recognizer?await recognizer.names(text):[])
  }
  function put(row,edges,previous,until=null) {
    if (previous) end.run(row.at,graph,previous.chunk)
    drop.run(graph,row.chunk)
    for (const {role,name} of edges) store.addTriple({project:graph,source_memory_id:row.chunk,
      subject:source+row.chunk,object:person+name,predicate:role,valid_from:row.at,valid_to:until})
    stamp.run(row.chunk,method)
  }
  async function restore(rows) {
    const newer=new Map(),pending=[]
    for (const row of rows) {
      const until=newer.get(row.id)?.at??null
      const old=existing.get(row.chunk)
      if (!old || (old.method!==method && (recognizer || old.method.startsWith('grammar-'))))
        pending.push([row,await analyze(row.text),null,until])
      else if (until) end.run(until,graph,row.chunk)
      newer.set(row.id,row)
    }
    db.transaction(()=>{
      for (const entry of pending) put(...entry)
      if (pending.length) prune.run()
    })()
  }
  function read(candidates,asOf) {
    const visible=new Map(candidates.map(r=>[r.chunk,r]))
    const seen=new Map()
    function facts(entity) {
      if (!seen.has(entity)) {
        const time=asOf?{time_mode:'as_of',at_time:asOf}:{time_mode:'history'}
        const relations=store.queryEntity(entity,{...time,project:graph,visibleOnly:true}).facts
        const edges=[]
        for (const f of relations) {
          if (!f.subject.startsWith(source)||!f.object.startsWith(person)) continue
          const row=visible.get(f.subject.slice(source.length))
          if (row) edges.push({row,role:f.predicate,name:f.object.slice(person.length)})
        }
        seen.set(entity,edges)
      }
      return seen.get(entity)
    }
    return {roles:row=>facts(source+row.chunk),related:name=>facts(person+name),reads:()=>seen.size}
  }
  return {restore,analyze,put:db.transaction(put),remove,read}
}
